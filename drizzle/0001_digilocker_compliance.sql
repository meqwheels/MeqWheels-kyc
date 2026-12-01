ALTER TABLE `kyc_records` ADD COLUMN `dl_validity` text;
ALTER TABLE `kyc_records` ADD COLUMN `digilocker_ref_key` text;
ALTER TABLE `kyc_records` ADD COLUMN `consent_valid_till` text;
ALTER TABLE `kyc_records` ADD COLUMN `verified_at` text;
ALTER TABLE `kyc_records` ADD COLUMN `purge_at` text;

CREATE TABLE IF NOT EXISTS `kyc_consent_logs` (
	`id` text PRIMARY KEY NOT NULL,
	`booking_id` text NOT NULL,
	`customer_id` text NOT NULL,
	`rider_name` text,
	`agreed` text NOT NULL,
	`purpose` text NOT NULL,
	`consent_version` text NOT NULL,
	`consent_valid_till` text,
	`user_agent` text,
	`created_at` text DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS `digilocker_oauth_sessions` (
	`state` text PRIMARY KEY NOT NULL,
	`code_verifier` text NOT NULL,
	`booking_id` text NOT NULL,
	`customer_id` text NOT NULL,
	`return_path` text NOT NULL,
	`redirect_uri` text NOT NULL,
	`expires_at` text NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP
);
