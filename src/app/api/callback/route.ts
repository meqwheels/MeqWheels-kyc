import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/db';
import { digilockerOauthSessions, kycRecords } from '@/db/schema';
import { eq } from 'drizzle-orm';
import {
  decodeJwtPayload,
  doNamesMatch,
  extractDrivingLicenceSummary,
  fetchEaadhaarXml,
  fetchIssuedDocumentPayload,
  fetchIssuedDocuments,
  fetchUserDetails,
  getDigiLockerConfig,
  isDigiLockerConfigured,
  isDrivingLicenceExpired,
  revokeToken,
  validateIdTokenClaims,
  verifyTransactionPayload,
} from '@/lib/digilocker';
import { OAUTH_TX_COOKIE } from '@/app/api/digilocker/authorize/route';

interface OAuthTxPayload {
  state: string;
  codeVerifier: string;
  bookingId: string;
  customerId: string;
  returnPath: string;
  redirectUri: string;
  expiresAt: string;
}

function redirectWithError(
  origin: string,
  returnPath: string,
  errorCode: string,
  errorDescription: string
) {
  const safePath = returnPath.startsWith('/') && !returnPath.startsWith('//') ? returnPath : '/';
  const dest = new URL(safePath, origin);
  dest.searchParams.set('dl_error', errorCode);
  dest.searchParams.set('dl_error_desc', errorDescription);
  const res = NextResponse.redirect(dest);
  res.cookies.delete(OAUTH_TX_COOKIE);
  return res;
}

