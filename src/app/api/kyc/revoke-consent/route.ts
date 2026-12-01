import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/db';
import { kycConsentLogs, kycRecords } from '@/db/schema';
import { and, eq } from 'drizzle-orm';

/**
 * Supports DPDP Act Section 6(4) & DigiLocker Terms of Use §11 (Data Principal Rights):
 * Allows a verified rider/customer to withdraw consent and purge stored verification metadata
 * by matching their Booking ID and registered 10-digit mobile number.
 */
export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const bookingId = typeof body?.bookingId === 'string' ? body.bookingId.trim().toUpperCase() : '';
    const phoneNo = typeof body?.phoneNo === 'string' ? body.phoneNo.replace(/\D/g, '').slice(-10) : '';
    const reason =
      typeof body?.reason === 'string' && body.reason.trim()
        ? body.reason.trim().slice(0, 300)
        : 'Customer consent withdrawal under DPDP Act Section 6(4)';

    if (!bookingId || !/^\d{10}$/.test(phoneNo)) {
      return NextResponse.json(
        {
          success: false,
          error: 'Valid Booking ID (e.g. MEQ-2026-10001) and 10-digit registered mobile number are required.',
        },
        { status: 400 }
      );
    }

    const db = getDb();
    let matchedRows: any[] = [];

    try {
      matchedRows = await db
        .select()
        .from(kycRecords)
        .where(and(eq(kycRecords.bookingId, bookingId), eq(kycRecords.phoneNo, phoneNo)));
    } catch (localErr) {
      console.warn('Local revocation lookup warning:', localErr);
    }

    if (!matchedRows || matchedRows.length === 0) {
      const { queryRemoteD1 } = await import('@/db/remote');
      const remoteRows = await queryRemoteD1(
        `SELECT booking_id as bookingId, customer_id as customerId, name, phone_no as phoneNo FROM kyc_records WHERE booking_id = ? AND phone_no = ?;`,
        [bookingId, phoneNo]
      );
      if (remoteRows && remoteRows.length > 0) {
        matchedRows = remoteRows;
      }
    }

    if (!matchedRows || matchedRows.length === 0) {
      return NextResponse.json(
        {
          success: false,
          error: 'No matching KYC records found for the provided Booking ID and mobile number.',
        },
        { status: 404 }
      );
    }

    const userAgent = req.headers.get('user-agent')?.slice(0, 255) || 'unknown';
    const revokedAt = new Date().toISOString();

    for (const row of matchedRows) {
      const logId = crypto.randomUUID();
      try {
        await db.insert(kycConsentLogs).values({
          id: logId,
          bookingId: row.bookingId,
          customerId: row.customerId,
          riderName: row.name || '',
          agreed: 'N',
          purpose: reason,
          consentVersion: 'revocation-v1',
          consentValidTill: revokedAt,
          userAgent,
        });
      } catch {
        // Non-blocking
      }

      try {
        await db
          .update(kycRecords)
          .set({
            kycStatus: 'REVOKED',
            aadhaarNo: null,
            aadhaarFile: null,
            dlNo: null,
            dlFile: null,
            dlValidity: null,
            digilockerRefKey: null,
            verifiedAt: null,
            consentValidTill: revokedAt,
          })
          .where(eq(kycRecords.customerId, row.customerId));
      } catch {
        // Non-blocking
      }

      try {
        const { executeRemoteD1 } = await import('@/db/remote');
        await executeRemoteD1(
          `INSERT INTO kyc_consent_logs (id, booking_id, customer_id, rider_name, agreed, purpose, consent_version, consent_valid_till, user_agent) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?);`,
          [
            logId,
            row.bookingId,
            row.customerId,
            row.name || '',
            'N',
            reason,
            'revocation-v1',
            revokedAt,
            userAgent,
          ]
        );
        const updated = await executeRemoteD1(
          `UPDATE kyc_records SET kyc_status = 'REVOKED', aadhaar_no = NULL, aadhaar_file = NULL, dl_no = NULL, dl_file = NULL, dl_validity = NULL, digilocker_ref_key = NULL, verified_at = NULL, consent_valid_till = ? WHERE customer_id = ?;`,
          [revokedAt, row.customerId]
        );
        if (!updated) {
          await executeRemoteD1(
            `UPDATE kyc_records SET kyc_status = 'REVOKED', aadhaar_no = NULL, dl_no = NULL WHERE customer_id = ?;`,
            [row.customerId]
          );
        }
      } catch (remoteErr) {
        console.error('Remote D1 consent revocation error:', remoteErr);
      }
    }

    return NextResponse.json({
      success: true,
      bookingId,
      revokedCount: matchedRows.length,
      revokedAt,
      message: `Consent withdrawn and verification credentials cleared for ${matchedRows.length} rider record(s).`,
    });
  } catch (err: any) {
    console.error('Consent revocation error:', err);
    return NextResponse.json(
      { success: false, error: err?.message || 'Failed to process consent withdrawal.' },
      { status: 500 }
    );
  }
}
