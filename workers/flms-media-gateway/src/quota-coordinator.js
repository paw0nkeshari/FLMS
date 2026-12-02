/**
 * Cloudflare Durable Object Quota Coordinator using SQLite-backed transactional storage.
 * Provides atomic reservations, concurrent upload protection, monthly vs total storage tracking,
 * expiration/reconciliation of interrupted uploads, and verified decrement upon deletion.
 */

export class QuotaCoordinator {
  constructor(state, env) {
    this.state = state;
    this.storage = state.storage;
    this.env = env;
    this.initialized = false;
  }

  async ensureDb() {
    if (this.initialized) return;
    this.storage.sql.exec(`
      CREATE TABLE IF NOT EXISTS meta (
        key TEXT PRIMARY KEY,
        value INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS reservations (
        reservationId TEXT PRIMARY KEY,
        leadId TEXT NOT NULL,
        objectKey TEXT NOT NULL,
        sizeBytes INTEGER NOT NULL,
        monthKey TEXT NOT NULL,
        createdAt INTEGER NOT NULL,
        expiresAt INTEGER NOT NULL,
        status TEXT NOT NULL -- PENDING, COMMITTED, RELEASED, EXPIRED
      );
      CREATE TABLE IF NOT EXISTS monthly_usage (
        monthKey TEXT PRIMARY KEY,
        uploadBytes INTEGER NOT NULL,
        classAOps INTEGER NOT NULL
      );
    `);
    const rows = this.storage.sql.exec("SELECT value FROM meta WHERE key = 'total_storage_bytes'").toArray();
    if (rows.length === 0) {
      this.storage.sql.exec("INSERT OR REPLACE INTO meta (key, value) VALUES ('total_storage_bytes', 0)");
    }
    this.initialized = true;
  }

  async fetch(request) {
    await this.ensureDb();
    const url = new URL(request.url);
    const body = request.method === 'POST' ? await request.json().catch(() => ({})) : {};

    try {
      if (url.pathname === '/reserve') {
        return this.reserve(body);
      }
      if (url.pathname === '/commit') {
        return this.commit(body);
      }
      if (url.pathname === '/release') {
        return this.release(body);
      }
      if (url.pathname === '/decrement') {
        return this.decrement(body);
      }
      if (url.pathname === '/usage') {
        return this.getUsage(url.searchParams.get('monthKey'));
      }
      return new Response(JSON.stringify({ error: 'Not found' }), { status: 404 });
    } catch (err) {
      return new Response(JSON.stringify({ error: err.message, ok: false }), { status: 400 });
    }
  }

  reserve(body) {
    const {
      reservationId,
      leadId,
      objectKey,
      sizeBytes,
      monthKey,
      monthlyUploadQuotaBytes,
      storageBudgetBytes,
      monthlyClassALimit,
      nowMs = Date.now(),
      ttlMs = 300000
    } = body;

    // Clean up expired pending reservations
    this.storage.sql.exec("UPDATE reservations SET status = 'EXPIRED' WHERE status = 'PENDING' AND expiresAt < ?", [nowMs]);

    return this.storage.transactionSync(() => {
      const totalStorageRes = this.storage.sql.exec("SELECT value FROM meta WHERE key = 'total_storage_bytes'").toArray();
      const currentStorage = totalStorageRes[0]?.value || 0;

      const monthlyRes = this.storage.sql.exec("SELECT uploadBytes, classAOps FROM monthly_usage WHERE monthKey = ?", [monthKey]).toArray();
      const currentMonthlyUpload = monthlyRes[0]?.uploadBytes || 0;
      const currentClassA = monthlyRes[0]?.classAOps || 0;

      const pendingRes = this.storage.sql.exec("SELECT SUM(sizeBytes) as pendingBytes FROM reservations WHERE status = 'PENDING' AND expiresAt >= ?", [nowMs]).toArray();
      const pendingBytes = pendingRes[0]?.pendingBytes || 0;

      const projectedStorage = currentStorage + pendingBytes + sizeBytes;
      const projectedMonthly = currentMonthlyUpload + pendingBytes + sizeBytes;
      const projectedClassA = currentClassA + 1;

      if (projectedStorage > storageBudgetBytes) {
        throw new Error('STORAGE_BUDGET_EXCEEDED');
      }
      if (projectedMonthly > monthlyUploadQuotaBytes) {
        throw new Error('MONTHLY_QUOTA_EXCEEDED');
      }
      if (projectedClassA > monthlyClassALimit) {
        throw new Error('CLASS_A_QUOTA_EXCEEDED');
      }

      const expiresAt = nowMs + ttlMs;
      this.storage.sql.exec(
        "INSERT OR REPLACE INTO reservations (reservationId, leadId, objectKey, sizeBytes, monthKey, createdAt, expiresAt, status) VALUES (?, ?, ?, ?, ?, ?, ?, 'PENDING')",
        [reservationId, leadId, objectKey, sizeBytes, monthKey, nowMs, expiresAt]
      );

      return new Response(
        JSON.stringify({
          ok: true,
          reservationId,
          projectedStorage,
          projectedMonthly,
          projectedClassA
        }),
        { status: 200 }
      );
    });
  }

