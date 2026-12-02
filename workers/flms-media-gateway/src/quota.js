/**
 * Free-Tier Controls & Usage Monitoring backed by Durable Object QuotaCoordinator (SQLite).
 * Enforces atomic reservations, monthly upload budget (2 GiB), storage budget (8 GiB),
 * warning thresholds (70%, 85%, 95%), and verified quota decrements on deletion.
 */

export const R2_FREE_TIER_BASELINE = Object.freeze({
  storageBytes: 10 * 1024 * 1024 * 1024, // 10 GB-month
  monthlyClassAOps: 1_000_000,
  monthlyClassBOps: 10_000_000,
  monthlyEgressLabel: 'Unlimited / Free (R2)',
  workerDailyRequests: 100_000,
  note: 'Cloudflare Workers & R2 Free limits are current provider baselines; quotas and provider terms can change.'
});

export const DEFAULT_QUOTA_CONFIG = Object.freeze({
  enabled: false,
  maxFileSizeBytes: 5 * 1024 * 1024, // 5 MB individual file limit
  hardMaxFileSizeBytes: 10 * 1024 * 1024, // 10 MB Firestore parity upper bound
  monthlyUploadQuotaBytes: 2 * 1024 * 1024 * 1024, // 2 GiB conservative monthly target
  storageBudgetBytes: 8 * 1024 * 1024 * 1024, // 8 GiB conservative ceiling below 10 GB R2 free limit
  monthlyClassALimit: 900_000,
  monthlyClassBLimit: 9_000_000,
  warnThreshold70Pct: 70,
  warnThreshold85Pct: 85,
  warnThreshold95Pct: 95,
  blockOnQuotaExceeded: true
});

export function normalizeQuotaConfig(settingsDoc, env = {}) {
  const src = settingsDoc && typeof settingsDoc === 'object' ? settingsDoc : {};

  const envMaxFile = Number(env.DEFAULT_MAX_FILE_SIZE_BYTES || DEFAULT_QUOTA_CONFIG.maxFileSizeBytes);
  const envMonthly = Number(
    env.DEFAULT_MONTHLY_UPLOAD_QUOTA_BYTES || DEFAULT_QUOTA_CONFIG.monthlyUploadQuotaBytes
  );
  const envStorage = Number(
    env.DEFAULT_STORAGE_BUDGET_BYTES || DEFAULT_QUOTA_CONFIG.storageBudgetBytes
  );
  const envClassA = Number(
    env.DEFAULT_MONTHLY_CLASS_A_LIMIT || DEFAULT_QUOTA_CONFIG.monthlyClassALimit
  );
  const envClassB = Number(
    env.DEFAULT_MONTHLY_CLASS_B_LIMIT || DEFAULT_QUOTA_CONFIG.monthlyClassBLimit
  );

  const rawMaxFile = Number(src.maxFileSizeBytes || envMaxFile);
  const maxFileSizeBytes = Math.min(
    DEFAULT_QUOTA_CONFIG.hardMaxFileSizeBytes,
    Math.max(1024, Number.isFinite(rawMaxFile) ? Math.floor(rawMaxFile) : envMaxFile)
  );

  const rawMonthly = Number(src.monthlyUploadQuotaBytes || envMonthly);
  const monthlyUploadQuotaBytes = Math.min(
    R2_FREE_TIER_BASELINE.storageBytes,
    Math.max(maxFileSizeBytes, Number.isFinite(rawMonthly) ? Math.floor(rawMonthly) : envMonthly)
  );

  const rawStorage = Number(src.storageBudgetBytes || envStorage);
  const storageBudgetBytes = Math.min(
    R2_FREE_TIER_BASELINE.storageBytes,
    Math.max(maxFileSizeBytes, Number.isFinite(rawStorage) ? Math.floor(rawStorage) : envStorage)
  );

  const rawClassA = Number(src.monthlyClassALimit || envClassA);
  const monthlyClassALimit = Math.min(
    R2_FREE_TIER_BASELINE.monthlyClassAOps,
    Math.max(100, Number.isFinite(rawClassA) ? Math.floor(rawClassA) : envClassA)
  );

  const rawClassB = Number(src.monthlyClassBLimit || envClassB);
  const monthlyClassBLimit = Math.min(
    R2_FREE_TIER_BASELINE.monthlyClassBOps,
    Math.max(100, Number.isFinite(rawClassB) ? Math.floor(rawClassB) : envClassB)
  );

  return {
    enabled: src.enabled === true,
    maxFileSizeBytes,
    monthlyUploadQuotaBytes,
    storageBudgetBytes,
    monthlyClassALimit,
    monthlyClassBLimit,
    warnThreshold70Pct: Number(src.warnThreshold70Pct || 70),
    warnThreshold85Pct: Number(src.warnThreshold85Pct || 85),
    warnThreshold95Pct: Number(src.warnThreshold95Pct || 95),
    blockOnQuotaExceeded: src.blockOnQuotaExceeded !== false
  };
}

