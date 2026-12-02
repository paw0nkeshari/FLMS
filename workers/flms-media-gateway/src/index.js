/**
 * FLMS Cloudflare Worker Secure Media Gateway
 * Routes:
 *   GET  /v1/health
 *   POST /v1/media/upload
 *   GET  /v1/media/view
 *   GET  /v1/media/usage
 */

import { resolveCorsHeaders, jsonResponse, errorResponse } from './cors.js';
import { extractBearerToken, verifyFirebaseIdToken } from './firebase-auth.js';
import {
  DEFAULT_PROJECT_ID,
  DEFAULT_DATABASE_ID,
  createFirestoreRestReader
} from './firestore-client.js';
import {
  resolveEmployeeContext,
  authorizeLeadMediaUpload,
  authorizeLeadMediaView,
  hasFlmsPermission
} from './permissions.js';
import {
  validateLeadId,
  validateMediaCategory,
  validateContentTypeForCategory,
  matchesMagicBytes,
  generateUnpredictableObjectKey,
  validateObjectKeyForLead,
  sha256Hex
} from './validation.js';
import {
  normalizeQuotaConfig,
  createUsageTracker,
  buildQuotaSummary
} from './quota.js';
import { QuotaCoordinator } from './quota-coordinator.js';

export { QuotaCoordinator };

export function validateEnvironmentSafety(env) {
  const envName = String(env.ENVIRONMENT || 'development').trim().toLowerCase();
  const projectId = String(env.FIREBASE_PROJECT_ID || '').trim();
  const databaseId = String(env.FIRESTORE_DATABASE_ID || '').trim();

  if (envName === 'staging') {
    if (!projectId || projectId.includes('placeholder') || projectId.includes('TODO') || projectId.includes('YOUR_')) {
      throw new Error('STAGING_CONFIG_BLOCKED: Valid staging Firebase Project ID must be configured by the Owner. Placeholders are prohibited.');
    }
    if (!databaseId || databaseId.includes('placeholder') || databaseId.includes('TODO') || databaseId.includes('YOUR_')) {
      throw new Error('STAGING_CONFIG_BLOCKED: Valid staging Firestore Database ID must be configured by the Owner. Placeholders are prohibited.');
    }
    if (projectId.includes('0724026716') || databaseId.includes('ai-studio-android-flms')) {
      throw new Error('STAGING_CONFIG_MISMATCH: Staging environment cannot reference production project or database.');
    }
    if (!env.FLMS_MEDIA_BUCKET) {
      throw new Error('STAGING_CONFIG_MISMATCH: R2 bucket binding FLMS_MEDIA_BUCKET is required.');
    }
    if (!env.QUOTA_COORDINATOR) {
      throw new Error('STAGING_CONFIG_MISMATCH: Durable Object binding QUOTA_COORDINATOR is required.');
    }
  }

  if (envName === 'production') {
    if (!projectId || !databaseId || !env.FLMS_MEDIA_BUCKET || !env.QUOTA_COORDINATOR) {
      throw new Error('PRODUCTION_CONFIG_MISMATCH: Missing required production bindings.');
    }
  }
}

function sanitizeFileName(rawName, fallbackExt = 'bin') {
  const clean = String(rawName || '')
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .replace(/^\.+/, '')
    .slice(0, 120);
  return clean || `media_${Date.now()}.${fallbackExt}`;
}

async function parseUploadPayload(request) {
  const reqType = String(request.headers.get('Content-Type') || '').toLowerCase();
  if (reqType.includes('multipart/form-data')) {
    const form = await request.formData();
    const file = form.get('file');
    if (!file || typeof file.arrayBuffer !== 'function') {
      const err = new Error('Missing file field in multipart upload.');
      err.code = 'MISSING_FILE';
      err.status = 400;
      throw err;
    }
    const leadId = form.get('leadId') || request.headers.get('X-FLMS-Lead-Id');
    const mediaCategory =
      form.get('mediaCategory') || form.get('docType') || request.headers.get('X-FLMS-Category');
    const contentType = file.type || request.headers.get('X-FLMS-Content-Type');
    const fileName = file.name || request.headers.get('X-FLMS-File-Name');
    const buffer = new Uint8Array(await file.arrayBuffer());
    return { leadId, mediaCategory, contentType, fileName, bytes: buffer };
  }

  const leadId = request.headers.get('X-FLMS-Lead-Id');
  const mediaCategory = request.headers.get('X-FLMS-Category');
  const contentType = request.headers.get('Content-Type');
  const fileName = request.headers.get('X-FLMS-File-Name');
  const buffer = new Uint8Array(await request.arrayBuffer());
  return { leadId, mediaCategory, contentType, fileName, bytes: buffer };
}

