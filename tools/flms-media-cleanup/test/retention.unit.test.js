import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeRetentionPolicy,
  isObjectKeyStrictlyOwnedByLead,
  isKycDocType,
  evaluateLeadRetentionEligibility,
  evaluateDocumentDeletionEligibility,
  DAY_MS
} from '../src/retention-policy.js';
import { buildSigV4SignedRequest } from '../src/storage-s3.js';
import {
  computeLeadMediaTransitionUpdates
} from '../../../shared/flms-media-retention.js';

test('unit: rejection and reopening transition helpers manage 30-day retention and cancellation', () => {
  const nowMs = Date.UTC(2026, 10, 1, 10, 0, 0);
  const rej = computeLeadMediaTransitionUpdates({
    previousLead: { status: 'PENDING' },
    nextStatus: 'REJECTED',
    reason: 'Incomplete income docs',
    actorUid: 'admin_1',
    actorName: 'Priya Nair',
    retentionSettings: { retentionDays: 30 },
    nowMs
  });

  assert.equal(rej.transition, 'REJECTED');
  assert.equal(rej.fields.mediaRetentionStatus, 'PENDING_DELETION');
  assert.equal(rej.fields.rejectedByUid, 'admin_1');
  assert.equal(rej.fields.rejectionReason, 'Incomplete income docs');
  assert.ok(rej.fields.operationId.startsWith('RET-'));
  assert.equal(rej.fields.rejectedAt.getTime(), nowMs);
  assert.equal(rej.fields.mediaDeleteAfter.getTime(), nowMs + 30 * DAY_MS);

  const reopen = computeLeadMediaTransitionUpdates({
    previousLead: {
      status: 'REJECTED',
      operationId: rej.fields.operationId,
      mediaRetentionStatus: 'PENDING_DELETION'
    },
    nextStatus: 'PENDING',
    reason: 'Customer appealed with revised ITR',
    actorUid: 'admin_1',
    actorName: 'Priya Nair',
    nowMs: nowMs + 5 * DAY_MS
  });

  assert.equal(reopen.transition, 'REOPENED_FROM_REJECTED');
  assert.equal(reopen.fields.mediaRetentionStatus, 'CANCELLED');
  assert.equal(reopen.fields.operationId, null);
  assert.equal(reopen.fields.cancelledOperationId, rej.fields.operationId);
  assert.equal(reopen.fields.mediaDeleteAfter, null);
});

test('unit: strict object key ownership rejects employee photos, traversal, and other-lead keys', () => {
  assert.equal(isObjectKeyStrictlyOwnedByLead('leads/lead_123/documents/LIVE_PROFILE_PHOTO.jpg', 'lead_123'), true);
  assert.equal(isObjectKeyStrictlyOwnedByLead('/leads/lead_123/documents/biz.jpg', 'lead_123'), true);
  assert.equal(isObjectKeyStrictlyOwnedByLead('users/emp_1/profile.jpg', 'lead_123'), false);
  assert.equal(isObjectKeyStrictlyOwnedByLead('leads/lead_999/documents/LIVE_PROFILE_PHOTO.jpg', 'lead_123'), false);
  assert.equal(isObjectKeyStrictlyOwnedByLead('leads/lead_123/../users/emp_1/profile.jpg', 'lead_123'), false);
});

test('unit: default policy forces KYC exclusion unless Compliance Officer approval is explicitly set', () => {
  const locked = normalizeRetentionPolicy({
    enabled: true,
    excludeKyc: false,
    kycRetentionApproved: false
  });
  assert.equal(locked.excludeKyc, true);
  assert.equal(isKycDocType('PAN_CARD'), true);
  assert.equal(isKycDocType('LIVE_PROFILE_PHOTO'), false);

  const policyDefault = normalizeRetentionPolicy({ enabled: true });
  const panCheck = evaluateDocumentDeletionEligibility(
    { docType: 'PAN_CARD', storagePath: 'leads/lead_1/documents/PAN_CARD.jpg' },
    'lead_1',
    policyDefault
  );
  assert.equal(panCheck.eligible, false);
  assert.equal(panCheck.reason, 'KYC_EXCLUDED_BY_POLICY');

  const livePhotoCheck = evaluateDocumentDeletionEligibility(
    { docType: 'LIVE_PROFILE_PHOTO', storagePath: 'leads/lead_1/documents/LIVE_PROFILE_PHOTO.jpg' },
    'lead_1',
    policyDefault
  );
  assert.equal(livePhotoCheck.eligible, true);
});

test('unit: lead eligibility blocks non-rejected, unelapsed, legal hold, and active appeal leads', () => {
  const nowMs = Date.UTC(2026, 11, 1, 0, 0, 0);
  const policy = normalizeRetentionPolicy({ enabled: true });

  assert.equal(
    evaluateLeadRetentionEligibility({ status: 'APPROVED', mediaRetentionStatus: 'PENDING_DELETION', operationId: 'OP1', mediaDeleteAfter: new Date(nowMs - 1000) }, policy, nowMs).eligible,
    false
  );
  assert.equal(
    evaluateLeadRetentionEligibility({ status: 'REJECTED', mediaRetentionStatus: 'PENDING_DELETION', operationId: 'OP1', mediaDeleteAfter: new Date(nowMs + DAY_MS) }, policy, nowMs).eligible,
    false
  );
  assert.equal(
    evaluateLeadRetentionEligibility({ status: 'REJECTED', mediaRetentionStatus: 'PENDING_DELETION', operationId: 'OP1', legalHold: true, mediaDeleteAfter: new Date(nowMs - 1000) }, policy, nowMs).reason,
    'LEGAL_HOLD_ACTIVE'
  );
  assert.equal(
    evaluateLeadRetentionEligibility({ status: 'REJECTED', mediaRetentionStatus: 'PENDING_DELETION', operationId: 'OP1', appealActive: true, mediaDeleteAfter: new Date(nowMs - 1000) }, policy, nowMs).reason,
    'APPEAL_ACTIVE'
  );
});

test('unit: SigV4 request builder signs S3-compatible requests without mutating keys', () => {
  const signed = buildSigV4SignedRequest({
    method: 'DELETE',
    endpoint: 'https://account.r2.cloudflarestorage.com',
    region: 'auto',
    bucket: 'flms-media',
    objectKey: 'leads/lead_abc/documents/LIVE_PROFILE_PHOTO.jpg',
    accessKeyId: 'AKIAEXAMPLE',
    secretAccessKey: 'SECRETEXAMPLE',
    date: new Date('2026-12-01T00:00:00.000Z')
  });
  assert.ok(signed.url.startsWith('https://account.r2.cloudflarestorage.com/flms-media/leads/lead_abc/documents/'));
  assert.ok(signed.headers.Authorization.startsWith('AWS4-HMAC-SHA256 Credential=AKIAEXAMPLE/20261201/auto/s3/aws4_request'));
});