export function currentMonthKey(nowMs = Date.now()) {
  const d = new Date(nowMs);
  const year = d.getUTCFullYear();
  const month = String(d.getUTCMonth() + 1).padStart(2, '0');
  return `${year}-${month}`;
}

export function evaluateWarningTier(pct, cfg) {
  if (pct >= cfg.warnThreshold95Pct) {
    return {
      warningLevel: 'CRITICAL_95',
      alertMessage: `CRITICAL: Storage/upload usage reached ${pct.toFixed(1)}% of configured free-tier budget. Uploads will block at 100% with zero auto-overage.`
    };
  }
  if (pct >= cfg.warnThreshold85Pct) {
    return {
      warningLevel: 'HIGH_85',
      alertMessage: `HIGH ALERT: Storage/upload usage reached ${pct.toFixed(1)}% of free-tier budget. Run 30-day rejected media cleanup.`
    };
  }
  if (pct >= cfg.warnThreshold70Pct) {
    return {
      warningLevel: 'WARNING_70',
      alertMessage: `NOTICE: Storage/upload usage reached ${pct.toFixed(1)}% of configured free-tier budget.`
    };
  }
  return {
    warningLevel: 'OK',
    alertMessage: null
  };
}

export function buildQuotaSummary(usage, cfg) {
  const storagePct =
    cfg.storageBudgetBytes > 0 ? (usage.totalStorageBytes / cfg.storageBudgetBytes) * 100 : 0;
  const monthlyPct =
    cfg.monthlyUploadQuotaBytes > 0
      ? (usage.monthlyUploadBytes / cfg.monthlyUploadQuotaBytes) * 100
      : 0;
  const classAPct =
    cfg.monthlyClassALimit > 0 ? (usage.monthlyClassAOps / cfg.monthlyClassALimit) * 100 : 0;
  const classBPct =
    cfg.monthlyClassBLimit > 0 ? (usage.monthlyClassBOps / cfg.monthlyClassBLimit) * 100 : 0;

  const peakPct = Math.max(storagePct, monthlyPct, classAPct, classBPct);
  const { warningLevel, alertMessage } = evaluateWarningTier(peakPct, cfg);

  return {
    monthKey: usage.monthKey,
    totalStorageBytes: usage.totalStorageBytes,
    monthlyUploadBytes: usage.monthlyUploadBytes,
    monthlyClassAOps: usage.monthlyClassAOps,
    monthlyClassBOps: usage.monthlyClassBOps,
    storageBudgetBytes: cfg.storageBudgetBytes,
    monthlyUploadQuotaBytes: cfg.monthlyUploadQuotaBytes,
    maxFileSizeBytes: cfg.maxFileSizeBytes,
    storagePct: Number(storagePct.toFixed(2)),
    monthlyPct: Number(monthlyPct.toFixed(2)),
    classAPct: Number(classAPct.toFixed(2)),
    classBPct: Number(classBPct.toFixed(2)),
    peakPct: Number(peakPct.toFixed(2)),
    warningLevel,
    alertMessage,
    freeTierBaseline: R2_FREE_TIER_BASELINE
  };
}