export async function GET(req: NextRequest) {
  const { searchParams, origin } = new URL(req.url);
  const code = searchParams.get('code');
  const state = searchParams.get('state');
  const oauthError = searchParams.get('error');
  const oauthErrorDesc = searchParams.get('error_description');

  const config = getDigiLockerConfig(origin);
  if (!isDigiLockerConfigured(config)) {
    return redirectWithError(
      origin,
      '/',
      'digilocker_not_configured',
      'DigiLocker client credentials are missing on the server.'
    );
  }

  // 1. Recover OAuth PKCE transaction from signed HttpOnly cookie or DB
  let tx: OAuthTxPayload | null = verifyTransactionPayload<OAuthTxPayload>(
    req.cookies.get(OAUTH_TX_COOKIE)?.value,
    config.clientSecret
  );

  const db = getDb();

  if ((!tx || (state && tx.state !== state)) && state) {
    try {
      const rows = await db
        .select()
        .from(digilockerOauthSessions)
        .where(eq(digilockerOauthSessions.state, state))
        .limit(1);

      if (rows && rows.length > 0) {
        tx = {
          state: rows[0].state,
          codeVerifier: rows[0].codeVerifier,
          bookingId: rows[0].bookingId,
          customerId: rows[0].customerId,
          returnPath: rows[0].returnPath,
          redirectUri: rows[0].redirectUri,
          expiresAt: rows[0].expiresAt,
        };
      } else {
        const { queryRemoteD1 } = await import('@/db/remote');
        const remoteRows = await queryRemoteD1(
          `SELECT state, code_verifier as codeVerifier, booking_id as bookingId, customer_id as customerId, return_path as returnPath, redirect_uri as redirectUri, expires_at as expiresAt FROM digilocker_oauth_sessions WHERE state = ? LIMIT 1;`,
          [state]
        );
        if (remoteRows && remoteRows.length > 0) {
          tx = remoteRows[0] as OAuthTxPayload;
        }
      }
    } catch (err) {
      console.error('OAuth session lookup error:', err);
    }
  }

  const fallbackReturnPath = tx?.returnPath || (tx?.bookingId ? `/kyc/${encodeURIComponent(tx.bookingId)}` : '/kyc');

  // 2. Handle DigiLocker denial or OAuth error callback
  if (oauthError) {
    return redirectWithError(
      origin,
      fallbackReturnPath,
      oauthError,
      oauthErrorDesc || 'Citizen declined or cancelled DigiLocker authorization.'
    );
  }

  // 3. Validate state, code, and expiry
  if (!state || !code || !tx || tx.state !== state) {
    return redirectWithError(
      origin,
      fallbackReturnPath,
      'invalid_state',
      'Invalid or missing OAuth state parameter. Please restart DigiLocker verification.'
    );
  }

  if (new Date(tx.expiresAt).getTime() < Date.now()) {
    return redirectWithError(
      origin,
      fallbackReturnPath,
      'session_expired',
      'DigiLocker verification session expired. Please retry.'
    );
  }

  // Clean up one-time OAuth session record
  try {
    await db.delete(digilockerOauthSessions).where(eq(digilockerOauthSessions.state, state));
    const { executeRemoteD1 } = await import('@/db/remote');
    executeRemoteD1(`DELETE FROM digilocker_oauth_sessions WHERE state = ?;`, [state]).catch(() => {});
  } catch {
    // Non-blocking
  }

  let accessTokenToRevoke: string | null = null;
  let refreshTokenToRevoke: string | null = null;

  try {
    // Ensure token exchange uses exact redirect_uri passed in /authorize
    const effectiveConfig = { ...config, redirectUri: tx.redirectUri || config.redirectUri };

    // 4. Exchange authorization code + PKCE code_verifier for Bearer access token
    const tokenRes = await (await import('@/lib/digilocker')).exchangeAuthorizationCode(
      effectiveConfig,
      code,
      tx.codeVerifier
    );
    accessTokenToRevoke = tokenRes.access_token;
    refreshTokenToRevoke = tokenRes.refresh_token || null;

    // 5. Read & validate OIDC claims (if present) and fetch /public/oauth2/1/user
    const idClaims = decodeJwtPayload(tokenRes.id_token);
    if (!validateIdTokenClaims(idClaims, effectiveConfig.clientId)) {
      return redirectWithError(
        origin,
        fallbackReturnPath,
        'invalid_id_token',
        'DigiLocker identity token failed audience or expiration validation.'
      );
    }

    let userDetails = {
      digilockerid: tokenRes.digilockerid || idClaims?.sub,
      name: tokenRes.name || idClaims?.given_name || idClaims?.name,
      eaadhaar: tokenRes.eaadhaar,
      reference_key: tokenRes.reference_key || idClaims?.user_sso_id,
    };

    try {
      const apiUser = await fetchUserDetails(effectiveConfig, tokenRes.access_token);
      userDetails = {
        digilockerid: apiUser.digilockerid || userDetails.digilockerid,
        name: apiUser.name || userDetails.name,
        eaadhaar: apiUser.eaadhaar || userDetails.eaadhaar,
        reference_key: apiUser.reference_key || userDetails.reference_key,
      };
    } catch (userErr) {
      console.warn('User detail endpoint warning (using token/id_token claims):', userErr);
    }

    // 5b. Verify rider name on booking matches DigiLocker account holder (Terms §4 anti-impersonation)
    try {
      let existingRows = await db
        .select({ name: kycRecords.name })
        .from(kycRecords)
        .where(eq(kycRecords.customerId, tx.customerId))
        .limit(1);

      if (!existingRows || existingRows.length === 0) {
        const { queryRemoteD1 } = await import('@/db/remote');
        const remote = await queryRemoteD1(
          `SELECT name FROM kyc_records WHERE customer_id = ? LIMIT 1;`,
          [tx.customerId]
        );
        if (remote && remote.length > 0) existingRows = remote;
      }

      const bookedName = existingRows?.[0]?.name;
      if (bookedName && userDetails.name && !doNamesMatch(bookedName, userDetails.name)) {
        return redirectWithError(
          origin,
          fallbackReturnPath,
          'name_mismatch',
          `DigiLocker account holder name (${userDetails.name}) does not match registered rider (${bookedName}).`
        );
      }
    } catch (nameCheckErr) {
      console.warn('Booking name check warning:', nameCheckErr);
    }

    // 6. List issued documents and verify MoRTH Driving Licence (DRVLC) + HMAC integrity
    const grantedScopes = (tokenRes.scope || '').split(/\s+/).filter(Boolean);
    const issuedDocs = await fetchIssuedDocuments(effectiveConfig, tokenRes.access_token).catch(
      (err) => {
        console.warn('Issued documents fetch warning:', err);
        return [];
      }
    );
    const dlDoc = issuedDocs.find(
      (doc) =>
        doc.doctype?.toUpperCase() === 'DRVLC' ||
        doc.description?.toLowerCase().includes('driving')
    );

    let dlNo: string | null = idClaims?.driving_licence || null;
    let dlValidity: string | null = null;

    if (dlDoc?.uri) {
      const hasXml =
        typeof dlDoc.mime === 'string'
          ? dlDoc.mime.toLowerCase().includes('xml')
          : Array.isArray(dlDoc.mime) &&
            dlDoc.mime.some((m) => Object.keys(m).some((k) => k.toLowerCase().includes('xml')));

      if (hasXml) {
        const dlXml = await fetchIssuedDocumentPayload(
          effectiveConfig,
          tokenRes.access_token,
          dlDoc.uri,
          'xml'
        );
        const summary = extractDrivingLicenceSummary(dlDoc.uri, dlXml.content.toString('utf8'));
        dlNo = summary.dlNumber || dlNo;
        dlValidity = summary.dlValidity;
      } else {
        // Verify file HMAC integrity without storing raw document binary in DB
        await fetchIssuedDocumentPayload(effectiveConfig, tokenRes.access_token, dlDoc.uri, 'file');
        const summary = extractDrivingLicenceSummary(dlDoc.uri);
        dlNo = summary.dlNumber || dlNo;
      }
    }

    // Enforce Section 3 MVA Driving Licence mandate unless DIGILOCKER_ALLOW_IDENTITY_ONLY=true
    if (!effectiveConfig.allowIdentityOnly && !dlDoc && !dlNo) {
      const hasIssuedScope = grantedScopes.some(
        (s) => s === 'files.issueddocs' || s.includes('DRVLC')
      );
      if (!hasIssuedScope && grantedScopes.length > 0) {
        return redirectWithError(
          origin,
          fallbackReturnPath,
          'dl_scope_declined',
          'Driving Licence access was not granted on the DigiLocker consent screen. Please approve Driving Licence sharing and retry.'
        );
      }
      return redirectWithError(
        origin,
        fallbackReturnPath,
        'dl_not_found',
        'No MoRTH Driving Licence (DRVLC) was found in your DigiLocker Issued Documents. Please fetch your Driving Licence inside DigiLocker and retry.'
      );
    }

    if (isDrivingLicenceExpired(dlValidity)) {
      return redirectWithError(
        origin,
        fallbackReturnPath,
        'dl_expired',
        `Driving Licence expired (${dlValidity}). An active, non-expired Driving Licence is mandatory under Section 3 of the Motor Vehicles Act.`
      );
    }

    // 7. Masked Aadhaar verification only (never raw 12-digit Aadhaar or raw XML)
    let maskedAadhaar: string | null = idClaims?.masked_aadhaar || null;
    if (
      !maskedAadhaar &&
      effectiveConfig.fetchEaadhaarXml &&
      userDetails.eaadhaar === 'Y'
    ) {
      try {
        const eaadhaarResult = await fetchEaadhaarXml(effectiveConfig, tokenRes.access_token);
        maskedAadhaar = eaadhaarResult.maskedAadhaar;
      } catch (aadhaarErr) {
        console.warn('e-Aadhaar XML check warning:', aadhaarErr);
      }
    }
    if (!maskedAadhaar && userDetails.eaadhaar === 'Y') {
      maskedAadhaar = 'UIDAI-VERIFIED';
    }

    const now = new Date();
    const verifiedAt = now.toISOString();
    const purgeAt = new Date(now.getTime() + 180 * 24 * 60 * 60 * 1000).toISOString();
    const consentValidTill = tokenRes.consent_valid_till
      ? new Date(tokenRes.consent_valid_till * 1000).toISOString()
      : purgeAt;
    const refKey = userDetails.reference_key || userDetails.digilockerid || `DL-${Date.now()}`;

    // 8. Persist verification outcome in local DB + remote D1 (never storing tokens or raw XML)
    try {
      await db
        .update(kycRecords)
        .set({
          kycStatus: 'VERIFIED',
          dlNo: dlNo || undefined,
          dlValidity: dlValidity || undefined,
          aadhaarNo: maskedAadhaar || undefined,
          digilockerRefKey: refKey,
          consentValidTill,
          verifiedAt,
          purgeAt,
        })
        .where(eq(kycRecords.customerId, tx.customerId));
    } catch (localErr) {
      console.warn('Local DB KYC update warning:', localErr);
    }

    try {
      const { executeRemoteD1 } = await import('@/db/remote');
      const updated = await executeRemoteD1(
        `UPDATE kyc_records SET kyc_status = ?, dl_no = COALESCE(?, dl_no), dl_validity = COALESCE(?, dl_validity), aadhaar_no = COALESCE(?, aadhaar_no), digilocker_ref_key = ?, consent_valid_till = ?, verified_at = ?, purge_at = ? WHERE customer_id = ?;`,
        [
          'VERIFIED',
          dlNo,
          dlValidity,
          maskedAadhaar,
          refKey,
          consentValidTill,
          verifiedAt,
          purgeAt,
          tx.customerId,
        ]
      );

      // Backward-compatible fallback if remote D1 hasn't run 0001_digilocker_compliance.sql yet
      if (!updated) {
        await executeRemoteD1(
          `UPDATE kyc_records SET kyc_status = ?, dl_no = COALESCE(?, dl_no), aadhaar_no = COALESCE(?, aadhaar_no) WHERE customer_id = ?;`,
          ['VERIFIED', dlNo, maskedAadhaar, tx.customerId]
        );
      }
    } catch (remoteErr) {
      console.error('Remote D1 verification update error:', remoteErr);
    }

    // 9. Redirect back to booking KYC page
    const successUrl = new URL(fallbackReturnPath, origin);
    successUrl.searchParams.set('dl_status', 'verified');
    successUrl.searchParams.set('customerId', tx.customerId);
    if (dlNo) successUrl.searchParams.set('dl_no', dlNo);

    const response = NextResponse.redirect(successUrl);
    response.cookies.delete(OAUTH_TX_COOKIE);
    return response;
  } catch (err: any) {
    console.error('DigiLocker callback processing error:', err);
    return redirectWithError(
      origin,
      fallbackReturnPath,
      'verification_failed',
      err?.message || 'DigiLocker verification failed. Please retry.'
    );
  } finally {
    // 10. Revoke DigiLocker tokens immediately once KYC verification finishes (Terms §4d / §6b)
    if (accessTokenToRevoke) {
      await revokeToken(config, accessTokenToRevoke, 'access_token');
    }
    if (refreshTokenToRevoke) {
      await revokeToken(config, refreshTokenToRevoke, 'refresh_token');
    }
  }
}
