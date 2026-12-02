import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { normalizeObjectKey } from './retention-policy.js';

function sha256Hex(data) {
  return crypto.createHash('sha256').update(data).digest('hex');
}

function hmacSha256(key, data) {
  return crypto.createHmac('sha256', key).update(data).digest();
}

function formatAmzDate(date = new Date()) {
  const iso = date.toISOString().replace(/[:-]|\.\d{3}/g, '');
  return {
    amzDate: iso,
    dateStamp: iso.slice(0, 8)
  };
}

function encodeS3Path(key) {
  return normalizeObjectKey(key)
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
}

/**
 * Loads S3-compatible storage credentials (Cloudflare R2, AWS S3, Backblaze B2)
 * strictly from environment variables or an external workstation JSON file outside Git.
 */
export function loadStorageConfigFromEnvOrFile() {
  let fileCfg = {};
  const configFile = process.env.FLMS_STORAGE_CONFIG_FILE;
  if (configFile) {
    const resolved = path.resolve(configFile);
    if (!fs.existsSync(resolved)) {
      throw new Error(`Storage config file not found: ${resolved}`);
    }
    fileCfg = JSON.parse(fs.readFileSync(resolved, 'utf8'));
  }

  const endpoint = String(process.env.FLMS_STORAGE_ENDPOINT || fileCfg.endpoint || '').trim().replace(/\/+$/, '');
  const region = String(process.env.FLMS_STORAGE_REGION || fileCfg.region || 'auto').trim();
  const bucket = String(process.env.FLMS_STORAGE_BUCKET || fileCfg.bucket || '').trim();
  const accessKeyId = String(process.env.FLMS_STORAGE_ACCESS_KEY_ID || fileCfg.accessKeyId || '').trim();
  const secretAccessKey = String(process.env.FLMS_STORAGE_SECRET_ACCESS_KEY || fileCfg.secretAccessKey || '').trim();
  const provider = String(process.env.FLMS_STORAGE_PROVIDER || fileCfg.provider || 'S3_COMPATIBLE').trim();

  if (!endpoint || !bucket || !accessKeyId || !secretAccessKey) {
    return null;
  }

  return {
    provider,
    endpoint,
    region,
    bucket,
    accessKeyId,
    secretAccessKey
  };
}

export function buildSigV4SignedRequest({
  method,
  endpoint,
  region,
  bucket,
  objectKey,
  accessKeyId,
  secretAccessKey,
  date = new Date()
}) {
  const cleanKey = normalizeObjectKey(objectKey);
  const urlObj = new URL(`${endpoint}/${encodeURIComponent(bucket)}/${encodeS3Path(cleanKey)}`);
  const host = urlObj.host;
  const canonicalUri = urlObj.pathname;
  const { amzDate, dateStamp } = formatAmzDate(date);
  const payloadHash = sha256Hex('');

  const canonicalHeaders =
    `host:${host}\n` +
    `x-amz-content-sha256:${payloadHash}\n` +
    `x-amz-date:${amzDate}\n`;
  const signedHeaders = 'host;x-amz-content-sha256;x-amz-date';

  const canonicalRequest = [
    method.toUpperCase(),
    canonicalUri,
    '',
    canonicalHeaders,
    signedHeaders,
    payloadHash
  ].join('\n');

  const credentialScope = `${dateStamp}/${region}/s3/aws4_request`;
  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    credentialScope,
    sha256Hex(canonicalRequest)
  ].join('\n');

  const kDate = hmacSha256(`AWS4${secretAccessKey}`, dateStamp);
  const kRegion = hmacSha256(kDate, region);
  const kService = hmacSha256(kRegion, 's3');
  const kSigning = hmacSha256(kService, 'aws4_request');
  const signature = crypto.createHmac('sha256', kSigning).update(stringToSign).digest('hex');

  const authorization =
    `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${credentialScope}, ` +
    `SignedHeaders=${signedHeaders}, Signature=${signature}`;

  return {
    url: urlObj.toString(),
    headers: {
      Host: host,
      'x-amz-content-sha256': payloadHash,
      'x-amz-date': amzDate,
      Authorization: authorization
    }
  };
}

export function createS3CompatibleStorageClient(config) {
  if (!config || !config.endpoint || !config.bucket || !config.accessKeyId || !config.secretAccessKey) {
    throw new Error(
      'External object storage credentials are not configured. Set FLMS_STORAGE_* env vars or FLMS_STORAGE_CONFIG_FILE outside the repository.'
    );
  }

  return {
    provider: config.provider || 'S3_COMPATIBLE',
    bucket: config.bucket,

    async objectExists(objectKey) {
      const signed = buildSigV4SignedRequest({
        method: 'HEAD',
        ...config,
        objectKey
      });
      const res = await fetch(signed.url, { method: 'HEAD', headers: signed.headers });
      if (res.status === 404) return false;
      if (res.ok) return true;
      throw new Error(`Storage HEAD failed for "${objectKey}" (HTTP ${res.status})`);
    },

    async deleteObject(objectKey) {
      const signed = buildSigV4SignedRequest({
        method: 'DELETE',
        ...config,
        objectKey
      });
      const res = await fetch(signed.url, { method: 'DELETE', headers: signed.headers });
      if (res.status === 200 || res.status === 204 || res.status === 404) {
        return { deleted: true, status: res.status };
      }
      throw new Error(`Storage DELETE failed for "${objectKey}" (HTTP ${res.status})`);
    }
  };
}

/**
 * Isolated in-memory S3-compatible test storage adapter supporting simulated deletion
 * failures and post-delete verification checks for the 12 isolated tests.
 */
export function createInMemoryStorageClient(initialKeys = [], options = {}) {
  const objects = new Map();
  for (const key of initialKeys) {
    objects.set(normalizeObjectKey(key), { createdAt: Date.now() });
  }
  const failDeleteKeys = new Set((options.failDeleteKeys || []).map(normalizeObjectKey));
  const failVerifyKeys = new Set((options.failVerifyKeys || []).map(normalizeObjectKey));
  const deleteCalls = [];

  return {
    provider: 'IN_MEMORY_TEST_STORAGE',
    bucket: options.bucket || 'flms-test-media-bucket',
    deleteCalls,
    keysSnapshot: () => Array.from(objects.keys()),

    async objectExists(objectKey) {
      const clean = normalizeObjectKey(objectKey);
      if (failVerifyKeys.has(clean)) {
        return true; // Simulates verification still seeing object after delete attempt
      }
      return objects.has(clean);
    },

    async deleteObject(objectKey) {
      const clean = normalizeObjectKey(objectKey);
      deleteCalls.push(clean);
      if (failDeleteKeys.has(clean)) {
        throw new Error(`SIMULATED_STORAGE_DELETE_FAILURE:${clean}`);
      }
      objects.delete(clean);
      return { deleted: true, status: 204 };
    }
  };
}
