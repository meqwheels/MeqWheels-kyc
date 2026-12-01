import crypto from 'crypto';

export const DEFAULT_DIGILOCKER_BASE_URL = 'https://digilocker.meripehchaan.gov.in';
export const DEFAULT_PRODUCTION_CALLBACK_URL = 'https://meq-wheels-kyc.vercel.app/api/callback';
export const DEFAULT_SERVICE_NAME = 'MEQ WHEELS Rental KYC';
export const DEFAULT_PURPOSE = 'kyc';

export interface DigiLockerConfig {
  clientId: string;
  clientSecret: string;
  baseUrl: string;
  redirectUri: string;
  serviceName: string;
  purpose: string;
  reqDoctype?: string;
  scope?: string;
  tokenVersion: '1' | '2';
  fetchEaadhaarXml: boolean;
  allowIdentityOnly: boolean;
}

export const MANDATORY_PULL_CONSENT_TEXT = (issuerName: string, certificateName: string) =>
  `I provide my consent to share my Aadhaar Number, Date of Birth and Name from my Aadhaar eKYC information with the ${issuerName} for the purpose of fetching my ${certificateName} into DigiLocker.`;

export interface DigiLockerIssuedDoc {
  name?: string;
  type?: string;
  date?: string;
  mime?: string | Array<Record<string, string>>;
  uri?: string;
  doctype?: string;
  description?: string;
  issuerid?: string;
  issuer?: string;
}

export interface DigiLockerUserDetails {
  digilockerid?: string;
  name?: string;
  dob?: string;
  gender?: string;
  eaadhaar?: 'Y' | 'N' | string;
  reference_key?: string;
  mobile?: string;
  email?: string;
}

export interface DigiLockerTokenResponse extends DigiLockerUserDetails {
  access_token: string;
  expires_in?: number;
  token_type?: string;
  scope?: string;
  consent_valid_till?: number;
  refresh_token?: string;
  id_token?: string;
  new_account?: 'Y' | 'N' | string;
  purpose?: string;
}

/**
 * Resolves DigiLocker Requester configuration from environment variables.
 * Uses https://meq-wheels-kyc.vercel.app/api/callback as the production default redirect URI.
 */
export function getDigiLockerConfig(requestOrigin?: string): DigiLockerConfig {
  const clientId = (process.env.DIGILOCKER_CLIENT_ID || '').trim();
  const clientSecret = (process.env.DIGILOCKER_CLIENT_SECRET || '').trim();
  const baseUrl = (process.env.DIGILOCKER_BASE_URL || DEFAULT_DIGILOCKER_BASE_URL)
    .trim()
    .replace(/\/+$/, '');

  let redirectUri = (process.env.DIGILOCKER_REDIRECT_URI || '').trim();
  if (!redirectUri) {
    if (requestOrigin && (requestOrigin.includes('localhost') || requestOrigin.includes('127.0.0.1'))) {
      redirectUri = `${requestOrigin.replace(/\/+$/, '')}/api/callback`;
    } else {
      redirectUri = DEFAULT_PRODUCTION_CALLBACK_URL;
    }
  }

  // Per Spec v2.4: service_name & purpose must use only [A-Za-z0-9 _]
  const rawServiceName = (process.env.DIGILOCKER_SERVICE_NAME || DEFAULT_SERVICE_NAME).trim();
  const serviceName = rawServiceName.replace(/[^A-Za-z0-9 _]/g, ' ').replace(/\s+/g, ' ').trim();

  const rawPurpose = (process.env.DIGILOCKER_PURPOSE || DEFAULT_PURPOSE).trim();
  const purpose = rawPurpose.replace(/[^A-Za-z0-9 _]/g, ' ').replace(/\s+/g, ' ').trim() || DEFAULT_PURPOSE;

  const reqDoctype = (process.env.DIGILOCKER_REQ_DOCTYPE || '').trim() || undefined;
  const scope = (process.env.DIGILOCKER_SCOPE || '').trim() || undefined;
  const tokenVersion = process.env.DIGILOCKER_TOKEN_VERSION === '2' ? '2' : '1';
  const fetchEaadhaarXml = process.env.DIGILOCKER_FETCH_EAADHAAR_XML === 'true';
  const allowIdentityOnly = process.env.DIGILOCKER_ALLOW_IDENTITY_ONLY === 'true';

  return {
    clientId,
    clientSecret,
    baseUrl,
    redirectUri,
    serviceName,
    purpose,
    reqDoctype,
    scope,
    tokenVersion,
    fetchEaadhaarXml,
    allowIdentityOnly,
  };
}

