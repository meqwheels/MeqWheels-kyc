/**
 * Business Identity and Operational Configuration
 *
 * IMPORTANT FOR OWNER:
 * Before production go-live under DigiLocker Terms of Use (June 2025),
 * verify that registered legal entity details, registrationNumber, gstin,
 * and named Grievance Officer details match your NeGD/API Setu onboarding record.
 */

export const BUSINESS_CONFIG = {
  // Brand & Public Identity
  brandName: 'MEQ WHEELS',
  tagline: 'Rental Counter KYC & Fleet Terminal',

  // Registered Legal Entity Details
  legalEntityName: 'MEQ WHEELS',

  // Registration & Tax Identifiers [VERIFY_REGISTERED_IDS_BEFORE_AUDIT]
  registrationNumber: 'MSME Registered Enterprise',
  gstin: 'Available on Request',

  // Physical Location & Rental Counter
  registeredAddress: {
    street: 'Joyville Hadapsar Annexe',
    locality: 'Solapur Highway, Shewalwadi',
    city: 'Pune',
    state: 'Maharashtra',
    pincode: '412307',
    country: 'India',
  },

  // Operating Hours
  operatingHours: '24hrs',

  // Customer Support Contact Channels
  contact: {
    supportEmail: 'support@meqwheels.com',
    supportPhone: '+91 8530454495',
    rentalDeskHelpline: '+91 8530454495',
  },

  // Grievance Redressal Officer (Mandated under DPDP Act 2023 & IT Act 2000)
  grievanceOfficer: {
    name: 'Grievance Redressal Officer',
    designation: 'Data Protection & Grievance Cell, MEQ WHEELS',
    email: 'grievance@meqwheels.com',
    phone: '+91 8530454495',
    address: 'Joyville Hadapsar Annexe, Solapur Highway, Shewalwadi, Pune 412307, Maharashtra, India',
  },

  // Data Retention Policy Parameters
  dataRetention: {
    // Retention rationale: CMVR regulations & commercial agreement validity
    activeRentalRetentionDays: 'Duration of the active vehicle rental agreement',
    auditArchiveRetentionDays: '180 days post vehicle return for regulatory audit & dispute resolution',
    deletionProcess: 'Automated database purge upon expiration of the 180-day statutory audit window',
  },

  // DigiLocker Requester Configuration Reference (API Setu / Meri Pehchaan Spec v2.4)
  digiLocker: {
    partnerPortalUrl: 'https://partners.apisetu.gov.in',
    legacyPartnerPortalUrl: 'https://partners.digilocker.gov.in',
    productionBaseUrl: 'https://digilocker.meripehchaan.gov.in',
    registeredCallbackUrl: 'https://meq-wheels-kyc.vercel.app/api/callback',
    issuerAuthority: 'National e-Governance Division (NeGD) & Ministry of Road Transport and Highways (MoRTH)',
    neGdComplianceEmail: 'partners@digitallocker.gov.in',
    requestedDocTypes: [
      {
        code: 'DRVLC',
        name: 'Driving Licence (DL)',
        purpose: 'Verification of authorization to ride motor vehicles under Section 3 of the Motor Vehicles Act, 1988.',
      },
      {
        code: 'ADHAR',
        name: 'Aadhaar (Masked / e-KYC Verification)',
        purpose: 'Identity verification of the registered rider without storing raw 12-digit Aadhaar numbers.',
      },
    ],
  },
};
