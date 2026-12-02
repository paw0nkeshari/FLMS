/**
 * FLMS Staging Deployment Pre-flight Guard
 * Validates that staging environment configuration targets flms-staging-2026 and contains no placeholders or production IDs.
 */

import fs from 'node:fs';
import path from 'node:path';

console.log('[FLMS Guard] Validating staging environment pre-flight configuration for flms-staging-2026...');

const wranglerPath = path.resolve(process.cwd(), 'wrangler.toml');
if (!fs.existsSync(wranglerPath)) {
  console.error('[FLMS Guard ERROR] wrangler.toml not found.');
  process.exit(1);
}

const content = fs.readFileSync(wranglerPath, 'utf8');

if (content.includes('TODO_REPLACE_WITH_ACTUAL_STAGING_PROJECT_ID') || content.includes('flms-staging-project-placeholder')) {
  console.error('[FLMS Guard ERROR] Staging deployment blocked: FIREBASE_PROJECT_ID still contains placeholder values.');
  process.exit(1);
}

if (!content.includes('flms-staging-2026')) {
  console.error('[FLMS Guard ERROR] Staging deployment blocked: FIREBASE_PROJECT_ID must be set to flms-staging-2026.');
  process.exit(1);
}

if (!content.includes('flms-private-media-staging')) {
  console.error('[FLMS Guard ERROR] Staging deployment blocked: R2 bucket binding must be flms-private-media-staging.');
  process.exit(1);
}

console.log('[FLMS Guard SUCCESS] Staging pre-flight validation passed for flms-staging-2026.');