export function createGatewayHandler(deps = {}) {
  return async function handleRequest(request, env = {}, _ctx = {}) {
    try {
      validateEnvironmentSafety(env);
    } catch (err) {
      return errorResponse('ENVIRONMENT_SAFETY_FAILURE', err.message, 500, request, env);
    }

    const url = new URL(request.url);
    const projectId = String(env.FIREBASE_PROJECT_ID || DEFAULT_PROJECT_ID).trim();
    const databaseId = String(env.FIRESTORE_DATABASE_ID || DEFAULT_DATABASE_ID).trim();
    const fetchFn = deps.fetchFn || fetch;
    const nowMs = typeof deps.nowMs === 'function' ? deps.nowMs() : Date.now();
    const nowSec = Math.floor(nowMs / 1000);

    if (request.method === 'OPTIONS') {
      return new Response(null, {
        status: 204,
        headers: resolveCorsHeaders(request, env)
      });
    }

    if (request.method === 'GET' && url.pathname === '/v1/health') {
      return jsonResponse(
        {
          ok: true,
          service: 'flms-media-gateway',
          environment: env.ENVIRONMENT || 'development',
          projectId,
          databaseId,
          storageMode: 'R2_PRIVATE_BINDING',
          bucketBound: Boolean(env.FLMS_MEDIA_BUCKET),
          coordinatorBound: Boolean(env.QUOTA_COORDINATOR)
        },
        200,
        request,
        env
      );
    }

    if (!env.FLMS_MEDIA_BUCKET) {
      return errorResponse(
        'STORAGE_NOT_CONFIGURED',
        'Private R2 bucket binding is not configured on this gateway.',
        503,
        request,
        env
      );
    }

    const token = extractBearerToken(request);
    if (!token) {
      return errorResponse(
        'UNAUTHENTICATED',
        'Valid Authorization: Bearer Firebase ID token is required.',
        401,
        request,
        env
      );
    }

    try {
      const verifyFn = deps.verifyIdToken || verifyFirebaseIdToken;
      const verifiedToken = await verifyFn(token, { projectId, env, fetchFn, nowSec });

      const firestoreReader = deps.createFirestoreReader
        ? deps.createFirestoreReader({ projectId, databaseId, idToken: token, verifiedToken })
        : createFirestoreRestReader({ projectId, databaseId, idToken: token, fetchFn });

      const employeeCtx = await resolveEmployeeContext(verifiedToken.uid, firestoreReader);
      const storageSettingsDoc = await firestoreReader.getDoc('system_settings/media_storage');
      const quotaConfig = normalizeQuotaConfig(storageSettingsDoc, env);

      if (storageSettingsDoc && storageSettingsDoc.enabled === false) {
        return errorResponse(
          'MEDIA_STORAGE_DISABLED',
          'Cloud R2 media integration is currently disabled pending Owner approval.',
          503,
          request,
          env
        );
      }

      const usageTracker = deps.usageTracker || createUsageTracker(env);

      // Route 1: Authenticated Private Upload with Durable Object Quota Reservation
      if (request.method === 'POST' && url.pathname === '/v1/media/upload') {
        const parsed = await parseUploadPayload(request);
        const leadId = validateLeadId(parsed.leadId);
        const mediaCategory = validateMediaCategory(parsed.mediaCategory);
        const contentType = validateContentTypeForCategory(parsed.contentType, mediaCategory);

        await authorizeLeadMediaUpload(employeeCtx, leadId, mediaCategory, firestoreReader);

        if (!matchesMagicBytes(parsed.bytes, contentType)) {
          return errorResponse(
            'INVALID_FILE_SIGNATURE',
            'File binary header does not match declared Content-Type.',
            415,
            request,
            env
          );
        }

        const objectKey = generateUnpredictableObjectKey(
          leadId,
          mediaCategory,
          contentType,
          nowMs
        );
        const reservationId = `resv_${nowMs}_${Math.random().toString(36).slice(2, 10)}`;

        const { quotaStatus } = await usageTracker.checkAndReserveUpload(
          reservationId,
          leadId,
          objectKey,
          parsed.bytes.byteLength,
          quotaConfig,
          nowMs
        );

        const checksumSha256 = await sha256Hex(parsed.bytes);
        const safeName = sanitizeFileName(parsed.fileName, contentType.split('/')[1]);

        try {
          await env.FLMS_MEDIA_BUCKET.put(objectKey, parsed.bytes, {
            httpMetadata: {
              contentType
            },
            customMetadata: {
              leadId,
              mediaCategory,
              uploadedBy: employeeCtx.uid,
              uploadedAtIso: new Date(nowMs).toISOString(),
              checksumSha256
            }
          });

          await usageTracker.commitUpload(reservationId, parsed.bytes.byteLength, nowMs);
        } catch (r2Err) {
          // Release reservation on R2 upload failure
          await usageTracker.releaseUpload(reservationId).catch(() => {});
          throw r2Err;
        }

        const warningHeader =
          quotaStatus.warningLevel !== 'OK'
            ? { 'X-FLMS-Quota-Warning': quotaStatus.warningLevel }
            : {};

        return jsonResponse(
          {
            ok: true,
            leadId,
            objectKey,
            storagePath: objectKey,
            mediaCategory,
            docType: mediaCategory,
            fileName: safeName,
            fileSize: parsed.bytes.byteLength,
            sizeBytes: parsed.bytes.byteLength,
            contentType,
            mimeType: contentType,
            checksumSha256,
            uploadedBy: employeeCtx.uid,
            uploadedAt: new Date(nowMs).toISOString(),
            mediaStatus: 'ACTIVE',
            quotaStatus
          },
          201,
          request,
          env,
          warningHeader
        );
      }

      // Route 2: Authenticated Private Download / View
      if (request.method === 'GET' && url.pathname === '/v1/media/view') {
        const leadId = validateLeadId(url.searchParams.get('leadId'));
        const docId = String(url.searchParams.get('docId') || '').trim();
        let requestedKey = String(url.searchParams.get('objectKey') || '').trim();

        let docMeta = null;
        if (docId) {
          if (!/^[a-zA-Z0-9_-]{2,128}$/.test(docId)) {
            return errorResponse('INVALID_DOC_ID', 'Invalid docId format.', 400, request, env);
          }
          docMeta = await firestoreReader.getDoc(`leads/${leadId}/documents/${docId}`);
          if (!docMeta) {
            return errorResponse('DOCUMENT_NOT_FOUND', 'Lead document metadata not found.', 404, request, env);
          }
          if (String(docMeta.mediaStatus || 'ACTIVE').toUpperCase() === 'DELETED') {
            return errorResponse(
              'MEDIA_DELETED_BY_RETENTION',
              'This rejected-lead photo was removed under the 30-day retention policy.',
              410,
              request,
              env
            );
          }
          const canonicalKey = String(docMeta.objectKey || docMeta.storagePath || '').trim();
          if (requestedKey && canonicalKey && requestedKey !== canonicalKey) {
            return errorResponse(
              'OBJECT_KEY_MISMATCH',
              'Requested objectKey does not match document metadata.',
              403,
              request,
              env
            );
          }
          requestedKey = canonicalKey || requestedKey;
        }

        const safeKey = validateObjectKeyForLead(requestedKey, leadId);
        const mediaCategory = docMeta?.mediaCategory || docMeta?.docType || safeKey.split('/')[2] || '';
        await authorizeLeadMediaView(employeeCtx, leadId, mediaCategory, firestoreReader);

        const obj = await env.FLMS_MEDIA_BUCKET.get(safeKey);
        if (!obj) {
          return errorResponse('OBJECT_NOT_FOUND', 'Stored media object not found.', 404, request, env);
        }

        await usageTracker.recordClassBRead(nowMs);

        const contentType = obj.httpMetadata?.contentType || 'application/octet-stream';
        const body = obj.body !== undefined ? obj.body : obj.arrayBuffer ? await obj.arrayBuffer() : obj;
        const headers = {
          ...resolveCorsHeaders(request, env),
          'Content-Type': contentType,
          'Content-Disposition': `inline; filename="${safeKey.split('/').pop() || 'media'}"`,
          'X-FLMS-Object-Key': safeKey
        };

        return new Response(body, { status: 200, headers });
      }

      // Route 3: Free-Tier Usage & Budget Status (Managers / Execs / Admins)
      if (request.method === 'GET' && url.pathname === '/v1/media/usage') {
        const canView =
          employeeCtx.isAdmin ||
          employeeCtx.isGlobalViewer ||
          employeeCtx.isBranchManager ||
          (await hasFlmsPermission(employeeCtx, 'audit.view', firestoreReader)) ||
          (await hasFlmsPermission(employeeCtx, 'settings.manage', firestoreReader));

        if (!canView) {
          return errorResponse(
            'FORBIDDEN',
            'Usage monitoring is restricted to managers, executives, and admins.',
            403,
            request,
            env
          );
        }

        const usage = await usageTracker.getUsage(nowMs);
        const quotaStatus = buildQuotaSummary(usage, quotaConfig);
        return jsonResponse({ ok: true, quotaStatus }, 200, request, env);
      }

      return errorResponse('NOT_FOUND', 'Unsupported media gateway endpoint.', 404, request, env);
    } catch (err) {
      const status = Number(err.status || 500);
      const code = String(err.code || 'INTERNAL_ERROR');
      const message = status >= 500 ? 'Media gateway processing error.' : err.message;
      return errorResponse(code, message, status, request, env);
    }
  };
}

export default {
  fetch: createGatewayHandler()
};
