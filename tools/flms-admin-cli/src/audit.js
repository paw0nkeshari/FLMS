import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { getFirestoreClient, FieldValue } from './firebase.js';

function resolveLocalJournalFile() {
  const customDir = process.env.FLMS_AUDIT_DIR;
  const dir = customDir ? path.resolve(customDir) : path.resolve(process.cwd(), 'audit-logs');
  return {
    dir,
    file: path.join(dir, 'flms-admin-audit.jsonl')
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

export async function recordAuditLog({
  operationId,
  operatorEmail,
  adminUid,
  employeeUid,
  loginId,
  action,
  result,
  details = {}
}) {
  const { dir: journalDir, file: journalFile } = resolveLocalJournalFile();
  const baseEntry = {
    operationId: operationId || `OP-${Date.now()}`,
    operatorEmail: operatorEmail || 'unknown',
    adminUid: adminUid || 'unknown',
    employeeUid: employeeUid || null,
    loginId: loginId || null,
    action,
    result,
    details,
    timestamp: new Date().toISOString()
  };

  let localRecorded = false;
  let localError = null;
  let entryHash = '';
  let prevHash = 'GENESIS';

  // 1. Write to local hash-chained tamper-evident JSONL journal
  try {
    if (!fs.existsSync(journalDir)) {
      fs.mkdirSync(journalDir, { recursive: true, mode: 0o700 });
    }
    prevHash = getLastEntryHash(journalFile);
    entryHash = crypto
      .createHash('sha256')
      .update(JSON.stringify({ ...baseEntry, prevHash }))
      .digest('hex');

    const chainedEntry = { ...baseEntry, prevHash, entryHash };
    fs.appendFileSync(journalFile, JSON.stringify(chainedEntry) + '\n', {
      encoding: 'utf8',
      mode: 0o600
    });
    localRecorded = true;
  } catch (err) {
    localError = err.message;
    console.error('WARNING: Failed to write to local audit journal:', err.message);
  }

  // 2. Write to Firestore /admin_audit_logs in named database
  let firestoreRecorded = false;
  let firestoreError = null;

  try {
    if (process.env.TEST_SIMULATE_AUDIT_FAILURE === 'true') {
      throw new Error('SIMULATED_AUDIT_FAILURE');
    }
    const db = getFirestoreClient();
    const reasonText = `${action} (${result}) for ${loginId || employeeUid || baseEntry.operationId} via Local Admin CLI`;

    await db.collection('admin_audit_logs').add({
      ...baseEntry,
      prevHash,
      entryHash,
      actorUid: baseEntry.adminUid,
      actorName: baseEntry.operatorEmail,
      targetType: 'EMPLOYEE',
      targetId: baseEntry.employeeUid || baseEntry.loginId || baseEntry.operationId,
      reason: reasonText.slice(0, 400),
      createdAt: FieldValue.serverTimestamp(),
      timestamp: FieldValue.serverTimestamp()
    });
    firestoreRecorded = true;
  } catch (err) {
    firestoreError = err.message;
    console.error('WARNING: Failed to record audit log to Firestore:', err.message);
  }

  return {
    localRecorded,
    firestoreRecorded,
    localError,
    firestoreError,
    entryHash,
    prevHash
  };
}
