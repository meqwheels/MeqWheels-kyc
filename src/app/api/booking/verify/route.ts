import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/db';
import { kycRecords } from '@/db/schema';
import { eq } from 'drizzle-orm';

export async function POST(req: NextRequest) {
  return handleVerification(req);
}

export async function PATCH(req: NextRequest) {
  return handleVerification(req);
}

async function handleVerification(req: NextRequest) {
  try {
    const body = await req.json();
    const { customerId, kycStatus = 'PENDING' } = body;

    if (!customerId || typeof customerId !== 'string') {
      return NextResponse.json(
        { success: false, error: 'Customer ID is required.' },
        { status: 400 }
      );
    }

    const normalizedStatus = String(kycStatus).toUpperCase();
    const isDemoAllowed =
      process.env.ALLOW_DEMO_VERIFY === 'true' ||
      process.env.NEXT_PUBLIC_DEMO_MODE === 'true';

    // Compliance safeguard: VERIFIED status may only come from /api/callback after real DigiLocker OAuth unless demo mode is explicitly enabled
    if (normalizedStatus === 'VERIFIED' && !isDemoAllowed) {
      return NextResponse.json(
        {
          success: false,
          error:
            'Direct KYC verification bypass is disabled. Citizens must authenticate through DigiLocker OAuth (/api/digilocker/authorize).',
        },
        { status: 403 }
      );
    }

    if (normalizedStatus !== 'PENDING' && normalizedStatus !== 'VERIFIED') {
      return NextResponse.json(
        { success: false, error: 'Unsupported kycStatus value.' },
        { status: 400 }
      );
    }

    const trimmedCustomerId = customerId.trim();
    const db = getDb();
    await db
      .update(kycRecords)
      .set({ kycStatus: normalizedStatus })
      .where(eq(kycRecords.customerId, trimmedCustomerId));

    // Sync to remote Cloudflare D1 database with bound parameters
    try {
      const { executeRemoteD1 } = await import('@/db/remote');
      executeRemoteD1(
        `UPDATE kyc_records SET kyc_status = ? WHERE customer_id = ?;`,
        [normalizedStatus, trimmedCustomerId]
      ).catch((e) => console.error('Background remote D1 verify error:', e));
    } catch {
      // Non-blocking
    }

    return NextResponse.json({
      success: true,
      customerId: trimmedCustomerId,
      kycStatus: normalizedStatus,
      updatedAt: new Date().toISOString(),
    });
  } catch (error: any) {
    console.error('Error updating KYC status in D1:', error);
    return NextResponse.json(
      { success: false, error: error.message || 'Internal server error while updating status.' },
      { status: 500 }
    );
  }
}
