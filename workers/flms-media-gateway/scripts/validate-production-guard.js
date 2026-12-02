/**
 * FLMS Production Release Guard
 * Enforces strict protected release process requiring explicit Owner authorization flag.
 */

console.log('[FLMS Guard] Validating production deployment authorization...');

const approved = process.env.FLMS_APPROVED_PRODUCTION_RELEASE === 'true';
const ownerKey = process.env.FLMS_OWNER_RELEASE_KEY;

if (!approved || !ownerKey) {
  console.error('[FLMS Guard ERROR] Production deployment BLOCKED.');
  console.error('Production releases require explicit Owner authorization flag (FLMS_APPROVED_PRODUCTION_RELEASE=true) and FLMS_OWNER_RELEASE_KEY.');
  console.error('This is a protected production environment.');
  process.exit(1);
}

console.log('[FLMS Guard SUCCESS] Production release authorization verified.');