export function createUsageTracker(env = {}) {
  const coordinator = env.QUOTA_COORDINATOR || null;

  async function getUsage(nowMs = Date.now()) {
    const monthKey = currentMonthKey(nowMs);
    if (coordinator && typeof coordinator.idFromName === 'function') {
      try {
        const id = coordinator.idFromName('global-quota-singleton');
        const stub = coordinator.get(id);
        const res = await stub.fetch(`https://coordinator/usage?monthKey=${monthKey}`);
        if (res.ok) {
          const json = await res.json();
          return {
            monthKey,
            totalStorageBytes: Number(json.totalStorageBytes || 0),
            monthlyUploadBytes: Number(json.monthlyUploadBytes || 0),
            monthlyClassAOps: Number(json.monthlyClassAOps || 0),
            monthlyClassBOps: Number(json.monthlyClassBOps || 0)
          };
        }
      } catch (err) {
        console.error('Coordinator getUsage error:', err);
      }
    }

    return {
      monthKey,
      totalStorageBytes: 0,
      monthlyUploadBytes: 0,
      monthlyClassAOps: 0,
      monthlyClassBOps: 0
    };
  }

  async function checkAndReserveUpload(reservationId, leadId, objectKey, fileSizeBytes, cfg, nowMs = Date.now()) {
    if (fileSizeBytes <= 0) {
      const err = new Error('Uploaded file is empty.');
      err.code = 'EMPTY_FILE';
      err.status = 400;
      throw err;
    }
    if (fileSizeBytes > cfg.maxFileSizeBytes) {
      const err = new Error(
        `File size ${fileSizeBytes} bytes exceeds maximum allowed ${cfg.maxFileSizeBytes} bytes.`
      );
      err.code = 'FILE_TOO_LARGE';
      err.status = 413;
      throw err;
    }

    const monthKey = currentMonthKey(nowMs);
    if (coordinator && typeof coordinator.idFromName === 'function') {
      const id = coordinator.idFromName('global-quota-singleton');
      const stub = coordinator.get(id);
      const res = await stub.fetch('https://coordinator/reserve', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          reservationId,
          leadId,
          objectKey,
          sizeBytes: fileSizeBytes,
          monthKey,
          monthlyUploadQuotaBytes: cfg.monthlyUploadQuotaBytes,
          storageBudgetBytes: cfg.storageBudgetBytes,
          monthlyClassALimit: cfg.monthlyClassALimit,
          nowMs
        })
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        const errCode = data.error || 'QUOTA_EXCEEDED';
        const err = new Error(`Upload quota or budget check failed: ${errCode}`);
        err.code = errCode;
        err.status = errCode.includes('STORAGE') ? 507 : 429;
        throw err;
      }

      const usage = await getUsage(nowMs);
      const quotaStatus = buildQuotaSummary(
        {
          ...usage,
          totalStorageBytes: data.projectedStorage,
          monthlyUploadBytes: data.projectedMonthly,
          monthlyClassAOps: data.projectedClassA
        },
        cfg
      );
      return { reservationId, quotaStatus };
    }

    // Fallback for test stubs without DO
    const usage = await getUsage(nowMs);
    const projectedStorage = usage.totalStorageBytes + fileSizeBytes;
    const projectedMonthly = usage.monthlyUploadBytes + fileSizeBytes;
    const projectedClassA = usage.monthlyClassAOps + 1;

    if (cfg.blockOnQuotaExceeded) {
      if (projectedStorage > cfg.storageBudgetBytes) {
        const err = new Error('Free-tier storage budget reached (100%).');
        err.code = 'STORAGE_BUDGET_EXCEEDED';
        err.status = 507;
        throw err;
      }
      if (projectedMonthly > cfg.monthlyUploadQuotaBytes) {
        const err = new Error('Monthly upload free-tier quota reached (100%).');
        err.code = 'MONTHLY_QUOTA_EXCEEDED';
        err.status = 429;
        throw err;
      }
    }

    return {
      reservationId,
      quotaStatus: buildQuotaSummary(
        {
          ...usage,
          totalStorageBytes: projectedStorage,
          monthlyUploadBytes: projectedMonthly,
          monthlyClassAOps: projectedClassA
        },
        cfg
      )
    };
  }

  async function commitUpload(reservationId, fileSizeBytes, nowMs = Date.now()) {
    const monthKey = currentMonthKey(nowMs);
    if (coordinator && typeof coordinator.idFromName === 'function') {
      const id = coordinator.idFromName('global-quota-singleton');
      const stub = coordinator.get(id);
      await stub.fetch('https://coordinator/commit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reservationId, sizeBytes: fileSizeBytes, monthKey })
      });
    }
  }

  async function releaseUpload(reservationId) {
    if (coordinator && typeof coordinator.idFromName === 'function') {
      const id = coordinator.idFromName('global-quota-singleton');
      const stub = coordinator.get(id);
      await stub.fetch('https://coordinator/release', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reservationId })
      });
    }
  }

  async function decrementStorage(fileSizeBytes) {
    if (coordinator && typeof coordinator.idFromName === 'function') {
      const id = coordinator.idFromName('global-quota-singleton');
      const stub = coordinator.get(id);
      await stub.fetch('https://coordinator/decrement', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sizeBytes: fileSizeBytes })
      });
    }
  }

  async function recordClassBRead() {}

  return {
    getUsage,
    checkAndReserveUpload,
    commitUpload,
    releaseUpload,
    decrementStorage,
    recordClassBRead
  };
}
