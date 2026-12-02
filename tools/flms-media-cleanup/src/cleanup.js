import crypto from 'crypto';
import { getFirestoreClient, FieldValue } from './firebase.js';
import { authenticateOperator } from './operator-auth.js';
import {
  normalizeRetentionPolicy,
  evaluateLeadRetentionEligibility,
  evaluateDocumentDeletionEligibility,
  resolveTimestampMs
} from './retention-policy.js';
import {
  loadStorageConfigFromEnvOrFile,
  createS3CompatibleStorageClient
} from './storage-s3.js';
import { recordCleanupAudit, recordCleanupRunSummary } from './audit.js';

function createRunId(nowMs = Date.now()) {
  const rand = crypto.randomBytes(4).toString('hex').toUpperCase();
  return `MCR-${nowMs}-${rand}`;
}

export async function loadRetentionPolicy(db) {
  const snap = await db.collection('system_settings').doc('media_retention').get();
  return normalizeRetentionPolicy(snap.exists ? snap.data() : null);
}

export async function executeMediaCleanup({
  dryRun = true,
  nowMs = Date.now(),
  storageClient = null,
  allowWhenDisabledInTests = false
} = {}) {
  // Step 0: Authenticate authorized human Owner/Admin operator
  const operator = await authenticateOperator();
  const db = getFirestoreClient();
  const runId = createRunId(nowMs);
  const startedAt = new Date(nowMs);

  const policy = await loadRetentionPolicy(db);
  if (!dryRun && !policy.enabled && !allowWhenDisabledInTests) {
    throw new Error(
      'Refusing --execute: Automatic media cleanup is DISABLED in system_settings/media_retention. Enable it in Admin Control Panel first or run with --dry-run.'
    );
  }

  let resolvedStorage = storageClient;
  if (!dryRun && !resolvedStorage) {
    const cfg = loadStorageConfigFromEnvOrFile();
    resolvedStorage = createS3CompatibleStorageClient(cfg);
  }

  // Step 1: Query leads marked REJECTED + PENDING_DELETION
  const candidateSnap = await db
    .collection('leads')
    .where('status', '==', 'REJECTED')
    .where('mediaRetentionStatus', '==', 'PENDING_DELETION')
    .get();

  const summary = {
    runId,
    dryRun: Boolean(dryRun),
    operatorEmail: operator.operatorEmail,
    adminUid: operator.adminUid,
    startedAt,
    completedAt: null,
    policySnapshot: {
      enabled: policy.enabled,
      retentionDays: policy.retentionDays,
      eligibleCategories: policy.eligibleCategories,
      excludeKyc: policy.excludeKyc,
      kycRetentionApproved: policy.kycRetentionApproved,
      legalHoldOverrideAllowed: policy.legalHoldOverrideAllowed
    },
    scannedLeads: candidateSnap.size,
    eligibleLeads: 0,
    plannedDeletions: [],
    deletedObjects: 0,
    skippedCount: 0,
    skippedReasons: [],
    failedCount: 0,
    errors: [],
    status: 'COMPLETED'
  };

  for (const candidateDoc of candidateSnap.docs) {
    const candidateData = candidateDoc.data() || {};
    const preCheck = evaluateLeadRetentionEligibility(candidateData, policy, nowMs);
    if (!preCheck.eligible) {
      summary.skippedCount += 1;
      summary.skippedReasons.push({ leadId: candidateDoc.id, reason: preCheck.reason });
      continue;
    }

    // Step 2: Re-read latest lead document immediately before any deletion
    const freshSnap = await db.collection('leads').doc(candidateDoc.id).get();
    if (!freshSnap.exists) {
      summary.skippedCount += 1;
      summary.skippedReasons.push({ leadId: candidateDoc.id, reason: 'LEAD_NO_LONGER_EXISTS' });
      continue;
    }
    const freshLead = freshSnap.data() || {};

    // Step 3 & 4: Re-verify REJECTED, operationId match, retention elapsed, no appeal, no legal hold
    const freshCheck = evaluateLeadRetentionEligibility(
      freshLead,
      policy,
      nowMs,
      candidateData.operationId
    );
    if (!freshCheck.eligible) {
      summary.skippedCount += 1;
      summary.skippedReasons.push({ leadId: candidateDoc.id, reason: `ABORTED_ON_REREAD:${freshCheck.reason}` });
      continue;
    }

    summary.eligibleLeads += 1;
    const docsSnap = await db.collection('leads').doc(candidateDoc.id).collection('documents').get();

    let leadDeletedCount = 0;
    let leadFailureCount = 0;
    let leadSkippedDocCount = 0;

    for (const attachDoc of docsSnap.docs) {
      const attachData = attachDoc.data() || {};

      // Step 5: Confirm attachment eligibility + strict lead/{leadId}/ ownership
      const docCheck = evaluateDocumentDeletionEligibility(attachData, candidateDoc.id, policy);
      if (!docCheck.eligible) {
        leadSkippedDocCount += 1;
        summary.skippedReasons.push({
          leadId: candidateDoc.id,
          docId: attachDoc.id,
          reason: docCheck.reason
        });
        continue;
      }

      if (dryRun) {
        summary.plannedDeletions.push({
          leadId: candidateDoc.id,
          leadNumber: freshLead.leadNumber || candidateDoc.id,
          docId: attachDoc.id,
          docType: docCheck.docType,
          objectKey: docCheck.objectKey,
          operationId: freshLead.operationId
        });
        continue;
      }

      try {
        // Step 6: Delete only the eligible object from external storage
        await resolvedStorage.deleteObject(docCheck.objectKey);

        // Step 7: Verify deletion
        const stillExists = await resolvedStorage.objectExists(docCheck.objectKey);
        if (stillExists) {
          throw new Error(`POST_DELETE_VERIFICATION_FAILED:${docCheck.objectKey}`);
        }

        // Step 8: Update attachment metadata (preserving lead document)
        await db
          .collection('leads')
          .doc(candidateDoc.id)
          .collection('documents')
          .doc(attachDoc.id)
          .update({
            mediaStatus: 'DELETED',
            deletedAt: FieldValue.serverTimestamp(),
            deletedBy: operator.operatorEmail,
            deletionOperationId: freshLead.operationId,
            deletionError: null,
            updatedAt: FieldValue.serverTimestamp()
          });

        leadDeletedCount += 1;
        summary.deletedObjects += 1;
      } catch (err) {
        // On failure: do NOT mark metadata DELETED; record error and allow safe retry
        leadFailureCount += 1;
        summary.failedCount += 1;
        const errMsg = String(err.message || 'Unknown deletion failure').slice(0, 400);
        summary.errors.push({
          leadId: candidateDoc.id,
          docId: attachDoc.id,
          objectKey: docCheck.objectKey,
          operationId: freshLead.operationId,
          error: errMsg
        });
        await db
          .collection('leads')
          .doc(candidateDoc.id)
          .collection('documents')
          .doc(attachDoc.id)
          .update({
            deletionError: errMsg,
            lastDeletionAttemptAt: FieldValue.serverTimestamp(),
            updatedAt: FieldValue.serverTimestamp()
          })
          .catch(() => {});
      }
    }

    if (!dryRun && (leadDeletedCount > 0 || leadFailureCount > 0)) {
      // Step 9: Record deletion timestamp + operationId (keep PENDING_DELETION if any failure remains for retry)
      if (leadFailureCount === 0) {
        await db.collection('leads').doc(candidateDoc.id).update({
          mediaRetentionStatus: 'MEDIA_CLEANED',
          lastMediaCleanupAt: FieldValue.serverTimestamp(),
          lastMediaCleanupRunId: runId,
          lastMediaCleanupOperationId: freshLead.operationId,
          updatedAt: FieldValue.serverTimestamp()
        });
      }

      // Step 10: Write immutable lead history & audit trail (never deleting the lead document)
      await db
        .collection('leads')
        .doc(candidateDoc.id)
        .collection('history')
        .add({
          ownerId: freshLead.ownerId || operator.adminUid,
          type: 'MEDIA_CLEANUP_DELETED',
          status: 'REJECTED',
          remark:
            leadFailureCount === 0
              ? `Deleted ${leadDeletedCount} eligible rejected-lead photo(s) (${leadSkippedDocCount} protected/skipped) [Op: ${freshLead.operationId}, Run: ${runId}].`.slice(0, 400)
              : `Partial media cleanup: ${leadDeletedCount} deleted, ${leadFailureCount} failed (retryable) [Op: ${freshLead.operationId}, Run: ${runId}].`.slice(0, 400),
          actorName: operator.operatorEmail,
          actorId: operator.adminUid,
          createdAt: FieldValue.serverTimestamp()
        });

      await recordCleanupAudit({
        operationId: freshLead.operationId,
        runId,
        operatorEmail: operator.operatorEmail,
        adminUid: operator.adminUid,
        leadId: candidateDoc.id,
        leadNumber: freshLead.leadNumber || null,
        action: leadFailureCount === 0 ? 'REJECTED_LEAD_MEDIA_CLEANED' : 'REJECTED_LEAD_MEDIA_PARTIAL_FAILURE',
        result: leadFailureCount === 0 ? 'SUCCESS' : 'PARTIAL_FAILURE',
        details: {
          deletedCount: leadDeletedCount,
          failedCount: leadFailureCount,
          skippedDocCount: leadSkippedDocCount
        }
      });
    }
  }

  summary.completedAt = new Date();
  summary.status =
    summary.failedCount > 0
      ? summary.deletedObjects > 0
        ? 'PARTIAL_FAILURE'
        : 'FAILED'
      : 'COMPLETED';

  await recordCleanupRunSummary(summary);
  await recordCleanupAudit({
    operationId: runId,
    runId,
    operatorEmail: operator.operatorEmail,
    adminUid: operator.adminUid,
    action: dryRun ? 'MEDIA_CLEANUP_DRY_RUN' : 'MEDIA_CLEANUP_EXECUTED',
    result: summary.status,
    details: {
      scannedLeads: summary.scannedLeads,
      eligibleLeads: summary.eligibleLeads,
      plannedDeletions: summary.plannedDeletions.length,
      deletedObjects: summary.deletedObjects,
      failedCount: summary.failedCount
    }
  });

  return summary;
}