export function isDigiLockerConfigured(config: DigiLockerConfig): boolean {
  return Boolean(config.clientId && config.clientSecret);
}

/**
 * Base64URL encoding without padding, per DigiLocker OAuth 2.0 PKCE Spec (RFC 7636).
 */
export function base64UrlEncodeNoPadding(buffer: Buffer): string {
  return buffer
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

/**
 * Generates high-entropy PKCE code_verifier (43-128 chars from unreserved set)
 * and SHA-256 S256 code_challenge.
 */
export function generatePkcePair(): { codeVerifier: string; codeChallenge: string } {
  const codeVerifier = base64UrlEncodeNoPadding(crypto.randomBytes(48)); // 64 unreserved chars
  const hash = crypto.createHash('sha256').update(codeVerifier, 'ascii').digest();
  const codeChallenge = base64UrlEncodeNoPadding(hash);
  return { codeVerifier, codeChallenge };
}

export function generateOAuthState(): string {
  return base64UrlEncodeNoPadding(crypto.randomBytes(24));
}

/**
 * Computes current UNIX timestamp in seconds (IST / POSIX epoch seconds).
 */
export function getUnixTimestampSeconds(offsetDays = 0): number {
  return Math.floor(Date.now() / 1000) + offsetDays * 86400;
}

/**
 * Builds the DigiLocker / Meri Pehchaan /public/oauth2/1/authorize URL.
 */
export function buildAuthorizationUrl(
  config: DigiLockerConfig,
  params: {
    state: string;
    codeChallenge: string;
    consentValidTillUnix?: number;
    loginHintMobile?: string;
  }
): string {
  const url = new URL(`${config.baseUrl}/public/oauth2/1/authorize`);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('client_id', config.clientId);
  url.searchParams.set('redirect_uri', config.redirectUri);
  url.searchParams.set('state', params.state);
  url.searchParams.set('code_challenge', params.codeChallenge);
  url.searchParams.set('code_challenge_method', 'S256');
  url.searchParams.set('purpose', config.purpose);
  url.searchParams.set('service_name', config.serviceName);

  if (config.reqDoctype) {
    url.searchParams.set('req_doctype', config.reqDoctype);
  }
  if (config.scope) {
    url.searchParams.set('scope', config.scope);
  }
  if (params.consentValidTillUnix) {
    url.searchParams.set('consent_valid_till', String(params.consentValidTillUnix));
  }
  if (params.loginHintMobile && /^\d{10}$/.test(params.loginHintMobile)) {
    url.searchParams.set('prompt', 'login_mobile');
    url.searchParams.set('login_hint', params.loginHintMobile);
  }

  return url.toString();
}

/**
 * Exchanges authorization code + PKCE code_verifier for an access token.
 */
export async function exchangeAuthorizationCode(
  config: DigiLockerConfig,
  code: string,
  codeVerifier: string
): Promise<DigiLockerTokenResponse> {
  const tokenPath =
    config.tokenVersion === '2' || config.scope?.includes('openid')
      ? '/public/oauth2/2/token'
      : '/public/oauth2/1/token';

  const body = new URLSearchParams({
    code,
    grant_type: 'authorization_code',
    client_id: config.clientId,
    client_secret: config.clientSecret,
    redirect_uri: config.redirectUri,
    code_verifier: codeVerifier,
  });

  const res = await fetch(`${config.baseUrl}${tokenPath}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: body.toString(),
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data?.access_token) {
    const errMsg = data?.error_description || data?.error || `Token exchange failed (${res.status})`;
    throw new Error(errMsg);
  }

  return data as DigiLockerTokenResponse;
}

/**
 * Fetches authenticated citizen profile from /public/oauth2/1/user.
 */
export async function fetchUserDetails(
  config: DigiLockerConfig,
  accessToken: string
): Promise<DigiLockerUserDetails> {
  const res = await fetch(`${config.baseUrl}/public/oauth2/1/user`, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err?.error_description || `Failed to fetch DigiLocker user (${res.status})`);
  }

  return (await res.json()) as DigiLockerUserDetails;
}

/**
 * Fetches issued document metadata list from /public/oauth2/2/files/issued.
 */
export async function fetchIssuedDocuments(
  config: DigiLockerConfig,
  accessToken: string
): Promise<DigiLockerIssuedDoc[]> {
  const res = await fetch(`${config.baseUrl}/public/oauth2/2/files/issued`, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err?.error_description || `Failed to list issued documents (${res.status})`);
  }

  const data = await res.json();
  return Array.isArray(data?.items) ? (data.items as DigiLockerIssuedDoc[]) : [];
}

/**
 * Verifies the Base64 HMAC-SHA256 `hmac` response header computed by DigiLocker using client_secret.
 */
export function verifyResponseHmac(
  payload: Buffer,
  receivedHmacHeader: string | null,
  clientSecret: string
): boolean {
  if (!receivedHmacHeader || !clientSecret) return false;
  const expected = crypto
    .createHmac('sha256', clientSecret)
    .update(payload)
    .digest('base64');

  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(receivedHmacHeader.trim(), 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

/**
 * Downloads an issued document XML (/public/oauth2/1/xml/{uri}) or file (/public/oauth2/1/file/{uri})
 * and validates its `hmac` header against client_secret.
 */
export async function fetchIssuedDocumentPayload(
  config: DigiLockerConfig,
  accessToken: string,
  uri: string,
  mode: 'xml' | 'file' = 'xml'
): Promise<{ content: Buffer; contentType: string; hmacVerified: boolean }> {
  const cleanUri = encodeURIComponent(uri.trim());
  const endpoint = `${config.baseUrl}/public/oauth2/1/${mode}/${cleanUri}`;

  const res = await fetch(endpoint, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err?.error_description || `Failed to fetch document ${mode} (${res.status})`);
  }

  const arrayBuf = await res.arrayBuffer();
  const content = Buffer.from(arrayBuf);
  const hmacHeader = res.headers.get('hmac');
  const hmacVerified = verifyResponseHmac(content, hmacHeader, config.clientSecret);

  if (hmacHeader && !hmacVerified) {
    throw new Error('DigiLocker response HMAC integrity verification failed.');
  }

  return {
    content,
    contentType: res.headers.get('content-type') || 'application/octet-stream',
    hmacVerified,
  };
}

/**
 * Fetches UIDAI e-Aadhaar XML (/public/oauth2/3/xml/eaadhaar) and verifies its `hmac` header.
 */
export async function fetchEaadhaarXml(
  config: DigiLockerConfig,
  accessToken: string
): Promise<{ maskedAadhaar: string | null; hmacVerified: boolean }> {
  const res = await fetch(`${config.baseUrl}/public/oauth2/3/xml/eaadhaar`, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err?.error_description || `Failed to fetch e-Aadhaar XML (${res.status})`);
  }

  const content = Buffer.from(await res.arrayBuffer());
  const hmacHeader = res.headers.get('hmac');
  const hmacVerified = verifyResponseHmac(content, hmacHeader, config.clientSecret);

  if (hmacHeader && !hmacVerified) {
    throw new Error('e-Aadhaar XML HMAC integrity verification failed.');
  }

  // Extract ONLY masked Aadhaar / last 4 digits; immediately discard raw XML buffer
  const xmlText = content.toString('utf8');
  const uidMatch = xmlText.match(/uid=["']([^"']+)["']/i);
  let maskedAadhaar: string | null = null;
  if (uidMatch?.[1]) {
    const raw = uidMatch[1].trim();
    const last4 = raw.slice(-4);
    if (/^\d{4}$/.test(last4)) {
      maskedAadhaar = `XXXX-XXXX-${last4}`;
    } else if (/^[xX*\d-]{8,}$/.test(raw)) {
      maskedAadhaar = raw;
    }
  }

  return { maskedAadhaar, hmacVerified };
}

/**
 * Extracts Driving Licence number and validity date from MoRTH XML or DigiLocker URI.
 */
export function extractDrivingLicenceSummary(
  uri: string,
  xmlText?: string
): { dlNumber: string | null; dlValidity: string | null } {
  let dlNumber: string | null = null;
  let dlValidity: string | null = null;

  if (xmlText) {
    const dlAttr =
      xmlText.match(/(?:dlNumber|dl_no|licNo|number|id)=["']([A-Z0-9-]{8,22})["']/i) ||
      xmlText.match(/<(?:DLNo|dlNumber|LicenseNumber)[^>]*>([^<]+)<\/(?:DLNo|dlNumber|LicenseNumber)>/i);
    if (dlAttr?.[1]) {
      dlNumber = dlAttr[1].trim();
    }

    const validAttr =
      xmlText.match(/(?:validTo|validTill|expiryDate|ntValidityTo|trValidityTo)=["']([^"']+)["']/i) ||
      xmlText.match(/<(?:ValidTo|ExpiryDate|NTValidTo)[^>]*>([^<]+)<\/(?:ValidTo|ExpiryDate|NTValidTo)>/i);
    if (validAttr?.[1]) {
      dlValidity = validAttr[1].trim();
    }
  }

  // Fallback: DigiLocker DRVLC URIs typically follow `<issuerId>-DRVLC-<DL_NUMBER>`
  if (!dlNumber && uri) {
    const parts = uri.split('-DRVLC-');
    if (parts.length === 2 && parts[1]) {
      dlNumber = parts[1].trim();
    }
  }

  return { dlNumber, dlValidity };
}

/**
 * Checks if a parsed Driving Licence validity date is in the past.
 * Supports YYYY-MM-DD, DD-MM-YYYY, DD/MM/YYYY, and DDMMYYYY formats.
 */
export function isDrivingLicenceExpired(dlValidity?: string | null): boolean {
  if (!dlValidity) return false;
  const raw = dlValidity.trim();
  let parsed: Date | null = null;

  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    parsed = new Date(`${raw}T23:59:59Z`);
  } else if (/^\d{2}[-/]\d{2}[-/]\d{4}$/.test(raw)) {
    const [dd, mm, yyyy] = raw.split(/[-/]/);
    parsed = new Date(`${yyyy}-${mm}-${dd}T23:59:59Z`);
  } else if (/^\d{8}$/.test(raw)) {
    const dd = raw.slice(0, 2);
    const mm = raw.slice(2, 4);
    const yyyy = raw.slice(4, 8);
    parsed = new Date(`${yyyy}-${mm}-${dd}T23:59:59Z`);
  } else {
    const attempt = new Date(raw);
    if (!Number.isNaN(attempt.getTime())) parsed = attempt;
  }

  if (!parsed || Number.isNaN(parsed.getTime())) return false;
  return parsed.getTime() < Date.now();
}

/**
 * Checks whether the rider name registered on the booking matches the DigiLocker account holder name
 * (token overlap check allowing middle names / initials, preventing obvious impersonation).
 */
export function doNamesMatch(
  registeredName?: string | null,
  digilockerName?: string | null
): boolean {
  if (!registeredName || !digilockerName) return true;
  const normalize = (s: string) =>
    s
      .toLowerCase()
      .replace(/[^a-z\s]/g, ' ')
      .split(/\s+/)
      .filter((t) => t.length >= 2);

  const regTokens = normalize(registeredName);
  const dlTokens = new Set(normalize(digilockerName));
  if (regTokens.length === 0 || dlTokens.size === 0) return true;

  return regTokens.some((t) => dlTokens.has(t));
}

/**
 * Validates OIDC id_token audience and expiration claims when present.
 */
export function validateIdTokenClaims(
  claims: Record<string, any> | null,
  clientId: string
): boolean {
  if (!claims) return true;
  if (claims.aud && String(claims.aud) !== clientId) return false;
  if (typeof claims.exp === 'number' && claims.exp * 1000 < Date.now()) return false;
  return true;
}

/**
 * Computes SHA-256 hex digest for DigiLocker Meta APIs (`client_secret` + ordered parameters + `ts`).
 */
export function computeMetaHmac(parts: string[]): string {
  return crypto.createHash('sha256').update(parts.join(''), 'utf8').digest('hex');
}

/**
 * Fetches registered DigiLocker issuers (/public/oauth2/1/pull/issuers).
 */
export async function fetchDigiLockerIssuers(config: DigiLockerConfig) {
  const ts = String(getUnixTimestampSeconds());
  const hmac = computeMetaHmac([config.clientSecret, config.clientId, ts]);
  const res = await fetch(`${config.baseUrl}/public/oauth2/1/pull/issuers`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ clientid: config.clientId, ts, hmac }).toString(),
  });
  if (!res.ok) throw new Error(`Failed to fetch issuers (${res.status})`);
  return res.json();
}

/**
 * Fetches search parameters for an issuer document (/public/oauth2/1/pull/parameters).
 */
export async function fetchDocumentSearchParameters(
  config: DigiLockerConfig,
  orgId: string,
  docType: string
) {
  const ts = String(getUnixTimestampSeconds());
  const hmac = computeMetaHmac([config.clientSecret, config.clientId, orgId, docType, ts]);
  const res = await fetch(`${config.baseUrl}/public/oauth2/1/pull/parameters`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      clientid: config.clientId,
      orgid: orgId,
      doctype: docType,
      ts,
      hmac,
    }).toString(),
  });
  if (!res.ok) throw new Error(`Failed to fetch document parameters (${res.status})`);
  return res.json();
}

/**
 * Pulls a document into the citizen's DigiLocker Issued Documents (/public/oauth2/1/pull/pulldocument).
 * Only proceeds when explicit consent === 'Y'.
 */
export async function pullDocumentFromIssuer(
  config: DigiLockerConfig,
  accessToken: string,
  params: {
    orgId: string;
    docType: string;
    consent: 'Y' | 'N';
    searchParams: Record<string, string>;
  }
) {
  if (params.consent !== 'Y') {
    throw new Error('Explicit user consent ("Y") is mandatory to pull a document into DigiLocker.');
  }
  const body = new URLSearchParams({
    orgid: params.orgId,
    doctype: params.docType,
    consent: params.consent,
    ...params.searchParams,
  });
  const res = await fetch(`${config.baseUrl}/public/oauth2/1/pull/pulldocument`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: body.toString(),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error_description || `Pull document failed (${res.status})`);
  }
  return data as { uri?: string };
}

/**
 * Decodes OIDC id_token payload (without modifying or persisting raw tokens) to read standard claims.
 */
export function decodeJwtPayload(idToken?: string): Record<string, any> | null {
  if (!idToken) return null;
  try {
    const parts = idToken.split('.');
    if (parts.length !== 3) return null;
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const json = Buffer.from(base64, 'base64').toString('utf8');
    return JSON.parse(json);
  } catch {
    return null;
  }
}

/**
 * Revokes an access or refresh token at /public/oauth2/1/revoke using HTTP Basic Authentication.
 */
export async function revokeToken(
  config: DigiLockerConfig,
  token: string,
  tokenTypeHint: 'access_token' | 'refresh_token' = 'access_token'
): Promise<void> {
  if (!token || !config.clientId || !config.clientSecret) return;
  const basic = Buffer.from(`${config.clientId}:${config.clientSecret}`, 'utf8').toString('base64');

  await fetch(`${config.baseUrl}/public/oauth2/1/revoke`, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${basic}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: new URLSearchParams({
      token,
      token_type_hint: tokenTypeHint,
    }).toString(),
  }).catch((err) => {
    console.error('DigiLocker token revoke warning:', err?.message || err);
  });
}

/**
 * Signs and verifies an HTTP-only transaction cookie payload so OAuth state + PKCE verifier
 * survive serverless redirects even if remote D1 migration is pending.
 */
export function signTransactionPayload(payload: object, secret: string): string {
  const encoded = base64UrlEncodeNoPadding(Buffer.from(JSON.stringify(payload), 'utf8'));
  const sig = base64UrlEncodeNoPadding(
    crypto.createHmac('sha256', secret).update(encoded).digest()
  );
  return `${encoded}.${sig}`;
}

export function verifyTransactionPayload<T = Record<string, any>>(
  signedValue: string | undefined,
  secret: string
): T | null {
  if (!signedValue || !secret) return null;
  const parts = signedValue.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  const expectedSig = base64UrlEncodeNoPadding(
    crypto.createHmac('sha256', secret).update(encoded).digest()
  );
  const a = Buffer.from(sig, 'utf8');
  const b = Buffer.from(expectedSig, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;

  try {
    const base64 = encoded.replace(/-/g, '+').replace(/_/g, '/');
    return JSON.parse(Buffer.from(base64, 'base64').toString('utf8')) as T;
  } catch {
    return null;
  }
}
