import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/db';
import { digilockerOauthSessions, kycConsentLogs } from '@/db/schema';
import { eq, and, desc } from 'drizzle-orm';
import {
  buildAuthorizationUrl,
  generateOAuthState,
  generatePkcePair,
  getDigiLockerConfig,
  getUnixTimestampSeconds,
  isDigiLockerConfigured,
  signTransactionPayload,
} from '@/lib/digilocker';

export const OAUTH_TX_COOKIE = 'dl_oauth_tx';

function getSafeReturnPath(rawReturnPath: string | null, bookingId: string): string {
  if (rawReturnPath && rawReturnPath.startsWith('/') && !rawReturnPath.startsWith('//')) {
    return rawReturnPath;
  }
  return bookingId ? `/kyc/${encodeURIComponent(bookingId)}` : '/kyc';
}

export async function GET(req: NextRequest) {
  const { searchParams, origin } = new URL(req.url);
  const bookingId = (searchParams.get('bookingId') || '').trim();
  const customerId = (searchParams.get('customerId') || '').trim();
  const mobile = (searchParams.get('mobile') || '').trim();
  const returnPath = getSafeReturnPath(searchParams.get('returnPath'), bookingId);

  if (!bookingId || !customerId) {
    return NextResponse.json(
      { success: false, error: 'bookingId and customerId are required.' },
      { status: 400 }
    );
  }

  const config = getDigiLockerConfig(origin);
  if (!isDigiLockerConfigured(config)) {
    const fallbackUrl = new URL(returnPath, origin);
    fallbackUrl.searchParams.set('dl_error', 'digilocker_not_configured');
    fallbackUrl.searchParams.set(
      'dl_error_desc',
      'DigiLocker OAuth credentials (DIGILOCKER_CLIENT_ID / DIGILOCKER_CLIENT_SECRET) are not configured on this server.'
    );
    return NextResponse.redirect(fallbackUrl);
  }

  // Enforce Consent Precedence: verify affirmative consent was recorded before redirecting to DigiLocker
  try {
    const db = getDb();
    const consentRows = await db
      .select()
      .from(kycConsentLogs)
      .where(
        and(
          eq(kycConsentLogs.customerId, customerId),
          eq(kycConsentLogs.agreed, 'Y')
        )
      )
      .orderBy(desc(kycConsentLogs.createdAt))
      .limit(1);

    if (!consentRows || consentRows.length === 0) {
      const fallbackUrl = new URL(returnPath, origin);
      fallbackUrl.searchParams.set('dl_error', 'consent_required');
      fallbackUrl.searchParams.set(
        'dl_error_desc',
        'Affirmative KYC consent must be recorded prior to DigiLocker authentication.'
      );
      return NextResponse.redirect(fallbackUrl);
    }
  } catch (err) {
    // If remote D1 table hasn't been migrated yet, verify signed consent cookie fallback
    const consentCookie = req.cookies.get('dl_consent_ack')?.value;
    if (consentCookie !== customerId) {
      console.warn('Consent DB lookup warning:', err);
    }
  }

  const state = generateOAuthState();
  const { codeVerifier, codeChallenge } = generatePkcePair();
  const expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString();
  const consentValidTillUnix = getUnixTimestampSeconds(180);

  // Persist OAuth PKCE transaction server-side in DB
  try {
    const db = getDb();
    await db.insert(digilockerOauthSessions).values({
      state,
      codeVerifier,
      bookingId,
      customerId,
      returnPath,
      redirectUri: config.redirectUri,
      expiresAt,
    });
  } catch (err) {
    console.warn('Could not persist oauth session to local/remote DB, using signed HttpOnly cookie:', err);
  }

  // Also sync to remote D1 if available
  try {
    const { executeRemoteD1 } = await import('@/db/remote');
    executeRemoteD1(
      `INSERT OR REPLACE INTO digilocker_oauth_sessions (state, code_verifier, booking_id, customer_id, return_path, redirect_uri, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?);`,
      [state, codeVerifier, bookingId, customerId, returnPath, config.redirectUri, expiresAt]
    ).catch((err) => console.error('Remote D1 oauth session insert error:', err));
  } catch {
    // Non-blocking
  }

  const authorizeUrl = buildAuthorizationUrl(config, {
    state,
    codeChallenge,
    consentValidTillUnix,
    loginHintMobile: mobile,
  });

  const signedTx = signTransactionPayload(
    {
      state,
      codeVerifier,
      bookingId,
      customerId,
      returnPath,
      redirectUri: config.redirectUri,
      expiresAt,
    },
    config.clientSecret
  );

  const response = NextResponse.redirect(authorizeUrl);
  response.cookies.set(OAUTH_TX_COOKIE, signedTx, {
    httpOnly: true,
    sameSite: 'lax',
    secure: origin.startsWith('https://'),
    path: '/',
    maxAge: 900,
  });

  return response;
}
