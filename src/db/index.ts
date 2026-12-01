import { drizzle as drizzleD1 } from 'drizzle-orm/d1';
import * as schema from './schema';

let localDbInstance: any = null;

const DEFAULT_DB_ID = '699c3cc6-9c31-495a-bd86-069f035835c5';

/**
 * Creates a standard Cloudflare D1 REST client allowing Drizzle ORM
 * to communicate directly with Cloudflare D1 over HTTPS from anywhere (including Vercel).
 */
function createD1HttpClient(accountId: string, apiToken: string, databaseId: string) {
  const url = `https://api.cloudflare.com/client/v4/accounts/${accountId}/d1/database/${databaseId}/query`;

  return {
    prepare(query: string) {
      let boundParams: any[] = [];
      const stmt = {
        bind(...params: any[]) {
          boundParams = params.map((p) => (p instanceof Date ? p.toISOString() : p));
          return stmt;
        },
        async all() {
          const res = await fetch(url, {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${apiToken}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({ sql: query, params: boundParams }),
          });
          const data = await res.json();
          if (!res.ok || data.success === false) {
            const msg = data.errors?.[0]?.message || data.error || `Cloudflare D1 HTTP Error (${res.status})`;
            throw new Error(msg);
          }
          const firstResult = data.result?.[0];
          return {
            results: firstResult?.results || [],
            success: true,
            meta: firstResult?.meta || {},
          };
        },
        async run() {
          return stmt.all();
        },
        async first(colName?: string) {
          const res = await stmt.all();
          const row = res.results?.[0];
          if (!row) return null;
          return colName ? row[colName] : row;
        },
        async raw() {
          const res = await stmt.all();
          return res.results.map((r: any) => Object.values(r));
        },
      };
      return stmt;
    },
    async batch(statements: any[]) {
      return Promise.all(statements.map((s: any) => s.all()));
    },
    async exec(query: string) {
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ sql: query, params: [] }),
      });
      const data = await res.json();
      if (!res.ok || data.success === false) {
        throw new Error(data.errors?.[0]?.message || 'Cloudflare D1 exec failed');
      }
      return { count: 1, duration: 0 };
    },
  };
}

function ensureLocalSqliteSchema(sqlite: any) {
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS kyc_records (
      booking_id         TEXT NOT NULL,
      customer_id        TEXT PRIMARY KEY,
      name               TEXT NOT NULL,
      phone_no           TEXT NOT NULL,
      vehicle_no         TEXT NOT NULL,
      aadhaar_no         TEXT,
      aadhaar_file       TEXT,
      dl_no              TEXT,
      dl_file            TEXT,
      dl_validity        TEXT,
      digilocker_ref_key TEXT,
      consent_valid_till TEXT,
      verified_at        TEXT,
      purge_at           TEXT,
      kyc_status         TEXT DEFAULT 'PENDING',
      created_at         DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS kyc_consent_logs (
      id                 TEXT PRIMARY KEY,
      booking_id         TEXT NOT NULL,
      customer_id        TEXT NOT NULL,
      rider_name         TEXT,
      agreed             TEXT NOT NULL,
      purpose            TEXT NOT NULL,
      consent_version    TEXT NOT NULL,
      consent_valid_till TEXT,
      user_agent         TEXT,
      created_at         DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS digilocker_oauth_sessions (
      state              TEXT PRIMARY KEY,
      code_verifier      TEXT NOT NULL,
      booking_id         TEXT NOT NULL,
      customer_id        TEXT NOT NULL,
      return_path        TEXT NOT NULL,
      redirect_uri       TEXT NOT NULL,
      expires_at         TEXT NOT NULL,
      created_at         DATETIME DEFAULT CURRENT_TIMESTAMP
    );
  `);

  // Safely upgrade an existing local SQLite table with any missing compliance columns
  const cols = sqlite.prepare(`PRAGMA table_info(kyc_records);`).all() as Array<{ name: string }>;
  const existing = new Set(cols.map((c) => c.name));
  const additions: Array<[string, string]> = [
    ['dl_validity', 'TEXT'],
    ['digilocker_ref_key', 'TEXT'],
    ['consent_valid_till', 'TEXT'],
    ['verified_at', 'TEXT'],
    ['purge_at', 'TEXT'],
  ];
  for (const [col, type] of additions) {
    if (!existing.has(col)) {
      sqlite.exec(`ALTER TABLE kyc_records ADD COLUMN ${col} ${type};`);
    }
  }
}

/**
 * Returns a Drizzle ORM database instance.
 * Priority:
 * 1. Cloudflare Workers native D1 binding (`env.DB` or `globalThis.DB`).
 * 2. Cloudflare D1 REST API via HTTPS if `CLOUDFLARE_ACCOUNT_ID` & `CLOUDFLARE_API_TOKEN` are set (e.g. on Vercel).
 * 3. Local/Serverless SQLite fallback using better-sqlite3 in os.tmpdir() (safe on Vercel read-only filesystems).
 */
export function getDb(): any {
  // 1. Native Cloudflare D1 binding (Cloudflare Pages / Workers runtime)
  const cloudflareD1 = (process.env as any).DB || (globalThis as any).DB;
  if (cloudflareD1 && typeof cloudflareD1.prepare === 'function') {
    return drizzleD1(cloudflareD1, { schema });
  }

  // 2. Cloudflare D1 REST API (allows Vercel deployments to connect directly to Cloudflare D1)
  const accountId = process.env.CLOUDFLARE_ACCOUNT_ID;
  const apiToken = process.env.CLOUDFLARE_API_TOKEN || process.env.CLOUDFLARE_D1_TOKEN;
  const databaseId = process.env.CLOUDFLARE_DATABASE_ID || DEFAULT_DB_ID;

  if (accountId && apiToken) {
    const httpClient = createD1HttpClient(accountId, apiToken, databaseId);
    return drizzleD1(httpClient as any, { schema });
  }

  // 3. Serverless / Local SQLite fallback using better-sqlite3
  if (!localDbInstance) {
    const Database = require('better-sqlite3');
    const path = require('path');
    const os = require('os');

    // On Vercel and AWS Lambda, process.cwd() is read-only.
    // Writes are only permitted in os.tmpdir() (/tmp).
    const isServerless = Boolean(
      process.env.VERCEL ||
      process.env.AWS_LAMBDA_FUNCTION_NAME ||
      process.env.LAMBDA_TASK_ROOT
    );

    const dbDir = isServerless ? os.tmpdir() : process.cwd();
    const dbPath = path.resolve(dbDir, 'd1-local.sqlite');
    const sqlite = new Database(dbPath);
    ensureLocalSqliteSchema(sqlite);

    const { drizzle } = require('drizzle-orm/better-sqlite3');
    localDbInstance = drizzle(sqlite, { schema });
  }

  return localDbInstance;
}
