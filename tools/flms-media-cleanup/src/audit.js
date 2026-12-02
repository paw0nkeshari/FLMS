import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { getFirestoreClient, FieldValue } from './firebase.js';

function resolveLocalJournalFile() {
  const customDir = process.env.FLMS_CLEANUP_AUDIT_DIR || process.env.FLMS_AUDIT_DIR;
  const dir = customDir ? path.resolve(customDir) : path.resolve(process.cwd(), 'audit-logs');
  return {
    dir,
    file: path.join(dir, 'flms-media-cleanup-audit.jsonl')
  };
}

function getLastEntryHash(journalFile) {
  if (!fs.existsSync(journalFile)) return 'GENESIS';
  try {
    const content = fs.readFileSync(journalFile, 'utf8');
    const lines = content.split(/\r?\n/).filter((l) => l.trim().length > 0);
    if (lines.length === 0) return 'GENESIS';
    const last = JSON.parse(lines[lines.length - 1]);
    return last.entryHash || 'GENESIS';
  } catch {
    return 'GENESIS';
  }
}

export async function recordCleanupAudit({
  operationId,
  runId,
  operatorEmail,
  adminUid,
  leadId = null,
  leadNumber = null,
  action,
  result,
  details = {}
}) {
  const { dir: journalDir, file: journalFile } = resolveLocalJournalFile();
  const baseEntry = {
    operationId: operationId || runId || `CLEAN-${Date.now()}`,
    runId: runId || null,
    operatorEmail: operatorEmail || 'unknown',
    adminUid: adminUid || 'unknown',
    leadId,
    leadNumber,
    action,
    result,
    details,
    timestamp: new Date().toISOString()
  };

  let prevHash = 'GENESIS';
  let entryHash = '';
  let localRecorded = false;

  try {
    if (!fs.existsSync(journalDir)) {
      fs.mkdirSync(journalDir, { recursive: true, mode: 0o700 });
    }
    prevHash = getLastEntryHash(journalFile);
    entryHash = crypto
      .createHash('sha256')
      .update(JSON.stringify({ ...baseEntry, prevHash }))
      .digest('hex');

    fs.appendFileSync(journalFile, JSON.stringify({ ...baseEntry, prevHash, entryHash }) + '\n', {
      encoding: 'utf8',
      mode: 0o600
    });
    localRecorded = true;
  } catch (err) {
    console.error('WARNING: Failed writing local cleanup audit journal:', err.message);
  }

  let firestoreRecorded = false;
  try {
    const db = getFirestoreClient();
    const reasonText = `${action} (${result}) ${leadNumber || leadId || runId || ''} via Media Cleanup CLI`.trim();
    await db.collection('admin_audit_logs').add({
      ...baseEntry,
      prevHash,
      entryHash,
      actorUid: baseEntry.adminUid,
      actorName: baseEntry.operatorEmail,
      targetType: leadId ? 'LEAD_MEDIA' : 'MEDIA_CLEANUP_RUN',
      targetId: leadId || runId || baseEntry.operationId,
      reason: reasonText.slice(0, 400),
      createdAt: FieldValue.serverTimestamp(),
      timestamp: FieldValue.serverTimestamp()
    });
    await db.collection('AuditLog').add({
      userId: baseEntry.adminUid,
      actorName: baseEntry.operatorEmail,
      actionDescription: reasonText.slice(0, 500),
      portal: 'MEDIA_CLEANUP_CLI',
      category: 'MEDIA_RETENTION',
      action,
      targetType: leadId ? 'LEAD' : 'MEDIA_CLEANUP_RUN',
      targetId: leadId || runId || baseEntry.operationId,
      timestamp: FieldValue.serverTimestamp()
    });
    firestoreRecorded = true;
  } catch (err) {
    console.error('WARNING: Failed writing Firestore cleanup audit log:', err.message);
  }

  return { localRecorded, firestoreRecorded, prevHash, entryHash };
}

export async function recordCleanupRunSummary(summary) {
  const db = getFirestoreClient();
  await db.collection('media_cleanup_runs').doc(summary.runId).set({
    ...summary,
    recordedAt: FieldValue.serverTimestamp()
  });
}
