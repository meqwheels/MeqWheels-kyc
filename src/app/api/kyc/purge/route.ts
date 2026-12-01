import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/db';
import { digilockerOauthSessions, kycConsentLogs, kycRecords } from '@/db/schema';
import { lt, or, and, isNull } from 'drizzle-orm';

/**
 * Enforces the 180-day statutory data retention & purge policy (DPDP Act 2023 & DigiLocker Terms §4d).
 * Intended to be invoked by a scheduled cron job (e.g. Vercel Cron) with Authorization: Bearer <CRON_SECRET>.
 */
async function handlePurge(req: NextRequest) {
  const secret = (process.env.CRON_SECRET || process.env.PURGE_API_SECRET || '').trim();
  const authHeader = req.headers.get('authorization') || '';

  if (!secret || authHeader !== `Bearer ${secret}`) {
    return NextResponse.json(
      { success: false, error: 'Unauthorized purge request.' },
      { status: 401 }
    );
  }

  const nowIso = new Date().toISOString();
  const cutoff180DaysIso = new Date(Date.now() - 180 * 24 * 60 * 60 * 1000).toISOString();

  try {
    const db = getDb();

    await db
      .delete(kycRecords)
      .where(
        or(
          lt(kycRecords.purgeAt, nowIso),
          and(isNull(kycRecords.purgeAt), lt(kycRecords.createdAt, cutoff180DaysIso))
        )
      );

    await db.delete(kycConsentLogs).where(lt(kycConsentLogs.createdAt, cutoff180DaysIso));
    await db.delete(digilockerOauthSessions).where(lt(digilockerOauthSessions.expiresAt, nowIso));

    try {
      const { executeRemoteD1 } = await import('@/db/remote');
      await executeRemoteD1(
        `DELETE FROM kyc_records WHERE purge_at < ? OR (purge_at IS NULL AND created_at < ?);`,
        [nowIso, cutoff180DaysIso]
      );
      await executeRemoteD1(`DELETE FROM kyc_consent_logs WHERE created_at < ?;`, [
        cutoff180DaysIso,
      ]);
      await executeRemoteD1(`DELETE FROM digilocker_oauth_sessions WHERE expires_at < ?;`, [
        nowIso,
      ]);
    } catch {
      // Non-blocking if remote D1 is not configured
    }

    return NextResponse.json({
      success: true,
      purgedBefore: cutoff180DaysIso,
      executedAt: nowIso,
    });
  } catch (err: any) {
    console.error('Data retention purge error:', err);
    return NextResponse.json(
      { success: false, error: err?.message || 'Failed to execute retention purge.' },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  return handlePurge(req);
}

export async function GET(req: NextRequest) {
  return handlePurge(req);
}