export async function getRetentionStatusReport({ nowMs = Date.now() } = {}) {
  const operator = await authenticateOperator();
  const db = getFirestoreClient();
  const policy = await loadRetentionPolicy(db);
  const snap = await db
    .collection('leads')
    .where('status', '==', 'REJECTED')
    .where('mediaRetentionStatus', '==', 'PENDING_DELETION')
    .get();

  const items = snap.docs.map((d) => {
    const data = d.data() || {};
    const evalRes = evaluateLeadRetentionEligibility(data, policy, nowMs);
    const deleteAfterMs = resolveTimestampMs(data.mediaDeleteAfter);
    return {
      leadId: d.id,
      leadNumber: data.leadNumber || d.id,
      customerName: data.customerName || '',
      operationId: data.operationId || null,
      legalHold: Boolean(data.legalHold),
      appealActive: Boolean(data.appealActive),
      mediaDeleteAfter: deleteAfterMs ? new Date(deleteAfterMs).toISOString() : null,
      eligibleNow: evalRes.eligible,
      eligibilityReason: evalRes.reason
    };
  });

  return {
    operatorEmail: operator.operatorEmail,
    policy,
    pendingCount: items.length,
    dueNowCount: items.filter((i) => i.eligibleNow).length,
    items
  };
}

export async function getCleanupRunReport({ limitCount = 20 } = {}) {
  const operator = await authenticateOperator();
  const db = getFirestoreClient();
  const snap = await db
    .collection('media_cleanup_runs')
    .orderBy('startedAt', 'desc')
    .limit(limitCount)
    .get();

  return {
    operatorEmail: operator.operatorEmail,
    runs: snap.docs.map((d) => {
      const data = d.data() || {};
      const startedMs = resolveTimestampMs(data.startedAt);
      const completedMs = resolveTimestampMs(data.completedAt);
      return {
        runId: data.runId || d.id,
        dryRun: Boolean(data.dryRun),
        status: data.status || 'UNKNOWN',
        operatorEmail: data.operatorEmail || '',
        startedAt: startedMs ? new Date(startedMs).toISOString() : null,
        completedAt: completedMs ? new Date(completedMs).toISOString() : null,
        eligibleLeads: Number(data.eligibleLeads || 0),
        deletedObjects: Number(data.deletedObjects || 0),
        failedCount: Number(data.failedCount || 0),
        errors: Array.isArray(data.errors) ? data.errors : []
      };
    })
  };
}
