import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/db';
import { kycConsentLogs, kycRecords } from '@/db/schema';
import { and, desc, eq } from 'drizzle-orm';

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const {
      bookingId = '',
      customerId,
      riderName = '',
      agreed = false,
      purpose = 'Identity and Driving Licence verification for two-wheeler rental',
      consentVersion = 'v2.0-2026',
    } = body;

    if (!customerId || typeof customerId !== 'string') {
      return NextResponse.json(
        { success: false, error: 'customerId is required.' },
        { status: 400 }
      );
    }

    const trimmedCustomerId = customerId.trim();
    const trimmedBookingId =
      typeof bookingId === 'string' && bookingId.trim()
        ? bookingId.trim()
        : trimmedCustomerId.replace(/-\d+$/, '');
    const agreedFlag = agreed ? 'Y' : 'N';
    const consentId = crypto.randomUUID();
    const recordedAt = new Date().toISOString();
    const consentValidTill = new Date(Date.now() + 180 * 24 * 60 * 60 * 1000).toISOString();
    const userAgent = req.headers.get('user-agent')?.slice(0, 255) || 'unknown';

    const db = getDb();

    // 1. Append immutable consent audit record (never marks VERIFIED prior to DigiLocker callback)
    try {
      await db.insert(kycConsentLogs).values({
        id: consentId,
        bookingId: trimmedBookingId,
        customerId: trimmedCustomerId,
        riderName: typeof riderName === 'string' ? riderName.trim() : '',
        agreed: agreedFlag,
        purpose: String(purpose).slice(0, 500),
        consentVersion: String(consentVersion).slice(0, 40),
        consentValidTill,
        userAgent,
      });
    } catch (logErr) {
      console.warn('Local consent log insert warning:', logErr);
    }

    // 2. Update kyc_records status only to CONSENT_GRANTED or PENDING (VERIFIED is exclusive to DigiLocker callback)
    const nextStatus = agreed ? 'CONSENT_GRANTED' : 'PENDING';
    try {
      const existing = await db
        .select({ kycStatus: kycRecords.kycStatus })
        .from(kycRecords)
        .where(eq(kycRecords.customerId, trimmedCustomerId))
        .limit(1);

      if (!existing?.length || existing[0].kycStatus !== 'VERIFIED') {
        await db
          .update(kycRecords)
          .set({ kycStatus: nextStatus })
          .where(eq(kycRecords.customerId, trimmedCustomerId));
      }
    } catch (recErr) {
      console.warn('Local kyc_records consent status warning:', recErr);
    }

    // 3. Background parameterized sync to remote Cloudflare D1
    try {
      const { executeRemoteD1 } = await import('@/db/remote');
      executeRemoteD1(
        `INSERT INTO kyc_consent_logs (id, booking_id, customer_id, rider_name, agreed, purpose, consent_version, consent_valid_till, user_agent) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?);`,
        [
          consentId,
          trimmedBookingId,
          trimmedCustomerId,
          typeof riderName === 'string' ? riderName.trim() : '',
          agreedFlag,
          String(purpose).slice(0, 500),
          String(consentVersion).slice(0, 40),
          consentValidTill,
          userAgent,
        ]
      ).catch((err) => console.error('Remote D1 consent log error:', err));

      executeRemoteD1(
        `UPDATE kyc_records SET kyc_status = ? WHERE customer_id = ? AND kyc_status != 'VERIFIED';`,
        [nextStatus, trimmedCustomerId]
      ).catch((err) => console.error('Remote D1 consent status update error:', err));
    } catch {
      // Non-blocking
    }

    const res = NextResponse.json({
      success: true,
      consentId,
      customerId: trimmedCustomerId,
      bookingId: trimmedBookingId,
      status: nextStatus,
      agreed: Boolean(agreed),
      consentValidTill,
      recordedAt,
    });

    if (agreed) {
      res.cookies.set('dl_consent_ack', trimmedCustomerId, {
        httpOnly: true,
        sameSite: 'lax',
        secure: req.url.startsWith('https://'),
        path: '/',
        maxAge: 900,
      });
    } else {
      res.cookies.delete('dl_consent_ack');
    }

    return res;
  } catch (err: any) {
    console.error('Error recording consent:', err);
    return NextResponse.json(
      { success: false, error: err.message || 'Failed to record KYC consent.' },
      { status: 500 }
    );
  }
}

export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const customerId = searchParams.get('customerId');

    if (!customerId) {
      return NextResponse.json(
        { success: false, error: 'customerId query parameter is required.' },
        { status: 400 }
      );
    }

    const trimmedCustomerId = customerId.trim();
    const db = getDb();

    const consentRows = await db
      .select()
      .from(kycConsentLogs)
      .where(and(eq(kycConsentLogs.customerId, trimmedCustomerId), eq(kycConsentLogs.agreed, 'Y')))
      .orderBy(desc(kycConsentLogs.createdAt))
      .limit(1);

    const recordRows = await db
      .select()
      .from(kycRecords)
      .where(eq(kycRecords.customerId, trimmedCustomerId))
      .limit(1);

    const hasConsent = Boolean(
      (consentRows && consentRows.length > 0) ||
        (recordRows &&
          recordRows.length > 0 &&
          (recordRows[0].kycStatus === 'CONSENT_GRANTED' || recordRows[0].kycStatus === 'VERIFIED'))
    );

    return NextResponse.json({
      success: true,
      hasConsent,
      consentLog: consentRows && consentRows.length > 0 ? consentRows[0] : null,
      record: recordRows && recordRows.length > 0 ? recordRows[0] : null,
    });
  } catch (err: any) {
    console.error('Error querying consent records:', err);
    return NextResponse.json(
      { success: false, error: err.message || 'Failed to query consent records.' },
      { status: 500 }
    );
  }
}