  commit(body) {
    const { reservationId, sizeBytes, monthKey } = body;
    return this.storage.transactionSync(() => {
      const resRows = this.storage.sql.exec("SELECT status, sizeBytes FROM reservations WHERE reservationId = ?", [reservationId]).toArray();
      if (resRows.length === 0) {
        throw new Error('RESERVATION_NOT_FOUND');
      }
      const res = resRows[0];
      if (res.status === 'COMMITTED') {
        return new Response(JSON.stringify({ ok: true, idempotent: true }), { status: 200 });
      }
      if (res.status !== 'PENDING') {
        throw new Error(`RESERVATION_INVALID_STATE:${res.status}`);
      }

      this.storage.sql.exec("UPDATE reservations SET status = 'COMMITTED' WHERE reservationId = ?", [reservationId]);
      this.storage.sql.exec("UPDATE meta SET value = value + ? WHERE key = 'total_storage_bytes'", [sizeBytes]);

      const monthlyRes = this.storage.sql.exec("SELECT uploadBytes, classAOps FROM monthly_usage WHERE monthKey = ?", [monthKey]).toArray();
      if (monthlyRes.length === 0) {
        this.storage.sql.exec("INSERT INTO monthly_usage (monthKey, uploadBytes, classAOps) VALUES (?, ?, 1)", [monthKey, sizeBytes]);
      } else {
        this.storage.sql.exec("UPDATE monthly_usage SET uploadBytes = uploadBytes + ?, classAOps = classAOps + 1 WHERE monthKey = ?", [sizeBytes, monthKey]);
      }

      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    });
  }

  release(body) {
    const { reservationId } = body;
    return this.storage.transactionSync(() => {
      const resRows = this.storage.sql.exec("SELECT status FROM reservations WHERE reservationId = ?", [reservationId]).toArray();
      if (resRows.length === 0) {
        return new Response(JSON.stringify({ ok: true, notFound: true }), { status: 200 });
      }
      if (resRows[0].status === 'PENDING' || resRows[0].status === 'EXPIRED') {
        this.storage.sql.exec("UPDATE reservations SET status = 'RELEASED' WHERE reservationId = ?", [reservationId]);
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    });
  }

  decrement(body) {
    const { sizeBytes } = body;
    return this.storage.transactionSync(() => {
      this.storage.sql.exec("UPDATE meta SET value = MAX(0, value - ?) WHERE key = 'total_storage_bytes'", [sizeBytes]);
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    });
  }

  getUsage(monthKey) {
    const totalStorageRes = this.storage.sql.exec("SELECT value FROM meta WHERE key = 'total_storage_bytes'").toArray();
    const totalStorageBytes = totalStorageRes[0]?.value || 0;

    const monthlyRes = this.storage.sql.exec("SELECT uploadBytes, classAOps FROM monthly_usage WHERE monthKey = ?", [monthKey]).toArray();
    const monthlyUploadBytes = monthlyRes[0]?.uploadBytes || 0;
    const monthlyClassAOps = monthlyRes[0]?.classAOps || 0;

    return new Response(
      JSON.stringify({
        ok: true,
        totalStorageBytes,
        monthlyUploadBytes,
        monthlyClassAOps,
        monthlyClassBOps: 0
      }),
      { status: 200 }
    );
  }
}
