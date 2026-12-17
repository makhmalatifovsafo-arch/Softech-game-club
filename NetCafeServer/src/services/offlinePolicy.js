import {createHash} from 'node:crypto';

// Cloud and older servers require a finite expiry. This date represents the
// perpetual subscription only for the authorized cloud tenant.
const perpetualExpiry = '9999-12-31T00:00:00.000Z';
const previousGrant = 'eff6a46ea6ea4958ad411bbec3fa4a8b5ee7a848631dbc2b10191e0752fe6947';

export function hasPerpetualLicense(payload) {
  return Number(payload?.clubId) === 22 && payload.status === 'ACTIVE' &&
    Date.parse(payload.expiresAt) === Date.parse(perpetualExpiry);
}

// Only call AFTER signature and current hardware verification. The club can
// install offline with the exact pre-upgrade grant. Do not rewrite the signed
// proof, or apply the migration to new terms / another computer / another club.
export function localLicenseTerms(payload) {
  if (Number(payload.clubId) !== 22 || payload.status !== 'ACTIVE' ||
      !(Date.parse(payload.verifiedAt) < Date.parse('2026-12-18T00:00:00Z')) ||
      !Number.isFinite(Date.parse(payload.expiresAt)) || hasPerpetualLicense(payload)) return payload;
  const identity = [22, payload.hardwareFingerprint, new Date(payload.expiresAt).toISOString()];
  const digest = createHash('sha256').update(JSON.stringify(identity)).digest('hex');
  return digest === previousGrant ? {...payload, expiresAt:perpetualExpiry} : payload;
}

export function lockApplies(payload, lock) {
  // Ignore only the old automatic offline timeout. Suspensions, revocations,
  // clock errors and malformed locks always require a fresh approval.
  return !(hasPerpetualLicense(payload) && lock?.reason === 'OFFLINE_LEASE_EXPIRED');
}
