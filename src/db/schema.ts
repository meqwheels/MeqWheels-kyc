import { sqliteTable, text } from 'drizzle-orm/sqlite-core';
import { sql } from 'drizzle-orm';

export const kycRecords = sqliteTable('kyc_records', {
  bookingId: text('booking_id').notNull(),
  customerId: text('customer_id').primaryKey(),

  name: text('name').notNull(),
  phoneNo: text('phone_no').notNull(),
  vehicleNo: text('vehicle_no').notNull(),

  // Masked UIDAI reference only (never raw 12-digit Aadhaar)
  aadhaarNo: text('aadhaar_no'),
  aadhaarFile: text('aadhaar_file'),

  dlNo: text('dl_no'),
  dlFile: text('dl_file'),
  dlValidity: text('dl_validity'),

  digilockerRefKey: text('digilocker_ref_key'),
  consentValidTill: text('consent_valid_till'),
  verifiedAt: text('verified_at'),
  purgeAt: text('purge_at'),

  kycStatus: text('kyc_status').default('PENDING'),

  createdAt: text('created_at').default(sql`CURRENT_TIMESTAMP`),
});

export const kycConsentLogs = sqliteTable('kyc_consent_logs', {
  id: text('id').primaryKey(),
  bookingId: text('booking_id').notNull(),
  customerId: text('customer_id').notNull(),
  riderName: text('rider_name'),
  agreed: text('agreed').notNull(), // 'Y' | 'N'
  purpose: text('purpose').notNull(),
  consentVersion: text('consent_version').notNull(),
  consentValidTill: text('consent_valid_till'),
  userAgent: text('user_agent'),
  createdAt: text('created_at').default(sql`CURRENT_TIMESTAMP`),
});

export const digilockerOauthSessions = sqliteTable('digilocker_oauth_sessions', {
  state: text('state').primaryKey(),
  codeVerifier: text('code_verifier').notNull(),
  bookingId: text('booking_id').notNull(),
  customerId: text('customer_id').notNull(),
  returnPath: text('return_path').notNull(),
  redirectUri: text('redirect_uri').notNull(),
  expiresAt: text('expires_at').notNull(),
  createdAt: text('created_at').default(sql`CURRENT_TIMESTAMP`),
});

export type KycRecord = typeof kycRecords.$inferSelect;
export type NewKycRecord = typeof kycRecords.$inferInsert;
export type KycConsentLog = typeof kycConsentLogs.$inferSelect;
export type NewKycConsentLog = typeof kycConsentLogs.$inferInsert;
export type DigilockerOauthSession = typeof digilockerOauthSessions.$inferSelect;
export type NewDigilockerOauthSession = typeof digilockerOauthSessions.$inferInsert;
