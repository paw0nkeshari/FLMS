/*
 * File: flms-audit.js
 * Application: FLMS Shared Web Core (Staff Web App & Admin Control Panel)
 * Module: Cross-App 'AuditLog' Firestore Collection Helper
 * Purpose: Records immutable critical business & security actions into the shared 'AuditLog'
 *          Firestore collection with userId, server timestamp, and actionDescription across
 *          Staff Web App and Admin Control Panel.
 */

import {
  collection,
  doc,
  setDoc,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/11.0.2/firebase-firestore.js";
import { buildAuditLogPayload } from "./flms-config.js";

/**
 * Appends an immutable entry to the 'AuditLog' Firestore collection.
 * Required schema fields: userId, timestamp, actionDescription.
 */
export async function recordAuditLog(db, {
  userId,
  actionDescription,
  actorName = "",
  portal = "WEB",
  category = "SYSTEM",
  action = "",
  targetType = "",
  targetId = ""
}) {
  if (!db || !userId) return null;
  const payload = buildAuditLogPayload({
    userId,
    actionDescription,
    actorName,
    portal,
    category,
    action,
    targetType,
    targetId
  });
  const ref = doc(collection(db, "AuditLog"));
  await setDoc(ref, {
    ...payload,
    timestamp: serverTimestamp()
  });
  return ref.id;
}
