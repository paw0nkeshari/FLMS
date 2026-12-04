/*
 * File: admin-modules.js
 * Application: FLMS Admin Control Panel
 * Module: Core Administrative Sections (Overview, Employees, Roles & Permissions, Leads, KYC, Reports, Audit)
 * Purpose: Implements real-time Firebase dashboards with 4-status pipeline, Login ID + temporary password
 *          employee provisioning (no Google Sign-In/OTP), Owner-locked Admin privilege management,
 *          Centralized RBAC & Page/Field Configurator, Lead Status Migration Preview, Task Reports,
 *          Password Reset Request Queue, and immutable Audit feeds. Zero Attendance UI/writes.
 */

import {
  collection,
  doc,
  setDoc,
  updateDoc,
  deleteDoc,
  onSnapshot,
  writeBatch,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/11.0.2/firebase-firestore.js";
import {
  FLMS_CONFIG,
  esc,
  fmtInr,
  fmtTs,
  maskPan,
  normalizeLeadStatus,
  formatLeadStatusLabel,
  evaluatePasswordRequirements,
  validatePasswordStrength,
  formatFirebaseError,
  FLMS_BRIDGE_CONFIG,
  getLocalAdminBridgeUrl,
  formatBridgeError,
  normalizeLoginId,
  loginIdToSyntheticEmail
} from "../../shared/flms-config.js";
import {
  generateSecureTempPassword,
  getWebAuthnCapability
} from "../../shared/flms-auth.js";
import {
  computeLeadMediaTransitionUpdates,
  resolveTimestampMs
} from "../../shared/flms-media-retention.js";
import {
  ALL_ACTIONS,
  DEFAULT_ROLES,
  PERMISSION_CATALOG,
  buildDefaultRolePermissions,
  evaluatePermission,
  writeAuditLog
} from "./permissions.js";
import { openAuditConfirmModal } from "./admin-config-modules.js";
import {
  renderFieldConfigPanelHtml,
  bindFieldConfigHandlers,
  openLeadMigrationPreviewModal
} from "./admin-geo-tasks.js";

export { esc, fmtInr, fmtTs, maskPan };

/** Evaluates permission against global kill-switch, user override, branch override, and role matrix. */
export function can(state, permKey, action = "view") {
  const brId = state.profile?.branchId || "";
  return evaluatePermission({
    roleCode: state.role,
    isAdminFlag: state.isAdmin,
    catalogMap: state.catalogMap,
    rolePermsMap: state.rolePermissions[state.role]?.permissions || {},
    branchOverridesMap: state.branchPermissions?.[brId]?.overrides || {},
    userOverridesMap: state.myOverrides || {},
    permKey,
    action
  });
}

export function downloadCsv(filename, headers, rows, state, db, toast) {
  const perm = can(state, "reports.export", "export");
  if (!perm.allowed) {
    toast("Access Denied: Your account does not have Reports Export permission.");
    return;
  }
  const csvCell = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const lines = [headers.map(csvCell).join(",")];
  for (const r of rows) lines.push(r.map(csvCell).join(","));
  const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8;" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  URL.revokeObjectURL(a.href);

  writeAuditLog(db, {
    actorUid: state.user.uid,
    actorName: state.actorName,
    targetType: "REPORT_EXPORT",
    targetId: filename,
    action: "CSV_EXPORT",
    newValue: { rowCount: rows.length },
    reason: `Exported ${filename} (${rows.length} rows)`,
    category: "REPORT"
  }).catch(() => {});
  toast(`Exported ${filename}`);
}

/* ==================== 1. MASTER EXECUTIVE OVERVIEW ==================== */
export function renderMasterDashboard(container, state) {
  const leads = state.leads || [];
  const users = state.users || [];
  const branches = state.branches || [];
  const products = state.products || [];
  const dsas = state.dsas || [];
  const tasks = state.tasks || [];
  const resetReqs = (state.passwordResetRequests || []).filter((r) => r.status === "PENDING");
  const auditLogs = state.auditLogs || [];

  const activeEmployees = users.filter((u) => (u.status || "ACTIVE") === "ACTIVE" && !u.archived).length;
  const inactiveEmployees = users.filter((u) => u.status === "INACTIVE" && !u.archived).length;
  const archivedEmployees = users.filter((u) => u.archived || u.status === "ARCHIVED").length;
  const activeBranches = branches.filter((b) => b.active && !b.archived).length;
  const archivedBranches = branches.filter((b) => b.archived).length;
  const activeProducts = products.filter((p) => p.active && !p.archived).length;

  const openLeads = leads.filter((l) => normalizeLeadStatus(l.status) === "OPEN").length;
  const pendingLeads = leads.filter((l) => normalizeLeadStatus(l.status) === "PENDING").length;
  const approvedLeads = leads.filter((l) => normalizeLeadStatus(l.status) === "APPROVED").length;
  const rejectedLeads = leads.filter((l) => normalizeLeadStatus(l.status) === "REJECTED").length;
  const disbursedVol = leads
    .filter((l) => Number(l.disbursedAmount || 0) > 0 || String(l.status || "").toUpperCase() === "DISBURSED")
    .reduce((s, l) => s + Number(l.disbursedAmount || l.loanAmount || 0), 0);

  const nowMs = Date.now();
  const overdueFollowUps = leads.filter((l) => {
    const fMs = l.nextFollowUpAt?.seconds ? l.nextFollowUpAt.seconds * 1000 : 0;
    const st = normalizeLeadStatus(l.status);
    return fMs > 0 && fMs < nowMs && st !== "APPROVED" && st !== "REJECTED";
  }).length;

  const openTasks = tasks.filter((t) => (t.status || (t.completed ? "COMPLETED" : "OPEN")) !== "COMPLETED").length;
  const overdueTasks = tasks.filter((t) => {
    const st = t.status || (t.completed ? "COMPLETED" : "OPEN");
    const dMs = t.dueAt?.seconds ? t.dueAt.seconds * 1000 : 0;
    return st !== "COMPLETED" && dMs > 0 && dMs < nowMs;
  }).length;

  const totalTargetLeads = users
    .filter((u) => (u.status || "ACTIVE") === "ACTIVE" && !u.archived)
    .reduce((s, u) => s + Number(u.monthlyTarget || 0), 0);
  const targetPct = totalTargetLeads > 0 ? Math.min(100, Math.round((leads.length / totalTargetLeads) * 100)) : 0;

  const branchRows = branches
    .filter((b) => !b.archived)
    .map((b) => {
      const bLeads = leads.filter((l) => l.branchId === b.id);
      const bStaff = users.filter((u) => u.branchId === b.id && (u.status || "ACTIVE") === "ACTIVE" && !u.archived).length;
      const bApproved = bLeads.filter((l) => normalizeLeadStatus(l.status) === "APPROVED");
      const bVol = bLeads.reduce((s, l) => s + Number(l.disbursedAmount || 0), 0);
      const bConv = bLeads.length ? Math.round((bApproved.length / bLeads.length) * 100) : 0;
      return { branch: b, bStaff, count: bLeads.length, apprCount: bApproved.length, bVol, bConv };
    });

  const empRows = users
    .filter((u) => !u.archived)
    .slice(0, 15)
    .map((u) => {
      const uLeads = leads.filter((l) => l.ownerId === u.userId);
      const uVol = uLeads.reduce((s, l) => s + Number(l.disbursedAmount || 0), 0);
      const ach = u.monthlyTarget > 0 ? Math.round((uLeads.length / u.monthlyTarget) * 100) : 0;
      return { u, count: uLeads.length, uVol, ach };
    });

  const stageCounts = FLMS_CONFIG.pipelineStages.map((st) => ({
    st,
    label: formatLeadStatusLabel(st),
    count: leads.filter((l) => normalizeLeadStatus(l.status) === st).length
  }));
  const maxStage = Math.max(1, ...stageCounts.map((s) => s.count));

  container.innerHTML = `
    <div class="kpi-grid">
      <div class="kpi-card">
        <div class="kpi-label">Employees</div>
        <div class="kpi-val">${users.length}</div>
        <div class="kpi-sub">${activeEmployees} Active · ${inactiveEmployees} Disabled · ${archivedEmployees} Archived</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Branches &amp; Catalog</div>
        <div class="kpi-val">${activeBranches} / ${branches.length}</div>
        <div class="kpi-sub">${archivedBranches} Archived · ${activeProducts} Products · ${dsas.filter((d) => d.active).length} DSAs</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Total Leads</div>
        <div class="kpi-val">${leads.length}</div>
        <div class="kpi-sub">Target: ${totalTargetLeads} (${targetPct}% Achieved)</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Open / Pending Leads</div>
        <div class="kpi-val">${openLeads + pendingLeads}</div>
        <div class="kpi-sub">${openLeads} Open · ${pendingLeads} Pending · ${overdueFollowUps} Overdue</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Approved / Rejected</div>
        <div class="kpi-val">${approvedLeads} / ${rejectedLeads}</div>
        <div class="kpi-sub">${openTasks} Open Tasks · ${overdueTasks} Overdue</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Disbursed Volume</div>
        <div class="kpi-val">${fmtInr(disbursedVol)}</div>
        <div class="kpi-sub">${resetReqs.length} Pending Password Resets</div>
      </div>
    </div>

    <div class="grid-2">
      <div class="panel-card">
        <div class="panel-header">
          <h3>4-Status Loan Pipeline Distribution</h3>
          <span class="badge INFO">${leads.length} Files</span>
        </div>
        ${stageCounts
          .map(
            (s) => `
          <div style="margin-bottom:12px;">
            <div style="display:flex;justify-content:space-between;font-size:12.5px;font-weight:700;">
              <span>${esc(s.label)} (<code>${esc(s.st)}</code>)</span>
              <span>${s.count} (${leads.length ? Math.round((s.count / leads.length) * 100) : 0}%)</span>
            </div>
            <div class="bar-track"><div class="bar-fill" style="width:${Math.round((s.count / maxStage) * 100)}%"></div></div>
          </div>`
          )
          .join("")}
      </div>

      <div class="panel-card">
        <div class="panel-header">
          <h3>Recent Governance &amp; System Activity</h3>
          <span class="badge ADMIN">Append-Only Audit</span>
        </div>
        <div style="display:flex;flex-direction:column;gap:10px;max-height:290px;overflow-y:auto;">
          ${
            auditLogs.slice(0, 8).length
              ? auditLogs
                  .slice(0, 8)
                  .map(
                    (log) => `
            <div style="padding:9px 12px;border:1px solid var(--border);border-radius:10px;background:var(--bg-subtle);">
              <div style="display:flex;justify-content:space-between;gap:8px;font-size:12px;">
                <strong>${esc(log.actorName)} · ${esc(log.action)}</strong>
                <span style="color:var(--text-muted);">${fmtTs(log.createdAt)}</span>
              </div>
              <div style="font-size:12px;color:var(--text-secondary);margin-top:3px;">${esc(log.reason)}</div>
            </div>`
                  )
                  .join("")
              : `<div class="empty-state">No admin audit events recorded yet.</div>`
          }
        </div>
      </div>
    </div>

    <div class="grid-2">
      <div class="panel-card">
        <div class="panel-header"><h3>Branch-Wise Performance</h3></div>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Branch</th><th>Staff</th><th>Leads</th><th>Approved</th><th>Disbursed</th><th>Conv %</th></tr></thead>
            <tbody>
              ${
                branchRows
                  .map(
                    (r) => `
                <tr>
                  <td><strong>${esc(r.branch.name)}</strong><br><small style="color:var(--text-muted);">${esc(r.branch.code)}</small></td>
                  <td>${r.bStaff}</td>
                  <td>${r.count}</td>
                  <td>${r.apprCount}</td>
                  <td>${fmtInr(r.bVol)}</td>
                  <td><span class="badge ACTIVE">${r.bConv}%</span></td>
                </tr>`
                  )
                  .join("") || `<tr><td colspan="6"><div class="empty-state">No active branches configured.</div></td></tr>`
              }
            </tbody>
          </table>
        </div>
      </div>

      <div class="panel-card">
        <div class="panel-header"><h3>Employee Performance vs Target</h3></div>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Employee</th><th>Role</th><th>Leads / Target</th><th>Disbursed</th><th>Achievement</th></tr></thead>
            <tbody>
              ${
                empRows
                  .map(
                    (r) => `
                <tr>
                  <td><strong>${esc(r.u.name)}</strong><br><small style="color:var(--text-muted);">${esc(r.u.branchName)}</small></td>
                  <td><span class="badge ${esc(r.u.role)}">${esc(r.u.role)}</span></td>
                  <td>${r.count} / ${r.u.monthlyTarget || 0}</td>
                  <td>${fmtInr(r.uVol)}</td>
                  <td><span class="badge ${r.ach >= 100 ? "ACTIVE" : r.ach >= 50 ? "PENDING" : "INFO"}">${r.ach}%</span></td>
                </tr>`
                  )
                  .join("") || `<tr><td colspan="5"><div class="empty-state">No active employees found.</div></td></tr>`
              }
            </tbody>
          </table>
        </div>
      </div>
    </div>
  `;
}

/* ==================== 2. EMPLOYEE CONTROL CENTER ==================== */
export function renderEmployeesModule(container, state, db, toast, openModal) {
  const canManage = state.isAdmin || can(state, "employees.manage", "edit").allowed;
  const users = state.users || [];
  const adminsMap = state.adminsMap || {};
  const branches = (state.branches || []).filter((b) => !b.archived);
  const leads = state.leads || [];
  const tasks = state.tasks || [];
  const visits = state.visits || [];
  const masterDepts = (state.masterOptions || []).filter((o) => o.optionType === "DEPARTMENT" && o.active && !o.archived);
  const masterDesigs = (state.masterOptions || []).filter((o) => o.optionType === "DESIGNATION" && o.active && !o.archived);

  const q = (state.filters.empSearch || "").toLowerCase();
  const roleFilter = state.filters.empRole || "ALL";
  const statusFilter = state.filters.empStatus || "ALL";

  const filteredUsers = users.filter((u) => {
    const st = u.archived || u.status === "ARCHIVED" ? "ARCHIVED" : u.status || "ACTIVE";
    const okRole = roleFilter === "ALL" || u.role === roleFilter;
    const okStatus = statusFilter === "ALL" || st === statusFilter;
    const okQ =
      !q ||
      (u.name || "").toLowerCase().includes(q) ||
      (u.contactEmail || u.email || "").toLowerCase().includes(q) ||
      (u.employeeId || "").toLowerCase().includes(q) ||
      (u.loginId || "").toLowerCase().includes(q) ||
      (u.branchName || "").toLowerCase().includes(q);
    return okRole && okStatus && okQ;
  });

  container.innerHTML = `
    <div class="panel-card">
      <div class="panel-header">
        <div>
          <h3>Employee Control Center (${filteredUsers.length})</h3>
          <p class="help-text">Provision employees with Login IDs and single-use expiring temporary passwords, inspect leads/tasks, manage branches/targets, and protect Primary Owner admin status.</p>
        </div>
        ${canManage ? `<button id="btnOpenProvisionModal" class="btn btn-orange">+ Provision Employee (Login ID &amp; Temp PW)</button>` : ""}
      </div>
      <div class="toolbar">
        <input id="empSearchInput" class="input" placeholder="Search name, EMP ID, Login ID, branch..." value="${esc(state.filters.empSearch || "")}" />
        <select id="empRoleFilter">
          <option value="ALL">All Roles</option>
          ${DEFAULT_ROLES.map((r) => `<option value="${r.roleCode}" ${roleFilter === r.roleCode ? "selected" : ""}>${r.roleCode} — ${esc(r.displayName)}</option>`).join("")}
        </select>
        <select id="empStatusFilter">
          <option value="ALL" ${statusFilter === "ALL" ? "selected" : ""}>All Statuses</option>
          <option value="ACTIVE" ${statusFilter === "ACTIVE" ? "selected" : ""}>ACTIVE</option>
          <option value="INACTIVE" ${statusFilter === "INACTIVE" ? "selected" : ""}>INACTIVE</option>
          <option value="ARCHIVED" ${statusFilter === "ARCHIVED" ? "selected" : ""}>ARCHIVED</option>
        </select>
      </div>
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Employee &amp; Login ID</th>
              <th>Role &amp; Admin Lock</th>
              <th>Branch / Area</th>
              <th>Reports To</th>
              <th>Targets (Leads / Vol)</th>
              <th>Status</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            ${
              filteredUsers
                .map((u) => {
                  const st = u.archived || u.status === "ARCHIVED" ? "ARCHIVED" : u.status || "ACTIVE";
                  const admDoc = adminsMap[u.userId];
                  const isOwner = admDoc?.isOwner === true;
                  return `
                <tr>
                  <td>
                    <strong>${esc(u.name)}</strong><br>
                    <small style="color:var(--text-muted);">${esc(u.employeeId)} · ${esc(u.department || "Retail Lending")}</small><br>
                    <small style="color:var(--brand-purple);">Login ID: <code>${esc(u.loginId || "Unassigned")}</code></small>
                    ${u.mustChangePassword ? ` <span class="badge HIGH">TEMP PW PENDING</span>` : ""}
                  </td>
                  <td>
                    <span class="badge ${esc(u.role)}">${esc(u.role)}</span>
                    ${isOwner ? ` <span class="badge ADMIN">PRIMARY OWNER</span>` : admDoc ? ` <span class="badge INFO">ADMIN DOC</span>` : ""}
                    <br><small>${esc(u.designation)}</small>
                  </td>
                  <td>${esc(u.branchName)}<br><small style="color:var(--text-muted);">${esc(u.area || "All Areas")}</small></td>
                  <td>${esc(u.reportsTo || "—")}</td>
                  <td>${u.monthlyTarget || 0} Leads<br><small>${fmtInr(u.monthlyVolumeTarget || 0)}</small></td>
                  <td><span class="badge ${esc(st)}">${esc(st)}</span></td>
                  <td style="white-space:nowrap;">
                    <button class="btn btn-outline btn-sm btn-inspect-emp" data-uid="${esc(u.userId)}">Inspect</button>
                    ${
                      canManage
                        ? `
                      <button class="btn btn-outline btn-sm btn-edit-emp" data-uid="${esc(u.userId)}" ${isOwner && state.user.uid !== u.userId ? "disabled title='Primary Owner protected'" : ""}>Edit</button>
                      <button class="btn btn-outline btn-sm btn-override-emp" data-uid="${esc(u.userId)}">Perms</button>
                      ${
                        !isOwner && st !== "ARCHIVED"
                          ? `<button class="btn ${st === "ACTIVE" ? "btn-warn" : "btn-success"} btn-sm btn-toggle-emp" data-uid="${esc(u.userId)}" data-next="${st === "ACTIVE" ? "INACTIVE" : "ACTIVE"}">${st === "ACTIVE" ? "Disable" : "Enable"}</button>
                             <button class="btn btn-danger btn-sm btn-arch-emp" data-uid="${esc(u.userId)}" data-arch="true">Archive</button>`
                          : st === "ARCHIVED"
                          ? `<button class="btn btn-success btn-sm btn-arch-emp" data-uid="${esc(u.userId)}" data-arch="false">Restore</button>`
                          : `<span style="font-size:11px;color:var(--text-muted);margin-left:4px;">Locked</span>`
                      }
                    `
                        : ""
                    }
                  </td>
                </tr>`;
                })
                .join("") || `<tr><td colspan="7"><div class="empty-state">No matching employees found.</div></td></tr>`
            }
          </tbody>
        </table>
      </div>
    </div>
  `;

  container.querySelector("#empSearchInput")?.addEventListener("input", (e) => {
    state.filters.empSearch = e.target.value;
    renderEmployeesModule(container, state, db, toast, openModal);
  });
  container.querySelector("#empRoleFilter")?.addEventListener("change", (e) => {
    state.filters.empRole = e.target.value;
    renderEmployeesModule(container, state, db, toast, openModal);
  });
  container.querySelector("#empStatusFilter")?.addEventListener("change", (e) => {
    state.filters.empStatus = e.target.value;
    renderEmployeesModule(container, state, db, toast, openModal);
  });

  // Employee Inspect Drill-Down (Leads + Tasks + Visits — ZERO Attendance)
  container.querySelectorAll(".btn-inspect-emp").forEach((btn) => {
    btn.addEventListener("click", () => {
      const u = users.find((x) => x.userId === btn.dataset.uid);
      if (!u) return;
      const uLeads = leads.filter((l) => l.ownerId === u.userId);
      const uAppr = uLeads.filter((l) => normalizeLeadStatus(l.status) === "APPROVED");
      const uVol = uLeads.reduce((s, l) => s + Number(l.disbursedAmount || 0), 0);
      const uTasks = tasks.filter((t) => t.ownerId === u.userId);
      const uVisits = visits.filter((v) => v.ownerId === u.userId).slice(0, 5);

      openModal(
        `Employee Profile & Activity — ${u.name}`,
        `
        <div class="kpi-grid" style="margin-bottom:14px;">
          <div class="kpi-card"><div class="kpi-label">Assigned Leads</div><div class="kpi-val">${uLeads.length}</div><div class="kpi-sub">Approved: ${uAppr.length} · Target: ${u.monthlyTarget || 0}</div></div>
          <div class="kpi-card"><div class="kpi-label">Disbursed Volume</div><div class="kpi-val">${fmtInr(uVol)}</div><div class="kpi-sub">Target: ${fmtInr(u.monthlyVolumeTarget || 0)}</div></div>
          <div class="kpi-card"><div class="kpi-label">Assigned Tasks</div><div class="kpi-val">${uTasks.length}</div><div class="kpi-sub">Site Visits: ${visits.filter((v) => v.ownerId === u.userId).length}</div></div>
        </div>
        <div class="grid-2" style="gap:12px;font-size:13px;margin-bottom:14px;">
          <div><label class="field-label">EMP ID / Department</label>${esc(u.employeeId)} · ${esc(u.department || "Retail Lending")}</div>
          <div><label class="field-label">FLMS Login ID</label><code>${esc(u.loginId || "Unassigned")}</code> ${u.mustChangePassword ? `<span class="badge HIGH">Temp PW Pending</span>` : ""}</div>
          <div><label class="field-label">Role &amp; Branch</label><span class="badge ${esc(u.role)}">${esc(u.role)}</span> · ${esc(u.branchName)}</div>
          <div><label class="field-label">Last Login / Password Updated</label>${fmtTs(u.lastLoginAt || u.passwordUpdatedAt || u.updatedAt)}</div>
        </div>
        <h4 style="margin-bottom:8px;">Recent Leads (${uLeads.length})</h4>
        <div class="table-wrap" style="max-height:170px;overflow-y:auto;margin-bottom:12px;">
          <table>
            <thead><tr><th>Lead #</th><th>Customer</th><th>Amount</th><th>Status</th></tr></thead>
            <tbody>
              ${uLeads.slice(0, 8).map((l) => {
                const st = normalizeLeadStatus(l.status);
                return `<tr><td>${esc(l.leadNumber)}</td><td>${esc(l.customerName)}</td><td>${fmtInr(l.loanAmount)}</td><td><span class="badge ${esc(st)}">${esc(formatLeadStatusLabel(st))}</span></td></tr>`;
              }).join("") || `<tr><td colspan="4">No leads assigned.</td></tr>`}
            </tbody>
          </table>
        </div>
        <h4 style="margin-bottom:8px;">Recent Tasks &amp; Site Visits</h4>
        <div style="font-size:12px;color:var(--text-secondary);">
          ${uTasks.slice(0, 5).map((t) => `<div>• Task: <strong>${esc(t.title)}</strong> [${esc(t.status || (t.completed ? "COMPLETED" : "OPEN"))} · ${esc(t.priority || "MEDIUM")}]</div>`).join("") || "<div>No tasks assigned.</div>"}
          ${uVisits.map((v) => `<div>• Visit: <strong>${esc(v.customerName)}</strong> (${esc(v.leadNumber)}) — ${fmtTs(v.checkedInAt)}</div>`).join("")}
        </div>
        `
      );
    });
  });

  // Live Employee Provisioning Modal via Workstation-Verified Local Admin Bridge
  container.querySelector("#btnOpenProvisionModal")?.addEventListener("click", () => {
    const activeBranches = (state.branches || []).filter((b) => !b.archived && b.active !== false);
    const desigOptions = (state.masterOptions || [])
      .filter((o) => o.optionType === "DESIGNATION" && o.active !== false && !o.archived)
      .map((o) => o.label);
    const deptOptions = (state.masterOptions || [])
      .filter((o) => o.optionType === "DEPARTMENT" && o.active !== false && !o.archived)
      .map((o) => o.label);
    const currentIsOwner = state.adminsMap?.[state.user?.uid]?.isOwner === true;

    let savedPort = FLMS_BRIDGE_CONFIG.defaultPort;
    try {
      const p = Number(sessionStorage.getItem("flms_bridge_port") || "");
      if (p >= 1024 && p <= 65535) savedPort = p;
    } catch (_) {}

    let operationId = `OP-WEB-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    let bridgeHealth = { checked: false, online: false, adcReady: false, operatorEmail: null, error: null };

    openModal(
      "Provision Employee Account",
      `
      <div id="provBridgeCard" class="bridge-status-card offline">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;">
          <div>
            <div style="font-size:13px;font-weight:800;color:var(--text-primary);" id="provBridgeTitle">Checking Local Admin Bridge...</div>
            <div style="font-size:12px;color:var(--text-secondary);" id="provBridgeSubtitle">Verifying workstation provisioning service on 127.0.0.1:${savedPort}</div>
          </div>
          <div style="display:flex;align-items:center;gap:8px;">
            <label style="font-size:11.5px;color:var(--text-muted);" for="provBridgePort">Port</label>
            <input id="provBridgePort" class="input" type="number" min="1024" max="65535" value="${savedPort}" style="width:92px;padding:6px 8px;" />
            <button id="btnRetryBridgeHealth" type="button" class="btn btn-outline btn-sm">Retry Check</button>
          </div>
        </div>
        <div id="provBridgeGuide" class="hidden" style="margin-top:10px;font-size:12.5px;">
          <div>Click <strong>Retry Check</strong> to connect. If Chrome asks, allow <strong>Apps on device</strong> (loopback access) for this site.</div>
          <div class="bridge-command-box" id="provBridgeCmd">gcloud auth application-default login
cd tools/flms-admin-cli && npm run bridge -- --port=${savedPort}</div>
          <div style="margin-top:8px;display:flex;gap:8px;flex-wrap:wrap;">
            <button id="btnCopyBridgeCmd" type="button" class="btn btn-outline btn-sm">Copy Commands</button>
          </div>
        </div>
      </div>

      <form id="provForm" style="display:flex;flex-direction:column;gap:12px;">
        <div class="grid-3" style="gap:10px;">
          <div>
            <label class="field-label" for="pvLoginId">Login ID *</label>
            <input id="pvLoginId" class="input" placeholder="e.g., rahul.verma" autocomplete="off" />
            <small id="pvLoginPreview" style="font-size:11px;color:var(--text-muted);">3–48 chars (a–z, 0–9, ., _, -)</small>
          </div>
          <div>
            <label class="field-label" for="pvName">Full Name *</label>
            <input id="pvName" class="input" placeholder="Rahul Verma" />
          </div>
          <div>
            <label class="field-label" for="pvMobile">Mobile Number *</label>
            <input id="pvMobile" class="input" placeholder="10–15 digits" />
          </div>
          <div>
            <label class="field-label" for="pvRole">Role *</label>
            <select id="pvRole">
              ${DEFAULT_ROLES.map((r) => `<option value="${r.roleCode}" ${r.roleCode === "ADMIN" && !currentIsOwner ? "disabled" : ""}>${r.roleCode} — ${esc(r.displayName)}${r.roleCode === "ADMIN" && !currentIsOwner ? " (Owner Only)" : ""}</option>`).join("")}
            </select>
          </div>
          <div>
            <label class="field-label" for="pvBranch">Active Branch *</label>
            <select id="pvBranch">
              ${activeBranches.map((b) => `<option value="${esc(b.id)}">${esc(b.name)} (${esc(b.code)})</option>`).join("") || `<option value="">No active branches found</option>`}
            </select>
          </div>
          <div>
            <label class="field-label" for="pvDesig">Designation *</label>
            <input id="pvDesig" class="input" list="pvDesigList" value="Relationship Manager" />
            <datalist id="pvDesigList">${desigOptions.map((d) => `<option value="${esc(d)}"></option>`).join("")}</datalist>
          </div>
          <div>
            <label class="field-label" for="pvDept">Department</label>
            <input id="pvDept" class="input" list="pvDeptList" value="Field Sales" />
            <datalist id="pvDeptList">${deptOptions.map((d) => `<option value="${esc(d)}"></option>`).join("")}</datalist>
          </div>
          <div>
            <label class="field-label" for="pvReportsTo">Reports To</label>
            <input id="pvReportsTo" class="input" value="Branch Manager" />
          </div>
          <div>
            <label class="field-label" for="pvContactEmail">Work / Contact Email (Optional)</label>
            <input id="pvContactEmail" class="input" type="email" placeholder="employee@company.com" />
          </div>
          <div>
            <label class="field-label" for="pvLeadTarget">Monthly Lead Target</label>
            <input id="pvLeadTarget" class="input" type="number" min="0" max="5000" value="${state.systemSettings?.defaultMonthlyLeadTarget || 20}" />
          </div>
          <div>
            <label class="field-label" for="pvVolTarget">Monthly Volume Target (₹)</label>
            <input id="pvVolTarget" class="input" type="number" min="0" value="${state.systemSettings?.defaultMonthlyVolumeTarget || 5000000}" />
          </div>
          <div>
            <label class="field-label" for="pvExpiryHours">Temp Password Expiry (Hours)</label>
            <input id="pvExpiryHours" class="input" type="number" min="1" max="168" value="24" />
          </div>
        </div>

        <div>
          <label class="field-label" for="pvCustomTempPw">Optional Custom Temporary Password (Leave blank to auto-generate strong 14-char password)</label>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <div class="password-wrap" style="flex:1;min-width:240px;">
              <input id="pvCustomTempPw" class="input" type="password" autocomplete="new-password" placeholder="Auto-generated via secure CSPRNG if empty" />
              <button id="btnTogglePvPw" type="button" class="password-toggle-btn">Show</button>
            </div>
            <button id="btnGenPvPw" type="button" class="btn btn-outline btn-sm">Generate Strong</button>
          </div>
        </div>

        <label style="display:flex;align-items:flex-start;gap:10px;background:var(--bg-subtle);border:1px solid var(--border);border-radius:10px;padding:11px 12px;cursor:pointer;font-size:12.5px;">
          <input id="pvConfirmCheck" type="checkbox" style="margin-top:3px;" />
          <span>
            I confirm provisioning this employee account on the active FLMS directory. The employee will be required to rotate their single-use temporary password on first login.
            <br><small style="color:var(--text-muted);">Operation ID: <code id="pvOpIdText">${esc(operationId)}</code></small>
          </span>
        </label>

        <div id="pvErrorBox" class="error-banner hidden" style="margin-top:0;"></div>
        <div id="pvInfoBox" class="info-banner hidden" style="margin-top:0;"></div>

        <div id="pvResultBox" class="once-secret-box hidden"></div>

        <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;">
          <div>
            <button id="btnCheckOpStatus" type="button" class="btn btn-outline btn-sm hidden">Check Operation Status</button>
          </div>
          <div style="display:flex;gap:10px;">
            <button id="btnCancelProv" type="button" class="btn btn-outline">Close</button>
            <button id="btnSubmitProv" type="submit" class="btn btn-primary" disabled>Start Bridge to Provision</button>
          </div>
        </div>
      </form>
      `,
      (modalEl, close) => {
        const card = modalEl.querySelector("#provBridgeCard");
        const titleEl = modalEl.querySelector("#provBridgeTitle");
        const subEl = modalEl.querySelector("#provBridgeSubtitle");
        const guideEl = modalEl.querySelector("#provBridgeGuide");
        const portInput = modalEl.querySelector("#provBridgePort");
        const cmdBox = modalEl.querySelector("#provBridgeCmd");
        const submitBtn = modalEl.querySelector("#btnSubmitProv");
        const statusBtn = modalEl.querySelector("#btnCheckOpStatus");
        const errBox = modalEl.querySelector("#pvErrorBox");
        const infoBox = modalEl.querySelector("#pvInfoBox");
        const resultBox = modalEl.querySelector("#pvResultBox");

        const currentPort = () => {
          const n = Number(portInput?.value);
          return n >= 1024 && n <= 65535 ? n : FLMS_BRIDGE_CONFIG.defaultPort;
        };

        const updateCmdHint = () => {
          const p = currentPort();
          try {
            sessionStorage.setItem("flms_bridge_port", String(p));
          } catch (_) {}
          if (cmdBox) {
            cmdBox.textContent = `gcloud auth application-default login\ncd tools/flms-admin-cli && npm run bridge -- --port=${p}`;
          }
        };

        const checkBridgeHealth = async () => {
          const port = currentPort();
          updateCmdHint();
          card.className = "bridge-status-card offline";
          titleEl.textContent = "Checking Local Admin Bridge...";
          subEl.textContent = `Querying 127.0.0.1:${port}/health`;
          submitBtn.disabled = true;
          submitBtn.textContent = "Checking Bridge...";

          const ctrl = new AbortController();
          const timer = setTimeout(() => ctrl.abort(), FLMS_BRIDGE_CONFIG.healthTimeoutMs);
          try {
            const resp = await fetch(`${getLocalAdminBridgeUrl(port)}/health`, {
  method: "GET",
  mode: "cors",
  cache: "no-store",
  credentials: "omit",
  targetAddressSpace: "loopback"
});
            const data = await resp.json().catch(() => ({}));
            if (!resp.ok || !data?.ok) {
              throw new Error(data?.error || `Bridge health check returned HTTP ${resp.status}`);
            }
            bridgeHealth = {
              checked: true,
              online: true,
              adcReady: Boolean(data.adcReady),
              operatorEmail: data.operatorEmail || null,
              error: data.adcError || null
            };
            if (data.adcReady) {
              card.className = "bridge-status-card online";
              titleEl.textContent = "Local Admin Bridge Connected & Verified";
              subEl.textContent = `Operator ADC: ${data.operatorEmail} · Ready on 127.0.0.1:${port}`;
              guideEl.classList.add("hidden");
              submitBtn.disabled = activeBranches.length === 0;
              submitBtn.textContent = activeBranches.length === 0 ? "Create Active Branch First" : "Provision Employee Account";
            } else {
              card.className = "bridge-status-card error";
              titleEl.textContent = "Bridge Running — Workstation Google ADC Required";
              subEl.textContent = data.adcError || "Run `gcloud auth application-default login` then click Retry Check.";
              guideEl.classList.remove("hidden");
              submitBtn.disabled = true;
              submitBtn.textContent = "Authenticate ADC to Provision";
            }
          } catch (_) {
            bridgeHealth = { checked: true, online: false, adcReady: false, operatorEmail: null, error: "Unreachable" };
            card.className = "bridge-status-card offline";
            titleEl.textContent = "Local Admin Bridge Not Running";
            subEl.textContent = `Cannot reach 127.0.0.1:${port}. Confirm the Bridge is running and allow Apps on device (loopback access) for this site in Chrome Site settings.`;
            guideEl.classList.remove("hidden");
            submitBtn.disabled = true;
            submitBtn.textContent = "Start Bridge to Provision";
          } finally {
            clearTimeout(timer);
          }
        };

        modalEl.querySelector("#btnRetryBridgeHealth")?.addEventListener("click", checkBridgeHealth);
        portInput?.addEventListener("change", checkBridgeHealth);
        modalEl.querySelector("#btnCopyBridgeCmd")?.addEventListener("click", async () => {
          try {
            await navigator.clipboard.writeText(cmdBox.textContent);
            toast("Bridge commands copied.");
          } catch (_) {
            toast("Copy the terminal commands shown above.");
          }
        });

        modalEl.querySelector("#pvLoginId")?.addEventListener("input", (e) => {
          const norm = normalizeLoginId(e.target.value);
          const preview = modalEl.querySelector("#pvLoginPreview");
          if (preview) {
            preview.textContent = norm ? `Auth identity: ${loginIdToSyntheticEmail(norm)}` : "3–48 chars (a–z, 0–9, ., _, -)";
          }
        });

        const pwInput = modalEl.querySelector("#pvCustomTempPw");
        modalEl.querySelector("#btnTogglePvPw")?.addEventListener("click", (e) => {
          const show = pwInput.type === "password";
          pwInput.type = show ? "text" : "password";
          e.target.textContent = show ? "Hide" : "Show";
        });
        modalEl.querySelector("#btnGenPvPw")?.addEventListener("click", () => {
          pwInput.value = generateSecureTempPassword(14);
          pwInput.type = "text";
          modalEl.querySelector("#btnTogglePvPw").textContent = "Hide";
        });

        const clearModalSecrets = () => {
          if (pwInput) pwInput.value = "";
          if (resultBox) resultBox.innerHTML = "";
          close();
        };
        modalEl.querySelector("#btnCancelProv")?.addEventListener("click", clearModalSecrets);

        const queryOpStatus = async () => {
          errBox.classList.add("hidden");
          infoBox.classList.add("hidden");
          const port = currentPort();
          const loginId = normalizeLoginId(modalEl.querySelector("#pvLoginId")?.value);
          const token = await (state.getIdToken ? state.getIdToken(true) : Promise.resolve(""));
          if (!token) {
            errBox.textContent = "Admin session token unavailable. Refresh or sign in again.";
            errBox.classList.remove("hidden");
            return;
          }
          try {
            const resp = await fetch(
              `${getLocalAdminBridgeUrl(port)}/operations/${encodeURIComponent(operationId)}?loginId=${encodeURIComponent(loginId)}`,
              { headers: { Authorization: `Bearer ${token}` }, targetAddressSpace: "loopback" }
            );
            const data = await resp.json().catch(() => ({}));
            if (!resp.ok) throw new Error(data?.error || "Status check failed.");
            if (data.found) {
              infoBox.textContent = `Operation ${operationId}: State = ${data.state}${data.uid ? ` · UID = ${data.uid}` : ""}${data.statusSummary ? ` (${data.statusSummary})` : ""}.`;
              infoBox.classList.remove("hidden");
            } else {
              infoBox.textContent = `Operation ${operationId} has not been created yet. You may safely retry provisioning.`;
              infoBox.classList.remove("hidden");
            }
          } catch (err) {
            errBox.textContent = formatBridgeError(err, "Unable to query operation status.");
            errBox.classList.remove("hidden");
          }
        };
        statusBtn?.addEventListener("click", queryOpStatus);

        modalEl.querySelector("#provForm")?.addEventListener("submit", async (e) => {
          e.preventDefault();
          errBox.classList.add("hidden");
          infoBox.classList.add("hidden");

          if (!bridgeHealth.online || !bridgeHealth.adcReady) {
            await checkBridgeHealth();
            if (!bridgeHealth.online || !bridgeHealth.adcReady) return;
          }

          const normLogin = normalizeLoginId(modalEl.querySelector("#pvLoginId").value);
          const name = modalEl.querySelector("#pvName").value.trim();
          const mobile = modalEl.querySelector("#pvMobile").value.replace(/\D/g, "");
          const role = modalEl.querySelector("#pvRole").value;
          const branchId = modalEl.querySelector("#pvBranch").value;
          const branchObj = activeBranches.find((b) => b.id === branchId);
          const designation = modalEl.querySelector("#pvDesig").value.trim();
          const department = modalEl.querySelector("#pvDept").value.trim() || "Field Sales";
          const reportsTo = modalEl.querySelector("#pvReportsTo").value.trim() || "Branch Manager";
          const contactEmail = modalEl.querySelector("#pvContactEmail").value.trim();
          const monthlyTarget = Number(modalEl.querySelector("#pvLeadTarget").value || 20);
          const monthlyVolumeTarget = Number(modalEl.querySelector("#pvVolTarget").value || 5000000);
          const tempPasswordExpiryHours = Number(modalEl.querySelector("#pvExpiryHours").value || 24);
          const customTempPw = pwInput.value;
          const confirmed = modalEl.querySelector("#pvConfirmCheck").checked;

          if (normLogin.length < 3 || normLogin.length > 48) {
            errBox.textContent = "Login ID must be 3–48 valid characters.";
            errBox.classList.remove("hidden");
            return;
          }
          if (name.length < 2) {
            errBox.textContent = "Employee full name is required (min 2 characters).";
            errBox.classList.remove("hidden");
            return;
          }
          if (mobile.length < 10 || mobile.length > 15) {
            errBox.textContent = "Enter a valid 10–15 digit mobile number.";
            errBox.classList.remove("hidden");
            return;
          }
          if (!branchObj) {
            errBox.textContent = "Select an active Branch.";
            errBox.classList.remove("hidden");
            return;
          }
          if (designation.length < 2) {
            errBox.textContent = "Designation is required.";
            errBox.classList.remove("hidden");
            return;
          }
          if (customTempPw) {
            const pwErr = validatePasswordStrength(customTempPw);
            if (pwErr || customTempPw.length < 10) {
              errBox.textContent = pwErr || "Custom temporary password must be at least 10 characters.";
              errBox.classList.remove("hidden");
              return;
            }
          }
          if (!confirmed) {
            errBox.textContent = "Tick the provisioning confirmation checkbox before proceeding.";
            errBox.classList.remove("hidden");
            return;
          }

          submitBtn.disabled = true;
          submitBtn.textContent = "Provisioning via Local Bridge...";

          const ctrl = new AbortController();
          const timer = setTimeout(() => ctrl.abort(), FLMS_BRIDGE_CONFIG.requestTimeoutMs);
          try {
            const idToken = await (state.getIdToken ? state.getIdToken(true) : Promise.resolve(""));
            if (!idToken) throw Object.assign(new Error("Admin session expired. Sign in again."), { code: "UNAUTHENTICATED" });

            const port = currentPort();
            const resp = await fetch(`${getLocalAdminBridgeUrl(port)}/provision`, {
              method: "POST",
              targetAddressSpace: "loopback",
              headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${idToken}`
              },
              body: JSON.stringify({
                operationId,
                projectId: FLMS_CONFIG.firebaseConfig.projectId,
                databaseId: FLMS_CONFIG.databaseId,
                productionConfirmed: true,
                loginId: normLogin,
                name,
                mobile,
                role,
                designation,
                department,
                branchId: branchObj.id,
                branchName: branchObj.name,
                reportsTo,
                contactEmail,
                monthlyTarget,
                monthlyVolumeTarget,
                tempPassword: customTempPw || "",
                tempPasswordExpiryHours
              }),
              signal: ctrl.signal
            });

            const data = await resp.json().catch(() => ({}));
            if (!resp.ok || !data?.ok) {
              const err = new Error(data?.error || `Provisioning failed (HTTP ${resp.status}).`);
              err.code = data?.code;
              throw err;
            }

            pwInput.value = "";
            resultBox.classList.remove("hidden");
            if (data.alreadyCompleted || !data.tempPassword) {
              resultBox.innerHTML = `
                <strong style="color:var(--brand-purple-dark);">Account Already Provisioned (Operation ${esc(data.operationId)})</strong>
                <div style="font-size:12.5px;margin-top:6px;">Login ID: <code>${esc(data.loginId)}</code> · UID: <code>${esc(data.uid || "")}</code></div>
                <div style="font-size:12px;color:var(--text-secondary);margin-top:6px;">${esc(data.oneTimePasswordNotice || "One-time temporary password was already issued and cannot be viewed again.")}</div>
              `;
            } else {
              resultBox.innerHTML = `
                <strong style="color:var(--brand-purple-dark);">Employee Provisioned Successfully — One-Time Credentials</strong>
                <div style="font-size:12.5px;margin-top:6px;">
                  Login ID: <strong><code>${esc(data.loginId)}</code></strong> · Role: <span class="badge ${esc(data.role)}">${esc(data.role)}</span> · Branch: <strong>${esc(data.branchName)}</strong>
                </div>
                <div class="once-secret-code">
                  <span id="pvOnceSecretVal">${esc(data.tempPassword)}</span>
                  <button id="btnCopyProvSecret" type="button" class="btn btn-orange btn-sm">Copy Credentials</button>
                </div>
                <div style="font-size:11.5px;color:var(--warn-fg);margin-top:8px;">
                  Share this password securely with the employee immediately. It is not stored anywhere and will never be shown again once closed. Expires: ${esc(fmtTs(data.tempPasswordExpiresAtIso))}.
                </div>
              `;
              resultBox.querySelector("#btnCopyProvSecret")?.addEventListener("click", async () => {
                try {
                  await navigator.clipboard.writeText(
                    `FLMS Login ID: ${data.loginId}\nTemporary Password: ${data.tempPassword}\nNote: Change password immediately on first login.`
                  );
                  toast("Login ID & temporary password copied.");
                } catch (_) {
                  toast("Copy the temporary password shown above manually.");
                }
              });
            }
            submitBtn.textContent = "Provisioned";
            toast(`Employee ${data.loginId} provisioned.`);
          } catch (err) {
            statusBtn?.classList.remove("hidden");
            errBox.textContent = formatBridgeError(err, "Employee provisioning failed.");
            errBox.classList.remove("hidden");
            submitBtn.disabled = false;
            submitBtn.textContent = "Retry Provisioning";
          } finally {
            clearTimeout(timer);
          }
        });

        // Chrome loopback permission must be requested through an explicit user action.
        card.className = "bridge-status-card offline";
        titleEl.textContent = "Ready to check Local Admin Bridge";
        subEl.textContent = `Click Retry Check to connect to 127.0.0.1:${currentPort()}. Allow Apps on device if Chrome asks.`;
        guideEl.classList.remove("hidden");
        return () => {
          if (pwInput) pwInput.value = "";
          if (resultBox) resultBox.innerHTML = "";
        };
      }
    );
  });


  // Edit Employee Modal (with Owner-Protected Admin Privilege Governance)
  container.querySelectorAll(".btn-edit-emp").forEach((btn) => {
    btn.addEventListener("click", () => {
      const u = users.find((x) => x.userId === btn.dataset.uid);
      if (!u) return;
      const targetAdminDoc = state.adminsMap?.[u.userId] || null;
      const targetIsOwner = targetAdminDoc?.isOwner === true;
      const targetIsAdmin = Boolean(targetAdminDoc) || u.role === "ADMIN";
      const branchOpts = (state.branches || []).map((b) => `<option value="${esc(b.id)}" ${u.branchId === b.id ? "selected" : ""}>${esc(b.name)}</option>`).join("");
      openModal(
        `Edit Employee — ${u.name}`,
        `
        ${targetIsOwner ? `<div class="warn-banner" style="margin-top:0;margin-bottom:12px;"><strong>Primary Owner Admin Lock:</strong> This account holds <code>isOwner: true</code> in <code>/admins</code> and is protected from role demotion or revocation.</div>` : ""}
        <div class="grid-2" style="gap:12px;">
          <div><label class="field-label">Role</label>
            <select id="edRole" ${targetIsOwner ? "disabled" : ""}>${DEFAULT_ROLES.map((r) => `<option value="${r.roleCode}" ${u.role === r.roleCode ? "selected" : ""}>${r.roleCode} — ${esc(r.displayName)}</option>`).join("")}</select>
          </div>
          <div><label class="field-label">Designation</label><input id="edDesig" class="input" value="${esc(u.designation)}" /></div>
          <div><label class="field-label">Branch</label><select id="edBranch">${branchOpts}</select></div>
          <div><label class="field-label">Area</label><input id="edArea" class="input" value="${esc(u.area || "")}" /></div>
          <div><label class="field-label">Reports To</label><input id="edReportsTo" class="input" value="${esc(u.reportsTo || "")}" /></div>
          <div><label class="field-label">Joining Date</label><input id="edJoinDate" class="input" type="date" value="${esc(u.joiningDate || "")}" /></div>
          <div><label class="field-label">Monthly Lead Target</label><input id="edTarget" class="input" type="number" value="${u.monthlyTarget || 20}" /></div>
          <div><label class="field-label">Monthly Volume Target (₹)</label><input id="edVol" class="input" type="number" value="${u.monthlyVolumeTarget || 5000000}" /></div>
        </div>
        ${
          state.isAdmin
            ? `
          <div style="margin-top:12px;padding:10px 12px;border:1px solid var(--border);border-radius:10px;background:var(--bg-subtle);display:flex;justify-content:space-between;align-items:center;gap:10px;">
            <div>
              <strong style="font-size:13px;">Admin Panel Governance (<code>/admins/${esc(u.userId)}</code>)</strong><br>
              <small style="color:var(--text-muted);">${targetIsOwner ? "Owner Lock active — cannot revoke." : targetIsAdmin ? "Currently granted Super Admin access." : "Standard non-admin access."}</small>
            </div>
            <label style="font-size:12.5px;font-weight:700;display:inline-flex;align-items:center;gap:6px;">
              <input id="edGrantAdmin" type="checkbox" ${targetIsAdmin ? "checked" : ""} ${targetIsOwner || u.userId === state.user.uid ? "disabled" : ""} /> Grant Admin Privilege
            </label>
          </div>`
            : ""
        }
        <div style="margin-top:12px;">
          <label class="field-label">Mandatory Audit Reason *</label>
          <input id="edReason" class="input" placeholder="e.g., Promoted to Branch Manager for Mumbai West" />
        </div>
        <div id="edEmpErr" class="error-banner hidden"></div>
        <div style="margin-top:16px;display:flex;justify-content:flex-end;gap:10px;">
          <button id="btnCancelEmpEdit" type="button" class="btn btn-outline">Cancel</button>
          <button id="btnSaveEmpEdit" type="button" class="btn btn-primary">Save &amp; Log Audit</button>
        </div>
        `,
        (modalEl, close) => {
          modalEl.querySelector("#btnCancelEmpEdit")?.addEventListener("click", close);
          const saveBtn = modalEl.querySelector("#btnSaveEmpEdit");
          const errBox = modalEl.querySelector("#edEmpErr");
          saveBtn?.addEventListener("click", async () => {
            const reason = modalEl.querySelector("#edReason").value.trim();
            if (reason.length < 3) {
              errBox.textContent = "Mandatory audit reason (min 3 chars) is required.";
              errBox.classList.remove("hidden");
              return;
            }
            const grantAdminEl = modalEl.querySelector("#edGrantAdmin");
            const wantsAdmin = state.isAdmin && grantAdminEl ? grantAdminEl.checked : targetIsAdmin;
            const rawRole = modalEl.querySelector("#edRole").value;
            const newRole = targetIsOwner ? "ADMIN" : wantsAdmin && !targetIsAdmin ? "ADMIN" : !wantsAdmin && rawRole === "ADMIN" ? "COO" : rawRole;
            const branchId = modalEl.querySelector("#edBranch").value;
            const branchObj = (state.branches || []).find((b) => b.id === branchId);
            const updates = {
              role: newRole,
              designation: modalEl.querySelector("#edDesig").value.trim() || u.designation,
              branchId: branchObj?.id || u.branchId,
              branchName: branchObj?.name || u.branchName,
              area: modalEl.querySelector("#edArea").value.trim(),
              reportsTo: modalEl.querySelector("#edReportsTo").value.trim() || u.reportsTo,
              joiningDate: modalEl.querySelector("#edJoinDate").value,
              monthlyTarget: Number(modalEl.querySelector("#edTarget").value || 0),
              monthlyVolumeTarget: Number(modalEl.querySelector("#edVol").value || 0),
              updatedBy: state.user.uid,
              updatedAt: serverTimestamp()
            };
            saveBtn.disabled = true;
            saveBtn.textContent = "Saving...";
            try {
              await updateDoc(doc(db, "users", u.userId), updates);
              if (state.isAdmin && !targetIsOwner) {
                if (wantsAdmin && !targetIsAdmin) {
                  await setDoc(doc(db, "admins", u.userId), {
                    uid: u.userId,
                    email: u.email || "",
                    isOwner: false,
                    grantedBy: state.user.uid,
                    createdAt: serverTimestamp()
                  });
                  await writeAuditLog(db, {
                    actorUid: state.user.uid,
                    actorName: state.actorName,
                    targetType: "ADMIN_PRIVILEGE",
                    targetId: u.userId,
                    action: "ADMIN_PRIVILEGE_GRANTED",
                    newValue: { loginId: u.loginId, role: newRole },
                    reason,
                    category: "PERMISSION"
                  });
                  await setDoc(doc(collection(db, "auth_events")), {
                    uid: u.userId,
                    email: u.email || "",
                    portal: "ADMIN_PANEL",
                    outcome: "ADMIN_GRANTED",
                    details: `Admin privilege granted by ${state.actorName}: ${reason}`,
                    createdAt: serverTimestamp()
                  }).catch(() => {});
                } else if (!wantsAdmin && targetIsAdmin && u.userId !== state.user.uid) {
                  await deleteDoc(doc(db, "admins", u.userId));
                  await writeAuditLog(db, {
                    actorUid: state.user.uid,
                    actorName: state.actorName,
                    targetType: "ADMIN_PRIVILEGE",
                    targetId: u.userId,
                    action: "ADMIN_PRIVILEGE_REVOKED",
                    previousValue: { role: u.role },
                    newValue: { role: newRole },
                    reason,
                    category: "PERMISSION"
                  });
                  await setDoc(doc(collection(db, "auth_events")), {
                    uid: u.userId,
                    email: u.email || "",
                    portal: "ADMIN_PANEL",
                    outcome: "ADMIN_REVOKED",
                    details: `Admin privilege revoked by ${state.actorName}: ${reason}`,
                    createdAt: serverTimestamp()
                  }).catch(() => {});
                }
              }
              await writeAuditLog(db, {
                actorUid: state.user.uid,
                actorName: state.actorName,
                targetType: "EMPLOYEE",
                targetId: u.userId,
                action: "PROFILE_UPDATED",
                previousValue: { role: u.role, branchId: u.branchId, monthlyTarget: u.monthlyTarget },
                newValue: { role: newRole, branchId: updates.branchId, monthlyTarget: updates.monthlyTarget },
                reason,
                category: "EMPLOYEE"
              });
              toast(`${u.name} updated successfully.`);
              close();
            } catch (err) {
              errBox.textContent = formatFirebaseError(err, "Failed to save employee update.");
              errBox.classList.remove("hidden");
              saveBtn.disabled = false;
              saveBtn.textContent = "Save & Log Audit";
            }
          });
        }
      );
    });
  });

  // Enable / Disable Employee
  container.querySelectorAll(".btn-toggle-emp").forEach((btn) => {
    btn.addEventListener("click", () => {
      const u = users.find((x) => x.userId === btn.dataset.uid);
      const nextStatus = btn.dataset.next;
      if (!u) return;
      if (state.adminsMap?.[u.userId]?.isOwner === true && nextStatus === "INACTIVE") {
        return toast("Owner lock: Primary Owner Admin cannot be deactivated.");
      }
      if (u.userId === state.user.uid && nextStatus === "INACTIVE") {
        return toast("Safety guard: You cannot deactivate your own active Admin account.");
      }
      openAuditConfirmModal({
        openModal,
        title: `${nextStatus === "INACTIVE" ? "Disable" : "Enable"} Employee — ${u.name}`,
        summaryHtml: nextStatus === "INACTIVE"
          ? `Disabled users are immediately blocked by Firestore Security Rules across Android and Web.`
          : `Restores active access for <strong>${esc(u.name)}</strong> across Android and Web.`,
        defaultReason: nextStatus === "INACTIVE" ? `Suspended access for ${u.employeeId}` : `Restored access for ${u.employeeId}`,
        confirmLabel: `Confirm ${nextStatus}`,
        confirmClass: nextStatus === "INACTIVE" ? "btn-warn" : "btn-success",
        toast,
        onConfirm: async (reason) => {
          await updateDoc(doc(db, "users", u.userId), {
            status: nextStatus,
            updatedBy: state.user.uid,
            updatedAt: serverTimestamp()
          });
          await writeAuditLog(db, {
            actorUid: state.user.uid,
            actorName: state.actorName,
            targetType: "EMPLOYEE",
            targetId: u.userId,
            action: `STATUS_${nextStatus}`,
            previousValue: { status: u.status || "ACTIVE" },
            newValue: { status: nextStatus },
            reason,
            category: "EMPLOYEE"
          });
          toast(`${u.name} marked ${nextStatus}.`);
        }
      });
    });
  });

  // Archive / Restore Employee (soft-delete preserves lead ownership & audit trail)
  container.querySelectorAll(".btn-arch-emp").forEach((btn) => {
    btn.addEventListener("click", () => {
      const u = users.find((x) => x.userId === btn.dataset.uid);
      const arch = btn.dataset.arch === "true";
      if (!u) return;
      if (state.adminsMap?.[u.userId]?.isOwner === true && arch) {
        return toast("Owner lock: Primary Owner Admin cannot be archived.");
      }
      if (u.userId === state.user.uid && arch) {
        return toast("Safety guard: You cannot archive your own active Admin account.");
      }
      const linkedLeads = leads.filter((l) => l.ownerId === u.userId).length;
      openAuditConfirmModal({
        openModal,
        title: `${arch ? "Archive" : "Restore"} Employee — ${u.name}`,
        summaryHtml: arch
          ? `<strong>${esc(u.name)}</strong> currently owns <strong>${linkedLeads}</strong> historical/active leads. Archiving revokes all Firestore access while preserving historical attribution.`
          : `Restores <strong>${esc(u.name)}</strong> to ACTIVE status.`,
        defaultReason: arch ? `Archived employee ${u.employeeId}` : `Restored employee ${u.employeeId}`,
        confirmLabel: arch ? "Archive Employee" : "Restore Employee",
        confirmClass: arch ? "btn-danger" : "btn-success",
        toast,
        onConfirm: async (reason) => {
          await updateDoc(doc(db, "users", u.userId), {
            status: arch ? "ARCHIVED" : "ACTIVE",
            archived: arch,
            archivedBy: arch ? state.user.uid : "",
            updatedBy: state.user.uid,
            ...(arch ? { archivedAt: serverTimestamp() } : {}),
            updatedAt: serverTimestamp()
          });
          await writeAuditLog(db, {
            actorUid: state.user.uid,
            actorName: state.actorName,
            targetType: "EMPLOYEE",
            targetId: u.userId,
            action: arch ? "EMPLOYEE_ARCHIVED" : "EMPLOYEE_RESTORED",
            reason,
            category: "EMPLOYEE"
          });
          toast(`${u.name} ${arch ? "archived" : "restored"}.`);
        }
      });
    });
  });

  container.querySelectorAll(".btn-override-emp").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.permTab = "overrides";
      state.selectedPermUid = btn.dataset.uid;
      state.setSection("permissions");
    });
  });
}

/* ==================== C. ROLE MANAGEMENT ==================== */
export function renderRolesModule(container, state) {
  const users = state.users || [];
  const roles = state.roles.length ? state.roles : DEFAULT_ROLES;

  container.innerHTML = `
    <div class="panel-card">
      <div class="panel-header">
        <div>
          <h3>Enterprise Role Hierarchy</h3>
          <p class="help-text">Standardized corporate hierarchy across Android App, Staff Web App, and Admin Panel.</p>
        </div>
      </div>
      <div class="grid-3">
        ${roles
          .slice()
          .sort((a, b) => (a.rank || 0) - (b.rank || 0))
          .map((r) => {
            const count = users.filter((u) => u.role === r.roleCode && !u.archived).length;
            const perms = state.rolePermissions[r.roleCode]?.permissions || buildDefaultRolePermissions(r.roleCode);
            const allowedCount = Object.values(perms).filter((p) => p?.effect === "ALLOW").length;
            return `
            <div class="kpi-card" style="display:flex;flex-direction:column;justify-content:space-between;gap:10px;">
              <div>
                <div style="display:flex;justify-content:space-between;align-items:center;">
                  <span class="badge ${esc(r.roleCode)}">${esc(r.roleCode)}</span>
                  <span style="font-size:11px;color:var(--text-muted);font-weight:700;">Scope: ${esc(r.defaultScope)}</span>
                </div>
                <h4 style="margin-top:8px;font-size:15px;">${esc(r.displayName)}</h4>
                <p style="font-size:12px;color:var(--text-secondary);margin-top:4px;">${esc(r.description)}</p>
              </div>
              <div style="border-top:1px solid var(--border);padding-top:10px;display:flex;justify-content:space-between;align-items:center;">
                <span style="font-size:12px;font-weight:700;">${count} Staff · ${allowedCount} Perms</span>
                <button class="btn btn-outline btn-sm btn-config-role" data-role="${esc(r.roleCode)}">Configure Matrix</button>
              </div>
            </div>`;
          })
          .join("")}
      </div>
    </div>
  `;

  container.querySelectorAll(".btn-config-role").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.permTab = "role_matrix";
      state.selectedPermRole = btn.dataset.role;
      state.setSection("permissions");
    });
  });
}

/* ==================== D. ADVANCED CENTRALIZED PERMISSION CONTROL CENTER ==================== */
export function renderPermissionsModule(container, state, db, toast, openModal) {
  const canEditPerms = state.isAdmin || can(state, "permissions.manage", "edit").allowed;
  const activeTab = state.permTab || "role_matrix";
  const selectedRole = state.selectedPermRole || "RM";
  const users = state.users || [];
  const branches = (state.branches || []).filter((b) => !b.archived);

  // Employee search by name / EMP ID / role / branch
  const empFilterQ = (state.filters.permEmpSearch || "").toLowerCase();
  const matchedUsers = users.filter(
    (u) =>
      !empFilterQ ||
      (u.name || "").toLowerCase().includes(empFilterQ) ||
      (u.employeeId || "").toLowerCase().includes(empFilterQ) ||
      (u.role || "").toLowerCase().includes(empFilterQ) ||
      (u.branchName || "").toLowerCase().includes(empFilterQ)
  );
  const selectedUid = matchedUsers.some((u) => u.userId === state.selectedPermUid)
    ? state.selectedPermUid
    : matchedUsers[0]?.userId || "";
  const selectedUser = users.find((u) => u.userId === selectedUid);

  const selectedBrPermId = state.selectedBranchPermId || branches[0]?.id || "";
  const selectedBrPermObj = branches.find((b) => b.id === selectedBrPermId);
  const branchPermDoc = state.branchPermissions?.[selectedBrPermId] || { overrides: {} };
  const branchOverrides = branchPermDoc.overrides || {};

  const catalogList = PERMISSION_CATALOG.map((base) => state.catalogMap[base.permKey] || base);
  const modules = ["ALL", ...new Set(catalogList.map((c) => c.module))];

  const searchQ = (state.filters.permSearch || "").toLowerCase();
  const modFilter = state.filters.permModule || "ALL";
  const filteredCatalog = catalogList.filter((item) => {
    const okMod = modFilter === "ALL" || item.module === modFilter;
    const okQ =
      !searchQ ||
      item.permKey.toLowerCase().includes(searchQ) ||
      item.featureName.toLowerCase().includes(searchQ) ||
      item.module.toLowerCase().includes(searchQ) ||
      item.description.toLowerCase().includes(searchQ);
    return okMod && okQ;
  });

  const roleMatrix = state.rolePermissions[selectedRole]?.permissions || buildDefaultRolePermissions(selectedRole);
  const userOverridesDoc = state.allUserPermissions[selectedUid] || { overrides: {}, branchAccessIds: [] };
  const userOverrides = userOverridesDoc.overrides || {};
  const userBaseRoleMatrix = selectedUser
    ? state.rolePermissions[selectedUser.role]?.permissions || buildDefaultRolePermissions(selectedUser.role)
    : {};

  container.innerHTML = `
    <div class="panel-card">
      <div class="panel-header">
        <div>
          <h3>Advanced Permission Control Center</h3>
          <p class="help-text">
            Granular Role, Individual Employee, Branch, and Global Feature Kill-Switch controls. Rules precedence: Kill-Switch &gt; Admin &gt; Employee Override &gt; Branch Override &gt; Role Matrix.
          </p>
        </div>
      </div>

      <div class="subtabs">
        <button class="subtab-btn ${activeTab === "role_hierarchy" ? "active" : ""}" data-ptab="role_hierarchy">Role Hierarchy</button>
        <button class="subtab-btn ${activeTab === "role_matrix" ? "active" : ""}" data-ptab="role_matrix">Role Matrix</button>
        <button class="subtab-btn ${activeTab === "overrides" ? "active" : ""}" data-ptab="overrides">Employee Overrides</button>
        <button class="subtab-btn ${activeTab === "branch_overrides" ? "active" : ""}" data-ptab="branch_overrides">Branch Overrides</button>
        <button class="subtab-btn ${activeTab === "ui_fields" ? "active" : ""}" data-ptab="ui_fields">Page &amp; Field Configs</button>
        <button class="subtab-btn ${activeTab === "killswitch" ? "active" : ""}" data-ptab="killswitch">Feature Kill-Switches</button>
        <button class="subtab-btn ${activeTab === "history" ? "active" : ""}" data-ptab="history">Precedence &amp; Audit</button>
      </div>

      ${
        activeTab === "role_hierarchy"
          ? `
        <div class="grid-3">
          ${(state.roles.length ? state.roles : DEFAULT_ROLES)
            .slice()
            .sort((a, b) => (a.rank || 0) - (b.rank || 0))
            .map((r) => {
              const count = users.filter((u) => u.role === r.roleCode && !u.archived).length;
              const perms = state.rolePermissions[r.roleCode]?.permissions || buildDefaultRolePermissions(r.roleCode);
              const allowedCount = Object.values(perms).filter((p) => p?.effect === "ALLOW").length;
              return `
              <div class="kpi-card" style="display:flex;flex-direction:column;justify-content:space-between;gap:10px;">
                <div>
                  <div style="display:flex;justify-content:space-between;align-items:center;">
                    <span class="badge ${esc(r.roleCode)}">${esc(r.roleCode)}</span>
                    <span style="font-size:11px;color:var(--text-muted);font-weight:700;">Scope: ${esc(r.defaultScope)}</span>
                  </div>
                  <h4 style="margin-top:8px;font-size:15px;">${esc(r.displayName)}</h4>
                  <p style="font-size:12px;color:var(--text-secondary);margin-top:4px;">${esc(r.description)}</p>
                </div>
                <div style="border-top:1px solid var(--border);padding-top:10px;display:flex;justify-content:space-between;align-items:center;">
                  <span style="font-size:12px;font-weight:700;">${count} Staff · ${allowedCount} Perms</span>
                  <button class="btn btn-outline btn-sm btn-config-role-inline" data-role="${esc(r.roleCode)}">Configure Matrix</button>
                </div>
              </div>`;
            })
            .join("")}
        </div>`
          : activeTab === "ui_fields"
          ? renderFieldConfigPanelHtml(state, canEditPerms)
          : activeTab === "role_matrix"
          ? `
        <div class="toolbar">
          <select id="permRoleSelect">
            ${DEFAULT_ROLES.map((r) => `<option value="${r.roleCode}" ${selectedRole === r.roleCode ? "selected" : ""}>Role: ${r.roleCode} — ${esc(r.displayName)}</option>`).join("")}
          </select>
          <input id="permSearchInput" class="input" placeholder="Search module, feature, or permKey..." value="${esc(state.filters.permSearch || "")}" />
          <select id="permModuleSelect">
            ${modules.map((m) => `<option value="${esc(m)}" ${modFilter === m ? "selected" : ""}>Module: ${esc(m)}</option>`).join("")}
          </select>
          ${canEditPerms ? `<button id="btnBulkAllowSelected" class="btn btn-primary btn-sm">Bulk Allow Checked</button>` : ""}
          ${canEditPerms ? `<button id="btnBulkDenySelected" class="btn btn-danger btn-sm">Bulk Deny Checked</button>` : ""}
        </div>

        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th><input type="checkbox" id="chkAllPerms" /></th>
                <th>Module / Feature</th>
                <th>Unique Key</th>
                <th>Effect</th>
                <th>Granular Actions</th>
                <th>Scope</th>
                <th>Last Modified</th>
                <th>Save</th>
              </tr>
            </thead>
            <tbody>
              ${filteredCatalog
                .map((item) => {
                  const entry = roleMatrix[item.permKey] || { effect: "DENY", actions: {}, scope: item.defaultScope };
                  const isKillSwitched = item.featureEnabled === false;
                  return `
                  <tr data-pkey="${esc(item.permKey)}">
                    <td><input type="checkbox" class="chk-perm-row" value="${esc(item.permKey)}" /></td>
                    <td>
                      <span class="badge INFO">${esc(item.module)}</span>
                      ${isKillSwitched ? `<span class="badge REJECTED">KILLED</span>` : ""}
                      <div style="font-weight:700;margin-top:4px;">${esc(item.featureName)}</div>
                      <small style="color:var(--text-muted);">${esc(item.description)}</small>
                    </td>
                    <td><code>${esc(item.permKey)}</code></td>
                    <td>
                      <select class="perm-effect-sel" ${!canEditPerms ? "disabled" : ""}>
                        <option value="ALLOW" ${entry.effect === "ALLOW" ? "selected" : ""}>ALLOW</option>
                        <option value="DENY" ${entry.effect !== "ALLOW" ? "selected" : ""}>DENY</option>
                      </select>
                    </td>
                    <td>
                      <div style="display:flex;flex-wrap:wrap;gap:6px;max-width:290px;">
                        ${ALL_ACTIONS.filter((a) => item.supportedActions.includes(a))
                          .map(
                            (act) => `
                          <label style="font-size:11px;display:inline-flex;align-items:center;gap:3px;background:var(--bg-subtle);padding:3px 6px;border-radius:6px;border:1px solid var(--border);">
                            <input type="checkbox" class="perm-act-chk" data-act="${act}" ${entry.actions?.[act] ? "checked" : ""} ${!canEditPerms ? "disabled" : ""} /> ${act}
                          </label>`
                          )
                          .join("")}
                      </div>
                    </td>
                    <td>
                      <select class="perm-scope-sel" ${!canEditPerms ? "disabled" : ""}>
                        ${["OWN", "BRANCH", "GLOBAL"].map((sc) => `<option value="${sc}" ${(entry.scope || item.defaultScope) === sc ? "selected" : ""}>${sc}</option>`).join("")}
                      </select>
                    </td>
                    <td><small style="color:var(--text-muted);">${fmtTs(state.rolePermissions[selectedRole]?.updatedAt)}<br>${esc(state.rolePermissions[selectedRole]?.updatedBy || "Default")}</small></td>
                    <td>
                      ${canEditPerms ? `<button class="btn btn-primary btn-sm btn-save-role-perm" data-pkey="${esc(item.permKey)}">Save</button>` : "—"}
                    </td>
                  </tr>`;
                })
                .join("")}
            </tbody>
          </table>
        </div>
      `
          : activeTab === "overrides"
          ? `
        <div class="toolbar">
          <input id="permEmpSearch" class="input" placeholder="Filter employee by name, EMP ID, role, branch..." value="${esc(state.filters.permEmpSearch || "")}" />
          <select id="permEmpSelect">
            ${matchedUsers.map((u) => `<option value="${esc(u.userId)}" ${selectedUid === u.userId ? "selected" : ""}>${esc(u.name)} (${esc(u.employeeId)} · ${esc(u.role)} · ${esc(u.branchName)})</option>`).join("")}
          </select>
          <input id="permSearchInput" class="input" placeholder="Search feature or permKey..." value="${esc(state.filters.permSearch || "")}" />
        </div>
        ${
          selectedUser
            ? `
          <div class="table-wrap">
            <table>
              <thead>
                <tr><th>Feature / Key</th><th>Role Default (${esc(selectedUser.role)})</th><th>Override Status</th><th>Override Effect &amp; Scope</th><th>Actions</th><th>Save / Reset</th></tr>
              </thead>
              <tbody>
                ${filteredCatalog
                  .map((item) => {
                    const roleDef = userBaseRoleMatrix[item.permKey] || { effect: "DENY", actions: {}, scope: "OWN" };
                    const ov = userOverrides[item.permKey];
                    const cur = ov || roleDef;
                    return `
                    <tr data-pkey="${esc(item.permKey)}">
                      <td><strong>${esc(item.featureName)}</strong><br><code>${esc(item.permKey)}</code></td>
                      <td><span class="badge ${esc(roleDef.effect)}">${esc(roleDef.effect)}</span> (${esc(roleDef.scope)})</td>
                      <td>${ov ? `<span class="badge OVERRIDE">OVERRIDE</span>` : `<span style="color:var(--text-muted);font-size:12px;">Inherited</span>`}</td>
                      <td>
                        <div style="display:flex;gap:6px;">
                          <select class="ov-effect-sel" ${!canEditPerms ? "disabled" : ""}>
                            <option value="ALLOW" ${cur.effect === "ALLOW" ? "selected" : ""}>ALLOW</option>
                            <option value="DENY" ${cur.effect !== "ALLOW" ? "selected" : ""}>DENY</option>
                          </select>
                          <select class="ov-scope-sel" ${!canEditPerms ? "disabled" : ""}>
                            ${["OWN", "BRANCH", "GLOBAL"].map((sc) => `<option value="${sc}" ${(cur.scope || "OWN") === sc ? "selected" : ""}>${sc}</option>`).join("")}
                          </select>
                        </div>
                      </td>
                      <td>
                        <div style="display:flex;flex-wrap:wrap;gap:5px;">
                          ${ALL_ACTIONS.filter((a) => item.supportedActions.includes(a))
                            .map(
                              (act) => `
                            <label style="font-size:11px;display:inline-flex;align-items:center;gap:3px;">
                              <input type="checkbox" class="ov-act-chk" data-act="${act}" ${cur.actions?.[act] ? "checked" : ""} ${!canEditPerms ? "disabled" : ""} /> ${act}
                            </label>`
                            )
                            .join("")}
                        </div>
                      </td>
                      <td style="white-space:nowrap;">
                        ${
                          canEditPerms
                            ? `
                          <button class="btn btn-primary btn-sm btn-save-ov" data-pkey="${esc(item.permKey)}">Override</button>
                          ${ov ? `<button class="btn btn-outline btn-sm btn-clear-ov" data-pkey="${esc(item.permKey)}">Reset</button>` : ""}
                        `
                            : "—"
                        }
                      </td>
                    </tr>`;
                  })
                  .join("")}
              </tbody>
            </table>
          </div>
        `
            : `<div class="empty-state">No employees match your filter.</div>`
        }
      `
          : activeTab === "branch_overrides"
          ? `
        <div class="toolbar">
          <select id="permBrSelect">
            ${branches.map((b) => `<option value="${esc(b.id)}" ${selectedBrPermId === b.id ? "selected" : ""}>Branch: ${esc(b.name)} (${esc(b.code)})</option>`).join("")}
          </select>
          <input id="permSearchInput" class="input" placeholder="Search feature or permKey..." value="${esc(state.filters.permSearch || "")}" />
        </div>
        ${
          selectedBrPermObj
            ? `
          <div class="table-wrap">
            <table>
              <thead><tr><th>Feature / Key</th><th>Branch Override Status</th><th>Effect &amp; Scope</th><th>Actions</th><th>Save / Reset</th></tr></thead>
              <tbody>
                ${filteredCatalog
                  .map((item) => {
                    const bov = branchOverrides[item.permKey];
                    const cur = bov || { effect: "ALLOW", scope: item.defaultScope, actions: {} };
                    return `
                    <tr data-pkey="${esc(item.permKey)}">
                      <td><strong>${esc(item.featureName)}</strong><br><code>${esc(item.permKey)}</code></td>
                      <td>${bov ? `<span class="badge OVERRIDE">BRANCH OVERRIDE</span>` : `<span style="color:var(--text-muted);font-size:12px;">Default Role Rules</span>`}</td>
                      <td>
                        <div style="display:flex;gap:6px;">
                          <select class="bov-effect-sel" ${!canEditPerms ? "disabled" : ""}>
                            <option value="ALLOW" ${cur.effect === "ALLOW" ? "selected" : ""}>ALLOW</option>
                            <option value="DENY" ${cur.effect !== "ALLOW" ? "selected" : ""}>DENY</option>
                          </select>
                          <select class="bov-scope-sel" ${!canEditPerms ? "disabled" : ""}>
                            ${["OWN", "BRANCH", "GLOBAL"].map((sc) => `<option value="${sc}" ${(cur.scope || "BRANCH") === sc ? "selected" : ""}>${sc}</option>`).join("")}
                          </select>
                        </div>
                      </td>
                      <td>
                        <div style="display:flex;flex-wrap:wrap;gap:5px;">
                          ${ALL_ACTIONS.filter((a) => item.supportedActions.includes(a))
                            .map(
                              (act) => `
                            <label style="font-size:11px;display:inline-flex;align-items:center;gap:3px;">
                              <input type="checkbox" class="bov-act-chk" data-act="${act}" ${bov ? (cur.actions?.[act] ? "checked" : "") : "checked"} ${!canEditPerms ? "disabled" : ""} /> ${act}
                            </label>`
                            )
                            .join("")}
                        </div>
                      </td>
                      <td style="white-space:nowrap;">
                        ${
                          canEditPerms
                            ? `
                          <button class="btn btn-primary btn-sm btn-save-bov" data-pkey="${esc(item.permKey)}">Apply Branch Rule</button>
                          ${bov ? `<button class="btn btn-outline btn-sm btn-clear-bov" data-pkey="${esc(item.permKey)}">Reset</button>` : ""}
                        `
                            : "—"
                        }
                      </td>
                    </tr>`;
                  })
                  .join("")}
              </tbody>
            </table>
          </div>
        `
            : `<div class="empty-state">No branches configured.</div>`
        }
      `
          : activeTab === "killswitch"
          ? `
        <div class="table-wrap">
          <table>
            <thead><tr><th>Module</th><th>Feature Name</th><th>permKey</th><th>Global Status</th><th>Toggle Kill-Switch</th></tr></thead>
            <tbody>
              ${filteredCatalog
                .map((item) => {
                  const enabled = item.featureEnabled !== false;
                  return `
                  <tr>
                    <td><span class="badge INFO">${esc(item.module)}</span></td>
                    <td><strong>${esc(item.featureName)}</strong><br><small style="color:var(--text-muted);">${esc(item.description)}</small></td>
                    <td><code>${esc(item.permKey)}</code></td>
                    <td><span class="badge ${enabled ? "ACTIVE" : "REJECTED"}">${enabled ? "ENABLED" : "DISABLED GLOBALLY"}</span></td>
                    <td>
                      ${
                        canEditPerms && item.permKey !== "permissions.manage"
                          ? `<button class="btn ${enabled ? "btn-danger" : "btn-success"} btn-sm btn-kill-toggle" data-pkey="${esc(item.permKey)}" data-next="${!enabled}">${enabled ? "Disable Globally" : "Re-Enable"}</button>`
                          : `<span style="font-size:11px;color:var(--text-muted);">Protected</span>`
                      }
                    </td>
                  </tr>`;
                })
                .join("")}
            </tbody>
          </table>
        </div>
      `
          : `
        <div class="info-banner" style="margin-top:0;margin-bottom:14px;">
          <strong>Effective Permission Resolution Precedence:</strong><br>
          1. Global Feature Kill-Switch (<code>permission_catalog/{key}.featureEnabled</code>) &rarr;
          2. Super Admin Flag (<code>/admins/{uid}</code>) &rarr;
          3. Employee Override (<code>/user_permissions/{uid}</code>) &rarr;
          4. Branch Override (<code>/branch_permissions/{branchId}</code>) &rarr;
          5. Role Matrix (<code>/role_permissions/{role}</code>) &rarr;
          6. System Fallback. Server-side <code>firestore.rules</code> remains authoritative.
        </div>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Timestamp</th><th>Admin Actor</th><th>Action</th><th>Target</th><th>Reason</th></tr></thead>
            <tbody>
              ${
                (state.auditLogs || [])
                  .filter((l) => l.category === "PERMISSION")
                  .map(
                    (l) => `
                <tr>
                  <td>${fmtTs(l.createdAt)}</td>
                  <td><strong>${esc(l.actorName)}</strong></td>
                  <td><span class="badge ADMIN">${esc(l.action)}</span></td>
                  <td><code>${esc(l.targetType)}:${esc(l.targetId)}</code></td>
                  <td>${esc(l.reason)}</td>
                </tr>`
                  )
                  .join("") || `<tr><td colspan="5"><div class="empty-state">No permission change history recorded yet.</div></td></tr>`
              }
            </tbody>
          </table>
        </div>
      `
      }
    </div>
  `;

  container.querySelectorAll("[data-ptab]").forEach((b) => {
    b.addEventListener("click", () => {
      state.permTab = b.dataset.ptab;
      renderPermissionsModule(container, state, db, toast, openModal);
    });
  });
  container.querySelectorAll(".btn-config-role-inline").forEach((b) => {
    b.addEventListener("click", () => {
      state.selectedPermRole = b.dataset.role;
      state.permTab = "role_matrix";
      renderPermissionsModule(container, state, db, toast, openModal);
    });
  });
  if (activeTab === "ui_fields") {
    bindFieldConfigHandlers(container, state, db, toast, openModal, () => {
      renderPermissionsModule(container, state, db, toast, openModal);
    });
  }
  container.querySelector("#permRoleSelect")?.addEventListener("change", (e) => {
    state.selectedPermRole = e.target.value;
    renderPermissionsModule(container, state, db, toast, openModal);
  });
  container.querySelector("#permEmpSearch")?.addEventListener("input", (e) => {
    state.filters.permEmpSearch = e.target.value;
    renderPermissionsModule(container, state, db, toast, openModal);
  });
  container.querySelector("#permEmpSelect")?.addEventListener("change", (e) => {
    state.selectedPermUid = e.target.value;
    renderPermissionsModule(container, state, db, toast, openModal);
  });
  container.querySelector("#permBrSelect")?.addEventListener("change", (e) => {
    state.selectedBranchPermId = e.target.value;
    renderPermissionsModule(container, state, db, toast, openModal);
  });
  container.querySelector("#permSearchInput")?.addEventListener("input", (e) => {
    state.filters.permSearch = e.target.value;
    renderPermissionsModule(container, state, db, toast, openModal);
  });
  container.querySelector("#permModuleSelect")?.addEventListener("change", (e) => {
    state.filters.permModule = e.target.value;
    renderPermissionsModule(container, state, db, toast, openModal);
  });
  container.querySelector("#chkAllPerms")?.addEventListener("change", (e) => {
    container.querySelectorAll(".chk-perm-row").forEach((c) => { c.checked = e.target.checked; });
  });

  // Save single role permission row
  container.querySelectorAll(".btn-save-role-perm").forEach((btn) => {
    btn.addEventListener("click", () => {
      const pkey = btn.dataset.pkey;
      const row = btn.closest("tr");
      const effect = row.querySelector(".perm-effect-sel").value;
      const scope = row.querySelector(".perm-scope-sel").value;
      const actions = {};
      for (const act of ALL_ACTIONS) actions[act] = false;
      row.querySelectorAll(".perm-act-chk").forEach((chk) => { actions[chk.dataset.act] = chk.checked; });

      openAuditConfirmModal({
        openModal,
        title: `Update Role Permission — ${selectedRole} : ${pkey}`,
        summaryHtml: `Role <strong>${esc(selectedRole)}</strong> &rarr; <code>${esc(pkey)}</code> will become <strong>${esc(effect)}</strong> (Scope: <strong>${esc(scope)}</strong>).`,
        defaultReason: `Updated ${selectedRole} ${pkey} to ${effect} (${scope})`,
        confirmLabel: "Save Role Permission",
        toast,
        onConfirm: async (reason) => {
          const nextPerms = { ...roleMatrix, [pkey]: { effect, actions, scope } };
          await setDoc(doc(db, "role_permissions", selectedRole), {
            roleCode: selectedRole,
            permissions: nextPerms,
            updatedAt: serverTimestamp(),
            updatedBy: state.actorName
          });
          await writeAuditLog(db, {
            actorUid: state.user.uid,
            actorName: state.actorName,
            targetType: "ROLE_PERMISSION",
            targetId: `${selectedRole}:${pkey}`,
            action: `ROLE_PERM_${effect}`,
            previousValue: roleMatrix[pkey] || {},
            newValue: { effect, scope, actions },
            reason,
            category: "PERMISSION"
          });
          toast(`Saved ${selectedRole} permission for ${pkey}.`);
        }
      });
    });
  });

  // Bulk apply role permissions
  const handleBulkRolePerm = (effect) => {
    const checked = Array.from(container.querySelectorAll(".chk-perm-row:checked")).map((c) => c.value);
    if (!checked.length) return toast("Select at least one permission checkbox first.");
    openAuditConfirmModal({
      openModal,
      title: `Bulk ${effect} ${checked.length} Permission(s) — ${selectedRole}`,
      summaryHtml: `Updates <strong>${checked.length}</strong> permissions on role <strong>${esc(selectedRole)}</strong> to <strong>${effect}</strong>.`,
      defaultReason: `Bulk ${effect} on ${selectedRole}`,
      confirmLabel: `Confirm Bulk ${effect}`,
      confirmClass: effect === "DENY" ? "btn-danger" : "btn-primary",
      toast,
      onConfirm: async (reason) => {
        const nextPerms = { ...roleMatrix };
        for (const pkey of checked) {
          const cat = catalogList.find((c) => c.permKey === pkey);
          const actions = {};
          for (const a of ALL_ACTIONS) {
            actions[a] = effect === "ALLOW" && (cat?.supportedActions || ["view"]).includes(a);
          }
          nextPerms[pkey] = { effect, actions, scope: nextPerms[pkey]?.scope || cat?.defaultScope || "OWN" };
        }
        await setDoc(doc(db, "role_permissions", selectedRole), {
          roleCode: selectedRole,
          permissions: nextPerms,
          updatedAt: serverTimestamp(),
          updatedBy: state.actorName
        });
        await writeAuditLog(db, {
          actorUid: state.user.uid,
          actorName: state.actorName,
          targetType: "ROLE_PERMISSION_BULK",
          targetId: selectedRole,
          action: `BULK_${effect}`,
          newValue: { permKeys: checked },
          reason,
          category: "PERMISSION"
        });
        toast(`Bulk ${effect} applied to ${checked.length} features for ${selectedRole}.`);
      }
    });
  };
  container.querySelector("#btnBulkAllowSelected")?.addEventListener("click", () => handleBulkRolePerm("ALLOW"));
  container.querySelector("#btnBulkDenySelected")?.addEventListener("click", () => handleBulkRolePerm("DENY"));

  // Employee override save / reset
  container.querySelectorAll(".btn-save-ov").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (!selectedUser) return;
      const pkey = btn.dataset.pkey;
      const row = btn.closest("tr");
      const effect = row.querySelector(".ov-effect-sel").value;
      const scope = row.querySelector(".ov-scope-sel").value;
      const actions = {};
      for (const act of ALL_ACTIONS) actions[act] = false;
      row.querySelectorAll(".ov-act-chk").forEach((chk) => { actions[chk.dataset.act] = chk.checked; });

      openAuditConfirmModal({
        openModal,
        title: `Save Employee Override — ${selectedUser.name}`,
        summaryHtml: `Overrides <code>${esc(pkey)}</code> for <strong>${esc(selectedUser.name)}</strong> (${esc(selectedUser.employeeId)}) to <strong>${esc(effect)} (${esc(scope)})</strong>.`,
        defaultReason: `Employee override: ${effect} ${pkey}`,
        confirmLabel: "Save Override",
        toast,
        onConfirm: async (reason) => {
          const nextOverrides = { ...userOverrides, [pkey]: { effect, actions, scope, reason } };
          await setDoc(doc(db, "user_permissions", selectedUser.userId), {
            userId: selectedUser.userId,
            overrides: nextOverrides,
            branchAccessIds: userOverridesDoc.branchAccessIds || [],
            updatedAt: serverTimestamp(),
            updatedBy: state.actorName
          });
          await writeAuditLog(db, {
            actorUid: state.user.uid,
            actorName: state.actorName,
            targetType: "USER_OVERRIDE",
            targetId: `${selectedUser.userId}:${pkey}`,
            action: `OVERRIDE_${effect}`,
            newValue: { effect, scope, actions },
            reason,
            category: "PERMISSION"
          });
          toast(`Override saved for ${selectedUser.name}.`);
        }
      });
    });
  });

  container.querySelectorAll(".btn-clear-ov").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (!selectedUser) return;
      const pkey = btn.dataset.pkey;
      try {
        const nextOverrides = { ...userOverrides };
        delete nextOverrides[pkey];
        await setDoc(doc(db, "user_permissions", selectedUser.userId), {
          userId: selectedUser.userId,
          overrides: nextOverrides,
          branchAccessIds: userOverridesDoc.branchAccessIds || [],
          updatedAt: serverTimestamp(),
          updatedBy: state.actorName
        });
        await writeAuditLog(db, {
          actorUid: state.user.uid,
          actorName: state.actorName,
          targetType: "USER_OVERRIDE",
          targetId: `${selectedUser.userId}:${pkey}`,
          action: "OVERRIDE_CLEARED",
          reason: `Reset ${pkey} override back to ${selectedUser.role} default`,
          category: "PERMISSION"
        });
        toast(`Override removed; inherited ${selectedUser.role} default restored.`);
      } catch (err) {
        toast(formatFirebaseError(err, "Failed to clear override."));
      }
    });
  });

  // Branch Override save / reset
  container.querySelectorAll(".btn-save-bov").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (!selectedBrPermObj) return;
      const pkey = btn.dataset.pkey;
      const row = btn.closest("tr");
      const effect = row.querySelector(".bov-effect-sel").value;
      const scope = row.querySelector(".bov-scope-sel").value;
      const actions = {};
      for (const act of ALL_ACTIONS) actions[act] = false;
      row.querySelectorAll(".bov-act-chk").forEach((chk) => { actions[chk.dataset.act] = chk.checked; });

      openAuditConfirmModal({
        openModal,
        title: `Save Branch Override — ${selectedBrPermObj.name}`,
        summaryHtml: `Applies branch-level override for <code>${esc(pkey)}</code> across <strong>${esc(selectedBrPermObj.name)}</strong>.`,
        defaultReason: `Branch override: ${effect} ${pkey} for ${selectedBrPermObj.code}`,
        confirmLabel: "Save Branch Override",
        toast,
        onConfirm: async (reason) => {
          const nextOverrides = { ...branchOverrides, [pkey]: { effect, actions, scope, reason } };
          await setDoc(doc(db, "branch_permissions", selectedBrPermObj.id), {
            branchId: selectedBrPermObj.id,
            overrides: nextOverrides,
            updatedAt: serverTimestamp(),
            updatedBy: state.actorName
          });
          await writeAuditLog(db, {
            actorUid: state.user.uid,
            actorName: state.actorName,
            targetType: "BRANCH_OVERRIDE",
            targetId: `${selectedBrPermObj.id}:${pkey}`,
            action: `BRANCH_OVERRIDE_${effect}`,
            newValue: { effect, scope, actions },
            reason,
            category: "PERMISSION"
          });
          toast(`Branch override saved for ${selectedBrPermObj.name}.`);
        }
      });
    });
  });

  container.querySelectorAll(".btn-clear-bov").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (!selectedBrPermObj) return;
      const pkey = btn.dataset.pkey;
      try {
        const nextOverrides = { ...branchOverrides };
        delete nextOverrides[pkey];
        await setDoc(doc(db, "branch_permissions", selectedBrPermObj.id), {
          branchId: selectedBrPermObj.id,
          overrides: nextOverrides,
          updatedAt: serverTimestamp(),
          updatedBy: state.actorName
        });
        await writeAuditLog(db, {
          actorUid: state.user.uid,
          actorName: state.actorName,
          targetType: "BRANCH_OVERRIDE",
          targetId: `${selectedBrPermObj.id}:${pkey}`,
          action: "BRANCH_OVERRIDE_CLEARED",
          reason: `Cleared branch override ${pkey} on ${selectedBrPermObj.code}`,
          category: "PERMISSION"
        });
        toast("Branch override cleared.");
      } catch (err) {
        toast(formatFirebaseError(err, "Failed to reset branch override."));
      }
    });
  });

  // Feature Kill-Switch
  container.querySelectorAll(".btn-kill-toggle").forEach((btn) => {
    btn.addEventListener("click", () => {
      const pkey = btn.dataset.pkey;
      const nextEnabled = btn.dataset.next === "true";
      const cat = catalogList.find((c) => c.permKey === pkey);
      openAuditConfirmModal({
        openModal,
        title: `${nextEnabled ? "Re-Enable" : "Disable Globally"} Feature — ${pkey}`,
        summaryHtml: nextEnabled
          ? `Re-enables <strong>${esc(cat?.featureName || pkey)}</strong> across all portals and mobile apps.`
          : `<strong>EMERGENCY KILL-SWITCH:</strong> Immediately disables <strong>${esc(cat?.featureName || pkey)}</strong> for all non-Admin users across Web &amp; Android.`,
        defaultReason: `${nextEnabled ? "Re-enabled" : "Emergency kill-switch disabled"} ${pkey}`,
        confirmLabel: nextEnabled ? "Re-Enable Feature" : "Disable Globally",
        confirmClass: nextEnabled ? "btn-success" : "btn-danger",
        toast,
        onConfirm: async (reason) => {
          await setDoc(doc(db, "permission_catalog", pkey), {
            ...cat,
            featureEnabled: nextEnabled,
            updatedAt: serverTimestamp(),
            updatedBy: state.actorName
          });
          await writeAuditLog(db, {
            actorUid: state.user.uid,
            actorName: state.actorName,
            targetType: "FEATURE_KILLSWITCH",
            targetId: pkey,
            action: nextEnabled ? "FEATURE_ENABLED" : "FEATURE_DISABLED",
            previousValue: { featureEnabled: !nextEnabled },
            newValue: { featureEnabled: nextEnabled },
            reason,
            category: "PERMISSION"
          });
          toast(`${pkey} is now ${nextEnabled ? "ENABLED" : "DISABLED GLOBALLY"}.`);
        }
      });
    });
  });
}

/* ==================== E. LEAD MANAGEMENT ADMIN ==================== */
export function renderLeadsAdminModule(container, state, db, toast, openModal) {
  const leads = state.leads || [];
  const users = state.users || [];
  const branches = (state.branches || []).filter((b) => !b.archived);
  const canReassign = can(state, "leads.reassign", "edit").allowed;
  const canEdit = can(state, "leads.edit", "edit").allowed;
  const canUnmask = can(state, "kyc.pan_unmask", "view").allowed;

  const q = (state.filters.leadSearch || "").toLowerCase();
  const stFilter = state.filters.leadStatus || "ALL";
  const brFilter = state.filters.leadBranch || "ALL";
  const overdueOnly = Boolean(state.filters.overdueOnly);
  const nowMs = Date.now();

  const filtered = leads.filter((l) => {
    const normSt = normalizeLeadStatus(l.status);
    const okSt = stFilter === "ALL" || normSt === stFilter;
    const okBr = brFilter === "ALL" || l.branchId === brFilter;
    const followMs = l.nextFollowUpAt?.seconds ? l.nextFollowUpAt.seconds * 1000 : 0;
    const isOverdue = followMs > 0 && followMs < nowMs && !["APPROVED", "REJECTED"].includes(normSt);
    const okOv = !overdueOnly || isOverdue;
    const okQ =
      !q ||
      (l.customerName || "").toLowerCase().includes(q) ||
      (l.leadNumber || "").toLowerCase().includes(q) ||
      (l.ownerName || "").toLowerCase().includes(q) ||
      (l.mobile || "").toLowerCase().includes(q);
    return okSt && okBr && okOv && okQ;
  });

  container.innerHTML = `
    <div class="panel-card">
      <div class="panel-header">
        <div>
          <h3>Lead Administration &amp; Pipeline Monitor (${filtered.length})</h3>
          <p class="help-text">Scope: ${esc(can(state, "leads.view", "view").scope)} · Standardized 4-Status Pipeline (Open, Pending, Approved, Rejected).</p>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <button id="btnLeadMigPreview" class="btn btn-outline btn-sm">Lead Status Migration Preview</button>
          ${canReassign ? `<button id="btnBulkReassign" class="btn btn-primary btn-sm">Bulk Reassign (${state.selectedLeadIds.size})</button>` : ""}
          ${canEdit ? `<button id="btnBulkReject" class="btn btn-danger btn-sm">Bulk Reject (${state.selectedLeadIds.size})</button>` : ""}
          <button id="btnExportLeadsCsv" class="btn btn-outline btn-sm">Export CSV</button>
        </div>
      </div>

      <div class="toolbar">
        <input id="ldSearch" class="input" placeholder="Search customer, lead #, mobile, owner..." value="${esc(state.filters.leadSearch || "")}" />
        <select id="ldStatus">
          <option value="ALL">All Statuses</option>
          ${FLMS_CONFIG.pipelineStages.map((s) => `<option value="${s}" ${stFilter === s ? "selected" : ""}>${esc(formatLeadStatusLabel(s))}</option>`).join("")}
        </select>
        <select id="ldBranch">
          <option value="ALL">All Authorized Branches</option>
          ${branches.map((b) => `<option value="${esc(b.id)}" ${brFilter === b.id ? "selected" : ""}>${esc(b.name)}</option>`).join("")}
        </select>
        <label style="font-size:12.5px;font-weight:700;display:inline-flex;align-items:center;gap:6px;">
          <input type="checkbox" id="ldOverdueChk" ${overdueOnly ? "checked" : ""} /> Overdue Follow-ups Only
        </label>
      </div>

      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th><input type="checkbox" id="chkAllLeads" /></th>
              <th>Lead # / Date</th>
              <th>Customer &amp; PAN</th>
              <th>Amount &amp; Product</th>
              <th>Branch / Area</th>
              <th>Owner</th>
              <th>Status</th>
              <th>Action</th>
            </tr>
          </thead>
          <tbody>
            ${
              filtered
                .map((l) => {
                  const checked = state.selectedLeadIds.has(l.id);
                  const normSt = normalizeLeadStatus(l.status);
                  const isLegacy = l.status && normSt !== String(l.status).toUpperCase();
                  return `
                <tr>
                  <td><input type="checkbox" class="chk-lead-row" value="${esc(l.id)}" ${checked ? "checked" : ""} /></td>
                  <td><strong>${esc(l.leadNumber)}</strong><br><small style="color:var(--text-muted);">${fmtTs(l.createdAt)}</small></td>
                  <td><strong>${esc(l.customerName)}</strong><br><small style="color:var(--text-muted);">${esc(l.mobile)} · PAN: ${maskPan(l.panNumber)}</small></td>
                  <td><strong>${fmtInr(l.loanAmount)}</strong>${Number(l.disbursedAmount || 0) > 0 ? `<br><small style="color:var(--success-fg);">Disb: ${fmtInr(l.disbursedAmount)}</small>` : ""}<br><small>${esc(l.product)}</small></td>
                  <td>${esc(l.branchName)}<br><small>${esc(l.area)}</small></td>
                  <td>${esc(l.ownerName)}</td>
                  <td>
                    <span class="badge ${esc(normSt)}">${esc(formatLeadStatusLabel(normSt))}</span>
                    ${isLegacy ? `<br><small style="color:var(--text-muted);">Legacy: ${esc(l.status)}</small>` : ""}
                  </td>
                  <td><button class="btn btn-primary btn-sm btn-open-lead" data-id="${esc(l.id)}">Manage</button></td>
                </tr>`;
                })
                .join("") || `<tr><td colspan="8"><div class="empty-state">No matching leads found.</div></td></tr>`
            }
          </tbody>
        </table>
      </div>
    </div>
  `;

  container.querySelector("#btnLeadMigPreview")?.addEventListener("click", () => {
    openLeadMigrationPreviewModal(leads, openModal);
  });

  container.querySelector("#ldSearch")?.addEventListener("input", (e) => {
    state.filters.leadSearch = e.target.value;
    renderLeadsAdminModule(container, state, db, toast, openModal);
  });
  container.querySelector("#ldStatus")?.addEventListener("change", (e) => {
    state.filters.leadStatus = e.target.value;
    renderLeadsAdminModule(container, state, db, toast, openModal);
  });
  container.querySelector("#ldBranch")?.addEventListener("change", (e) => {
    state.filters.leadBranch = e.target.value;
    renderLeadsAdminModule(container, state, db, toast, openModal);
  });
  container.querySelector("#ldOverdueChk")?.addEventListener("change", (e) => {
    state.filters.overdueOnly = e.target.checked;
    renderLeadsAdminModule(container, state, db, toast, openModal);
  });
  container.querySelector("#chkAllLeads")?.addEventListener("change", (e) => {
    filtered.forEach((l) => (e.target.checked ? state.selectedLeadIds.add(l.id) : state.selectedLeadIds.delete(l.id)));
    renderLeadsAdminModule(container, state, db, toast, openModal);
  });
  container.querySelectorAll(".chk-lead-row").forEach((chk) => {
    chk.addEventListener("change", () => {
      if (chk.checked) state.selectedLeadIds.add(chk.value);
      else state.selectedLeadIds.delete(chk.value);
    });
  });

  container.querySelector("#btnExportLeadsCsv")?.addEventListener("click", () => {
    downloadCsv(
      `flms_leads_${new Date().toISOString().slice(0, 10)}.csv`,
      ["Lead Number", "Customer", "Mobile", "Branch", "Area", "Product", "Loan Amount", "Sanctioned", "Disbursed", "Status", "Owner"],
      filtered.map((l) => [l.leadNumber, l.customerName, l.mobile, l.branchName, l.area, l.product, l.loanAmount, l.sanctionedAmount || 0, l.disbursedAmount || 0, l.status, l.ownerName]),
      state,
      db,
      toast
    );
  });

  container.querySelector("#btnBulkReassign")?.addEventListener("click", () => {
    if (!state.selectedLeadIds.size) return toast("Select at least one lead.");
    const activeStaff = users.filter((u) => (u.status || "ACTIVE") === "ACTIVE" && !u.archived);
    openModal(
      `Bulk Reassign ${state.selectedLeadIds.size} Lead(s)`,
      `
      <label class="field-label">New Lead Owner *</label>
      <select id="bulkOwner">${activeStaff.map((u) => `<option value="${esc(u.userId)}">${esc(u.name)} (${esc(u.role)} · ${esc(u.branchName)})</option>`).join("")}</select>
      <label class="field-label" style="margin-top:12px;">Mandatory Audit Reason *</label>
      <input id="bulkReassignReason" class="input" placeholder="e.g., Territory workload rebalancing" />
      <div id="bulkReErr" class="error-banner hidden"></div>
      <div style="margin-top:14px;display:flex;justify-content:flex-end;gap:10px;">
        <button id="btnCancelBulkRe" type="button" class="btn btn-outline">Cancel</button>
        <button id="btnConfirmBulkReassign" type="button" class="btn btn-primary">Confirm Bulk Reassign</button>
      </div>
      `,
      (modalEl, close) => {
        modalEl.querySelector("#btnCancelBulkRe")?.addEventListener("click", close);
        const btn = modalEl.querySelector("#btnConfirmBulkReassign");
        const errBox = modalEl.querySelector("#bulkReErr");
        btn?.addEventListener("click", async () => {
          const newUid = modalEl.querySelector("#bulkOwner").value;
          const reason = modalEl.querySelector("#bulkReassignReason").value.trim();
          if (reason.length < 3) {
            errBox.textContent = "Audit reason (min 3 chars) required.";
            errBox.classList.remove("hidden");
            return;
          }
          const newOwner = activeStaff.find((u) => u.userId === newUid);
          if (!newOwner) return;
          btn.disabled = true;
          btn.textContent = "Reassigning...";
          try {
            const batch = writeBatch(db);
            for (const lid of state.selectedLeadIds) {
              const lead = leads.find((x) => x.id === lid);
              if (!lead) continue;
              batch.update(doc(db, "leads", lid), {
                ownerId: newOwner.userId,
                ownerName: newOwner.name,
                branchId: newOwner.branchId || lead.branchId,
                branchName: newOwner.branchName || lead.branchName,
                lastRemark: `Reassigned to ${newOwner.name}: ${reason}`.slice(0, 400),
                updatedAt: serverTimestamp()
              });
              batch.set(doc(collection(db, "leads", lid, "history")), {
                ownerId: newOwner.userId,
                type: "BULK_REASSIGNED",
                status: lead.status,
                remark: `Reassigned from ${lead.ownerName} to ${newOwner.name} — ${reason}`.slice(0, 400),
                actorName: state.actorName,
                actorId: state.user.uid,
                createdAt: serverTimestamp()
              });
            }
            await batch.commit();
            await writeAuditLog(db, {
              actorUid: state.user.uid,
              actorName: state.actorName,
              targetType: "LEAD_BULK",
              targetId: `${state.selectedLeadIds.size}_leads`,
              action: "BULK_REASSIGN",
              newValue: { newOwnerUid: newOwner.userId, count: state.selectedLeadIds.size },
              reason,
              category: "LEAD"
            });
            state.selectedLeadIds.clear();
            toast("Bulk reassignment completed.");
            close();
          } catch (err) {
            errBox.textContent = formatFirebaseError(err, "Bulk reassignment failed.");
            errBox.classList.remove("hidden");
            btn.disabled = false;
            btn.textContent = "Confirm Bulk Reassign";
          }
        });
      }
    );
  });

  container.querySelector("#btnBulkReject")?.addEventListener("click", () => {
    if (!state.selectedLeadIds.size) return toast("Select at least one lead.");
    openAuditConfirmModal({
      openModal,
      title: `Bulk Reject ${state.selectedLeadIds.size} Lead(s)`,
      summaryHtml: `Selected leads will be transitioned to <strong>REJECTED</strong> with 30-day (configured) media retention scheduling and immutable audit history.`,
      defaultReason: "Rejected in administrative review",
      confirmLabel: "Confirm Bulk Reject",
      confirmClass: "btn-danger",
      toast,
      onConfirm: async (reason) => {
        const batch = writeBatch(db);
        for (const lid of state.selectedLeadIds) {
          const lead = leads.find((x) => x.id === lid);
          if (!lead) continue;
          const transition = computeLeadMediaTransitionUpdates({
            previousLead: lead,
            nextStatus: "REJECTED",
            reason,
            actorUid: state.user.uid,
            actorName: state.actorName,
            retentionSettings: state.mediaRetentionSettings
          });
          batch.update(doc(db, "leads", lid), {
            status: "REJECTED",
            lastRemark: reason.slice(0, 400),
            ...transition.fields,
            updatedAt: serverTimestamp()
          });
          batch.set(doc(collection(db, "leads", lid, "history")), {
            ownerId: lead.ownerId,
            type: "BULK_REJECTED",
            status: "REJECTED",
            remark: `${reason}${transition.fields.operationId ? ` [Retention op: ${transition.fields.operationId}]` : ""}`.slice(0, 400),
            actorName: state.actorName,
            actorId: state.user.uid,
            createdAt: serverTimestamp()
          });
        }
        await batch.commit();
        await writeAuditLog(db, {
          actorUid: state.user.uid,
          actorName: state.actorName,
          targetType: "LEAD_BULK",
          targetId: `${state.selectedLeadIds.size}_leads`,
          action: "BULK_REJECT",
          reason,
          category: "LEAD"
        });
        state.selectedLeadIds.clear();
        toast("Selected leads rejected with media retention scheduled.");
      }
    });
  });

  container.querySelectorAll(".btn-open-lead").forEach((btn) => {
    btn.addEventListener("click", () => {
      const lead = leads.find((l) => l.id === btn.dataset.id);
      if (!lead) return;
      openLeadManagementModal(lead, state, db, toast, openModal, canEdit, canReassign, canUnmask);
    });
  });
}

function openLeadManagementModal(lead, state, db, toast, openModal, canEdit, canReassign, canUnmask) {
  const activeStaff = (state.users || []).filter((u) => (u.status || "ACTIVE") === "ACTIVE" && !u.archived);
  const canReviewKyc = can(state, "kyc.review", "approve").allowed;
  const normStatus = normalizeLeadStatus(lead.status);
  const deleteAfterMs = resolveTimestampMs(lead.mediaDeleteAfter);
  const retentionBadge = lead.mediaRetentionStatus
    ? `<div class="info-banner" style="margin-top:0;margin-bottom:12px;">
         <strong>Media Retention:</strong> <code>${esc(lead.mediaRetentionStatus)}</code>
         ${deleteAfterMs ? ` · Delete After: <strong>${esc(fmtTs(lead.mediaDeleteAfter))}</strong>` : ""}
         ${lead.operationId ? ` · Op ID: <code>${esc(lead.operationId)}</code>` : ""}
         ${lead.legalHold ? ` · <strong style="color:var(--danger-fg);">LEGAL HOLD ACTIVE</strong>` : ""}
         ${lead.appealActive ? ` · <strong style="color:var(--warning-fg);">APPEAL ACTIVE</strong>` : ""}
       </div>`
    : "";
  openModal(
    `Lead ${lead.leadNumber} — ${lead.customerName}`,
    `
    <div class="grid-3" style="margin-bottom:14px;background:var(--bg-subtle);padding:12px;border-radius:12px;border:1px solid var(--border);">
      <div><small class="field-label">Customer / Mobile</small><strong>${esc(lead.customerName)}</strong><br>${esc(lead.mobile)}</div>
      <div><small class="field-label">PAN (Protected)</small><span id="modalPanText">${maskPan(lead.panNumber)}</span> ${canUnmask && lead.panNumber ? `<button id="btnRevealPan" class="btn btn-outline btn-sm" style="margin-left:6px;">Reveal</button>` : ""}</div>
      <div><small class="field-label">Product &amp; Amount</small><strong>${fmtInr(lead.loanAmount)}</strong><br>${esc(lead.product)}</div>
    </div>
    ${lead.status && normStatus !== String(lead.status).toUpperCase() ? `<div class="info-banner" style="margin-top:0;margin-bottom:12px;">Legacy status <code>${esc(lead.status)}</code> maps to <strong>${esc(formatLeadStatusLabel(normStatus))}</strong>. Saving updates this record to the standardized 4-status schema while preserving financial amounts.</div>` : ""}
    ${retentionBadge}

    <div class="grid-2" style="gap:12px;margin-bottom:14px;">
      <div>
        <label class="field-label">Lead Status (4-Stage Standard)</label>
        <select id="ldEditStatus" ${!canEdit ? "disabled" : ""}>
          ${FLMS_CONFIG.pipelineStages.map((s) => `<option value="${s}" ${normStatus === s ? "selected" : ""}>${esc(formatLeadStatusLabel(s))}</option>`).join("")}
        </select>
      </div>
      <div>
        <label class="field-label">Assigned Officer</label>
        <select id="ldEditOwner" ${!canReassign ? "disabled" : ""}>
          ${activeStaff.map((u) => `<option value="${esc(u.userId)}" ${lead.ownerId === u.userId ? "selected" : ""}>${esc(u.name)} (${esc(u.role)} · ${esc(u.branchName)})</option>`).join("")}
        </select>
      </div>
      <div><label class="field-label">Sanctioned Amount (₹)</label><input id="ldEditSanc" class="input" type="number" value="${lead.sanctionedAmount || ""}" ${!canEdit ? "disabled" : ""} /></div>
      <div><label class="field-label">Disbursed Amount (₹)</label><input id="ldEditDisb" class="input" type="number" value="${lead.disbursedAmount || ""}" ${!canEdit ? "disabled" : ""} /></div>
    </div>
    ${
      state.isAdmin
        ? `
    <div style="background:var(--bg-subtle);border:1px solid var(--border);border-radius:10px;padding:10px 12px;margin-bottom:12px;">
      <div style="font-weight:700;font-size:12px;margin-bottom:8px;">Compliance &amp; Retention Protection (Admin Only)</div>
      <div style="display:flex;gap:18px;flex-wrap:wrap;align-items:center;margin-bottom:8px;">
        <label style="display:flex;align-items:center;gap:6px;font-size:12px;cursor:pointer;">
          <input id="ldLegalHoldChk" type="checkbox" ${lead.legalHold ? "checked" : ""} />
          <span><strong>Legal / Compliance Hold</strong> (blocks all media deletion)</span>
        </label>
        <label style="display:flex;align-items:center;gap:6px;font-size:12px;cursor:pointer;">
          <input id="ldAppealChk" type="checkbox" ${lead.appealActive ? "checked" : ""} />
          <span><strong>Appeal Under Review</strong></span>
        </label>
      </div>
      <input id="ldLegalHoldReason" class="input" placeholder="Legal hold / appeal note (optional unless enabling hold)" value="${esc(lead.legalHoldReason || "")}" />
    </div>
    `
        : ""
    }
    <label class="field-label">Update / Audit Remark *</label>
    <input id="ldEditRemark" class="input" placeholder="Enter reason for status/owner/disbursement update" />
    <div id="ldEditErr" class="error-banner hidden"></div>
    ${canEdit || canReassign ? `<div style="margin-top:10px;display:flex;justify-content:flex-end;"><button id="btnSaveLeadAdmin" type="button" class="btn btn-primary">Save Lead Update</button></div>` : ""}

    <hr style="border:none;border-top:1px solid var(--border);margin:16px 0;" />
    <h4 style="margin-bottom:10px;">KYC Documents</h4>
    <div id="modalKycDocs" class="kyc-grid"><p style="color:var(--text-muted);font-size:13px;">Loading documents...</p></div>

    <hr style="border:none;border-top:1px solid var(--border);margin:16px 0;" />
    <h4 style="margin-bottom:10px;">Audit &amp; Activity History</h4>
    <div id="modalLeadHist" style="max-height:200px;overflow-y:auto;display:flex;flex-direction:column;gap:8px;"><p style="color:var(--text-muted);font-size:13px;">Loading history...</p></div>
    `,
    (modalEl, close) => {
      modalEl.querySelector("#btnRevealPan")?.addEventListener("click", async () => {
        modalEl.querySelector("#modalPanText").textContent = lead.panNumber;
        await setDoc(doc(collection(db, "leads", lead.id, "history")), {
          ownerId: lead.ownerId,
          type: "PAN_UNMASKED",
          status: lead.status,
          remark: `Admin/Authorized user unmasked customer PAN for verification`,
          actorName: state.actorName,
          actorId: state.user.uid,
          createdAt: serverTimestamp()
        }).catch(() => {});
        await writeAuditLog(db, {
          actorUid: state.user.uid,
          actorName: state.actorName,
          targetType: "LEAD_KYC_PAN",
          targetId: lead.id,
          action: "PAN_UNMASKED",
          reason: `Unmasked PAN on lead ${lead.leadNumber}`,
          category: "KYC"
        }).catch(() => {});
        toast("PAN revealed & logged to security audit.");
      });

      const saveBtn = modalEl.querySelector("#btnSaveLeadAdmin");
      const errBox = modalEl.querySelector("#ldEditErr");
      saveBtn?.addEventListener("click", async () => {
        const nextStatus = modalEl.querySelector("#ldEditStatus").value;
        const nextOwnerId = modalEl.querySelector("#ldEditOwner").value;
        const remark = modalEl.querySelector("#ldEditRemark").value.trim();
        if (remark.length < 3) {
          errBox.textContent = "Audit remark (min 3 chars) is required.";
          errBox.classList.remove("hidden");
          return;
        }
        const newOwner = activeStaff.find((u) => u.userId === nextOwnerId);
        const sanc = modalEl.querySelector("#ldEditSanc").value ? Number(modalEl.querySelector("#ldEditSanc").value) : null;
        const disb = modalEl.querySelector("#ldEditDisb").value ? Number(modalEl.querySelector("#ldEditDisb").value) : null;
        const reassigned = newOwner && newOwner.userId !== lead.ownerId;
        const transition = computeLeadMediaTransitionUpdates({
          previousLead: lead,
          nextStatus,
          reason: remark,
          actorUid: state.user.uid,
          actorName: state.actorName,
          retentionSettings: state.mediaRetentionSettings
        });
        const updates = {
          status: nextStatus,
          ownerId: newOwner?.userId || lead.ownerId,
          ownerName: newOwner?.name || lead.ownerName,
          lastRemark: remark.slice(0, 400),
          ...transition.fields,
          updatedAt: serverTimestamp()
        };
        if (sanc !== null) updates.sanctionedAmount = sanc;
        if (disb !== null) {
          updates.disbursedAmount = disb;
          if (!lead.disbursedAt) updates.disbursedAt = serverTimestamp();
        }
        let legalHoldChanged = false;
        if (state.isAdmin) {
          const legalHold = Boolean(modalEl.querySelector("#ldLegalHoldChk")?.checked);
          const appealActive = Boolean(modalEl.querySelector("#ldAppealChk")?.checked);
          const holdReason = String(modalEl.querySelector("#ldLegalHoldReason")?.value || "").trim().slice(0, 300);
          legalHoldChanged = legalHold !== Boolean(lead.legalHold) || appealActive !== Boolean(lead.appealActive);
          updates.legalHold = legalHold;
          updates.legalHoldReason = holdReason;
          updates.legalHoldUpdatedBy = state.actorName;
          updates.legalHoldUpdatedAt = serverTimestamp();
          if (transition.transition !== "REOPENED_FROM_REJECTED") {
            updates.appealActive = appealActive;
          }
        }
        saveBtn.disabled = true;
        saveBtn.textContent = "Saving...";
        try {
          await updateDoc(doc(db, "leads", lead.id), updates);
          await setDoc(doc(collection(db, "leads", lead.id, "history")), {
            ownerId: updates.ownerId,
            type: reassigned ? "REASSIGNED" : "STATUS_CHANGE",
            status: nextStatus,
            remark: `${remark}${transition.transition === "REJECTED" ? ` [Retention op: ${transition.fields.operationId}]` : ""}`.slice(0, 400),
            actorName: state.actorName,
            actorId: state.user.uid,
            createdAt: serverTimestamp()
          });
          if (transition.transition === "REOPENED_FROM_REJECTED") {
            await setDoc(doc(collection(db, "leads", lead.id, "history")), {
              ownerId: updates.ownerId,
              type: "MEDIA_RETENTION_CANCELLED",
              status: nextStatus,
              remark: `Pending media deletion cancelled (${transition.fields.cancelledOperationId || "no prior opId"}) due to lead reopening.`.slice(0, 400),
              actorName: state.actorName,
              actorId: state.user.uid,
              createdAt: serverTimestamp()
            });
          }
          if (legalHoldChanged) {
            await setDoc(doc(collection(db, "leads", lead.id, "history")), {
              ownerId: updates.ownerId,
              type: "LEGAL_HOLD_UPDATED",
              status: nextStatus,
              remark: `Legal Hold=${Boolean(updates.legalHold)}, Appeal=${Boolean(updates.appealActive)}${updates.legalHoldReason ? ` — ${updates.legalHoldReason}` : ""}`.slice(0, 400),
              actorName: state.actorName,
              actorId: state.user.uid,
              createdAt: serverTimestamp()
            });
          }
          await writeAuditLog(db, {
            actorUid: state.user.uid,
            actorName: state.actorName,
            targetType: "LEAD",
            targetId: lead.id,
            action: transition.transition === "REOPENED_FROM_REJECTED"
              ? "LEAD_REOPENED_RETENTION_CANCELLED"
              : reassigned
                ? "LEAD_REASSIGNED"
                : "LEAD_UPDATED",
            previousValue: { status: lead.status, ownerId: lead.ownerId, legalHold: Boolean(lead.legalHold) },
            newValue: { status: nextStatus, ownerId: updates.ownerId, legalHold: Boolean(updates.legalHold) },
            reason: remark,
            category: "LEAD"
          });
          toast(`Lead ${lead.leadNumber} saved.`);
          close();
        } catch (err) {
          errBox.textContent = formatFirebaseError(err, "Failed to update lead.");
          errBox.classList.remove("hidden");
          saveBtn.disabled = false;
          saveBtn.textContent = "Save Lead Update";
        }
      });

      const unsubDocs = onSnapshot(collection(db, "leads", lead.id, "documents"), (snap) => {
        const docs = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
        const box = modalEl.querySelector("#modalKycDocs");
        if (!box) return;
        box.innerHTML =
          docs
            .map(
              (d) => `
          <div class="kyc-item">
            <div style="display:flex;justify-content:space-between;align-items:center;">
              <strong style="font-size:12px;">${esc(d.docType)}</strong>
              <span class="badge ${esc(d.verificationStatus || "PENDING")}">${esc(d.verificationStatus || "PENDING")}</span>
            </div>
            ${d.previewBase64 ? `<img class="kyc-thumb" src="data:${esc(d.mimeType || "image/jpeg")};base64,${esc(d.previewBase64)}" alt="${esc(d.docType)}" />` : `<div style="height:80px;display:grid;place-items:center;font-size:11px;color:var(--text-muted);">No preview (${esc(d.fileName)})</div>`}
            <div style="font-size:11px;color:var(--text-muted);">${esc(d.fileName)} · ${Math.round((d.sizeBytes || 0) / 1024)} KB</div>
            ${d.rejectionReason ? `<div style="font-size:11px;color:var(--danger-fg);margin-top:4px;">Reason: ${esc(d.rejectionReason)}</div>` : ""}
            ${
              canReviewKyc
                ? `
              <div style="display:flex;gap:6px;margin-top:8px;">
                <button class="btn btn-success btn-sm btn-kyc-act" data-docid="${esc(d.id)}" data-st="VERIFIED">Verify</button>
                <button class="btn btn-danger btn-sm btn-kyc-act" data-docid="${esc(d.id)}" data-st="REJECTED">Reject</button>
              </div>
            `
                : ""
            }
          </div>`
            )
            .join("") || `<p style="color:var(--text-muted);font-size:13px;">No KYC documents uploaded yet.</p>`;

        box.querySelectorAll(".btn-kyc-act").forEach((b) => {
          b.addEventListener("click", () => {
            const st = b.dataset.st;
            const docItem = docs.find((x) => x.id === b.dataset.docid);
            if (!docItem) return;
            openAuditConfirmModal({
              openModal,
              title: `${st === "VERIFIED" ? "Verify" : "Reject"} KYC — ${docItem.docType}`,
              summaryHtml: `Lead <strong>${esc(lead.leadNumber)}</strong> · Document <strong>${esc(docItem.docType)}</strong>.`,
              defaultReason: st === "VERIFIED" ? "KYC document legible and verified" : "Blurry image / mismatch, re-upload required",
              confirmLabel: st === "VERIFIED" ? "Confirm Verify" : "Confirm Reject",
              confirmClass: st === "VERIFIED" ? "btn-success" : "btn-danger",
              toast,
              onConfirm: async (reason) => {
                await updateDoc(doc(db, "leads", lead.id, "documents", docItem.id), {
                  verificationStatus: st,
                  rejectionReason: st === "REJECTED" ? reason : "",
                  reviewedBy: state.actorName.slice(0, 100),
                  updatedAt: serverTimestamp()
                });
                await setDoc(doc(collection(db, "leads", lead.id, "history")), {
                  ownerId: lead.ownerId,
                  type: "KYC_REVIEW",
                  status: lead.status,
                  remark: `${docItem.docType} marked ${st} — ${reason}`.slice(0, 400),
                  actorName: state.actorName,
                  actorId: state.user.uid,
                  createdAt: serverTimestamp()
                });
                if (st === "REJECTED") {
                  await setDoc(doc(collection(db, "alerts")), {
                    recipientId: lead.ownerId,
                    leadId: lead.id,
                    leadNumber: lead.leadNumber,
                    title: `KYC Rejected: ${docItem.docType} (${lead.customerName})`.slice(0, 140),
                    message: reason.slice(0, 400),
                    alertType: "KYC_REJECTED",
                    read: false,
                    actorName: state.actorName,
                    createdAt: serverTimestamp()
                  });
                }
                await writeAuditLog(db, {
                  actorUid: state.user.uid,
                  actorName: state.actorName,
                  targetType: "KYC_DOCUMENT",
                  targetId: `${lead.id}/${docItem.id}`,
                  action: `KYC_${st}`,
                  reason,
                  category: "KYC"
                });
                toast(`Document marked ${st}.`);
              }
            });
          });
        });
      });

      const unsubHist = onSnapshot(collection(db, "leads", lead.id, "history"), (snap) => {
        const hist = snap.docs.map((d) => d.data()).sort((a, b) => (b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0));
        const box = modalEl.querySelector("#modalLeadHist");
        if (!box) return;
        box.innerHTML =
          hist
            .map(
              (h) => `
          <div style="padding:8px 10px;border:1px solid var(--border);border-radius:8px;font-size:12px;">
            <div style="display:flex;justify-content:space-between;">
              <strong>${esc(h.type)} · ${esc(h.status)}</strong>
              <span style="color:var(--text-muted);">${fmtTs(h.createdAt)}</span>
            </div>
            <div>${esc(h.remark)}</div>
            <small style="color:var(--text-muted);">Actor: ${esc(h.actorName)}</small>
          </div>`
            )
            .join("") || `<p style="color:var(--text-muted);font-size:12px;">No history entries yet.</p>`;
      });

      return () => {
        unsubDocs();
        unsubHist();
      };
    }
  );
}

/* ==================== F. KYC COMPLIANCE DESK ==================== */
export function renderKycModule(container, state, db, toast, openModal) {
  const leads = state.leads || [];
  const kycQueue = leads.filter((l) => ["OPEN", "PENDING", "APPROVED"].includes(normalizeLeadStatus(l.status)));
  const canEdit = can(state, "leads.edit", "edit").allowed;
  const canReassign = can(state, "leads.reassign", "edit").allowed;
  const canUnmask = can(state, "kyc.pan_unmask", "view").allowed;

  container.innerHTML = `
    <div class="panel-card">
      <div class="panel-header">
        <div>
          <h3>KYC &amp; Compliance Review Queue (${kycQueue.length})</h3>
          <p class="help-text">PAN masking is enforced by default. Every PAN reveal and KYC verification writes an immutable audit trail.</p>
        </div>
      </div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Lead #</th><th>Customer</th><th>PAN (Masked)</th><th>Status</th><th>Branch &amp; Owner</th><th>Review</th></tr></thead>
          <tbody>
            ${
              kycQueue
                .map((l) => {
                  const normSt = normalizeLeadStatus(l.status);
                  return `
              <tr>
                <td><strong>${esc(l.leadNumber)}</strong></td>
                <td>${esc(l.customerName)}<br><small>${esc(l.mobile)}</small></td>
                <td><code>${maskPan(l.panNumber)}</code></td>
                <td><span class="badge ${esc(normSt)}">${esc(formatLeadStatusLabel(normSt))}</span></td>
                <td>${esc(l.branchName)} · ${esc(l.ownerName)}</td>
                <td><button class="btn btn-primary btn-sm btn-review-kyc" data-id="${esc(l.id)}">Inspect &amp; Verify KYC</button></td>
              </tr>`;
                })
                .join("") || `<tr><td colspan="6"><div class="empty-state">No leads waiting in KYC queue.</div></td></tr>`
            }
          </tbody>
        </table>
      </div>
    </div>
  `;

  container.querySelectorAll(".btn-review-kyc").forEach((btn) => {
    btn.addEventListener("click", () => {
      const lead = leads.find((l) => l.id === btn.dataset.id);
      if (lead) openLeadManagementModal(lead, state, db, toast, openModal, canEdit, canReassign, canUnmask);
    });
  });
}

/* ==================== G. REPORTS & MIS ANALYTICS ==================== */
export function renderReportsModule(container, state, db, toast) {
  const leads = state.leads || [];
  const users = state.users || [];
  const branches = state.branches || [];
  const tasks = state.tasks || [];
  const visits = state.visits || [];
  const activeRep = state.reportTab === "attendance" ? "employee" : (state.reportTab || "employee");
  const canExport = can(state, "reports.export", "export").allowed;

  let headers = [];
  let rows = [];
  const filename = `flms_report_${activeRep}_${new Date().toISOString().slice(0, 10)}.csv`;

  if (activeRep === "employee") {
    headers = ["Employee", "Role", "Branch", "Monthly Target", "Leads Created", "Approved", "Disbursed Volume"];
    rows = users.map((u) => {
      const ul = leads.filter((l) => l.ownerId === u.userId);
      const ap = ul.filter((l) => normalizeLeadStatus(l.status) === "APPROVED").length;
      const vol = ul.reduce((s, l) => s + Number(l.disbursedAmount || 0), 0);
      return [u.name, u.role, u.branchName, u.monthlyTarget || 0, ul.length, ap, vol];
    });
  } else if (activeRep === "branch") {
    headers = ["Branch", "Code", "City", "Active Staff", "Total Leads", "Approved Leads", "Disbursed Volume"];
    rows = branches.map((b) => {
      const bl = leads.filter((l) => l.branchId === b.id);
      const st = users.filter((u) => u.branchId === b.id && (u.status || "ACTIVE") === "ACTIVE" && !u.archived).length;
      const apl = bl.filter((l) => normalizeLeadStatus(l.status) === "APPROVED").length;
      const vol = bl.reduce((s, l) => s + Number(l.disbursedAmount || 0), 0);
      return [b.name, b.code, b.city, st, bl.length, apl, vol];
    });
  } else if (activeRep === "product") {
    headers = ["Product", "Total Leads", "Requested Volume", "Approved Count", "Disbursed Volume"];
    const prods = [...new Set(leads.map((l) => l.product || "Business Loan"))];
    rows = prods.map((p) => {
      const pl = leads.filter((l) => (l.product || "Business Loan") === p);
      const apl = pl.filter((l) => normalizeLeadStatus(l.status) === "APPROVED").length;
      return [p, pl.length, pl.reduce((s, l) => s + Number(l.loanAmount || 0), 0), apl, pl.reduce((s, l) => s + Number(l.disbursedAmount || 0), 0)];
    });
  } else if (activeRep === "tasks") {
    headers = ["Title", "Type", "Priority", "Assignee", "Branch", "Due Date", "Status", "Overdue"];
    const nowMs = Date.now();
    rows = tasks.map((t) => {
      const dueMs = t.dueAt?.seconds ? t.dueAt.seconds * 1000 : 0;
      const overdue = dueMs > 0 && dueMs < nowMs && t.status !== "COMPLETED";
      return [t.title, t.taskType || "GENERAL", t.priority || "MEDIUM", t.ownerName || t.assignedToName || "", t.branchName, fmtTs(t.dueAt), t.status || "OPEN", overdue ? "YES" : "NO"];
    });
  } else if (activeRep === "conversion") {
    headers = ["Status Code", "Display Label", "Count", "Pipeline Value"];
    rows = FLMS_CONFIG.pipelineStages.map((st) => {
      const sl = leads.filter((l) => normalizeLeadStatus(l.status) === st);
      return [st, formatLeadStatusLabel(st), sl.length, sl.reduce((s, l) => s + Number(l.loanAmount || 0), 0)];
    });
  } else {
    headers = ["Lead #", "Customer", "Branch", "Owner", "Sanctioned", "Disbursed", "DSA Payout", "Status"];
    rows = leads
      .filter((l) => normalizeLeadStatus(l.status) === "APPROVED" || Number(l.sanctionedAmount || 0) > 0 || Number(l.disbursedAmount || 0) > 0)
      .map((l) => [l.leadNumber, l.customerName, l.branchName, l.ownerName, l.sanctionedAmount || 0, l.disbursedAmount || 0, l.dsaPayoutStatus || "NOT_APPLICABLE", formatLeadStatusLabel(l.status)]);
  }

  container.innerHTML = `
    <div class="panel-card">
      <div class="panel-header">
        <div>
          <h3>Reports &amp; MIS Analytics</h3>
          <p class="help-text">Live metrics across ${leads.length} leads (4-status pipeline), ${tasks.length} tasks, and ${visits.length} site visits.</p>
        </div>
        <button id="btnRepExport" class="btn btn-primary btn-sm" ${!canExport ? "disabled title='Export permission denied'" : ""}>Export CSV Report</button>
      </div>
      <div class="subtabs">
        ${[
          ["employee", "Employee Performance"],
          ["branch", "Branch Performance"],
          ["product", "Product Analytics"],
          ["tasks", "Task Operations"],
          ["conversion", "4-Status Funnel"],
          ["disbursement", "Credit & Disbursement"]
        ]
          .map(([k, lbl]) => `<button class="subtab-btn ${activeRep === k ? "active" : ""}" data-rtab="${k}">${lbl}</button>`)
          .join("")}
      </div>
      <div class="table-wrap">
        <table>
          <thead><tr>${headers.map((h) => `<th>${esc(h)}</th>`).join("")}</tr></thead>
          <tbody>
            ${rows.map((r) => `<tr>${r.map((c) => `<td>${esc(c)}</td>`).join("")}</tr>`).join("") || `<tr><td colspan="${headers.length}"><div class="empty-state">No records available.</div></td></tr>`}
          </tbody>
        </table>
      </div>
    </div>
  `;

  container.querySelectorAll("[data-rtab]").forEach((b) => {
    b.addEventListener("click", () => {
      state.reportTab = b.dataset.rtab;
      renderReportsModule(container, state, db, toast);
    });
  });
  container.querySelector("#btnRepExport")?.addEventListener("click", () => {
    downloadCsv(filename, headers, rows, state, db, toast);
  });
}

/* ==================== H. AUDIT & SECURITY CENTER ==================== */
export function renderAuditModule(container, state, db, toast) {
  const logs = state.auditLogs || [];
  const enterpriseLogs = state.enterpriseAuditLogs || [];
  const authEvents = state.authEvents || [];
  const resetRequests = state.passwordResetRequests || [];
  const cat = state.filters.auditCat || "ALL";
  const q = (state.filters.auditSearch || "").toLowerCase();

  const filtered = logs.filter((l) => {
    const okC = cat === "ALL" || l.category === cat;
    const okQ =
      !q ||
      (l.actorName || "").toLowerCase().includes(q) ||
      (l.action || "").toLowerCase().includes(q) ||
      (l.targetId || "").toLowerCase().includes(q) ||
      (l.reason || "").toLowerCase().includes(q);
    return okC && okQ;
  });

  const filteredEnterprise = enterpriseLogs.filter((l) => {
    const okC = cat === "ALL" || l.category === cat;
    const okQ =
      !q ||
      (l.userId || "").toLowerCase().includes(q) ||
      (l.actorName || "").toLowerCase().includes(q) ||
      (l.portal || "").toLowerCase().includes(q) ||
      (l.actionDescription || "").toLowerCase().includes(q);
    return okC && okQ;
  });

  container.innerHTML = `
    <div class="panel-card">
      <div class="panel-header">
        <div>
          <h3>Password Reset Requests Queue (${resetRequests.length})</h3>
          <p class="help-text">Submitted from Android, Staff Web, and Admin login screens. Spark Plan notice: Client SDK cannot change another user's Firebase Auth password without Blaze Cloud Functions; resolve requests after updating in Firebase Console or re-provisioning.</p>
        </div>
      </div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Requested</th><th>Login ID</th><th>Portal / Reason</th><th>Status</th><th>Admin Note / Action</th></tr></thead>
          <tbody>
            ${
              resetRequests
                .slice(0, 40)
                .map(
                  (r) => `
              <tr>
                <td>${fmtTs(r.createdAt)}</td>
                <td><code>${esc(r.loginId)}</code><br><small style="color:var(--text-muted);">${esc(r.employeeName || "")} ${esc(r.contactHint || "")}</small></td>
                <td><span class="badge INFO">${esc(r.portal || "WEB")}</span><br><small>${esc(r.contactNote || r.reason || "Forgot password")}</small></td>
                <td><span class="badge ${r.status === "PENDING" ? "PENDING" : r.status === "RESOLVED" ? "ACTIVE" : "REJECTED"}">${esc(r.status)}</span></td>
                <td>
                  ${r.adminNote ? `<small style="display:block;color:var(--text-muted);margin-bottom:4px;">${esc(r.adminNote)} (${esc(r.resolvedByName || "")})</small>` : ""}
                  ${
                    r.status === "PENDING" && state.isAdmin && db
                      ? `<div style="display:flex;gap:6px;">
                          <button class="btn btn-success btn-sm btn-resolve-reset" data-id="${esc(r.id)}" data-st="RESOLVED">Mark Resolved</button>
                          <button class="btn btn-danger btn-sm btn-resolve-reset" data-id="${esc(r.id)}" data-st="DISMISSED">Dismiss</button>
                        </div>`
                      : "—"
                  }
                </td>
              </tr>`
                )
                .join("") || `<tr><td colspan="5"><div class="empty-state">No password reset requests pending.</div></td></tr>`
            }
          </tbody>
        </table>
      </div>
    </div>

    <div class="panel-card">
      <div class="panel-header">
        <div>
          <h3>Browser WebAuthn Biometric Readiness Audit</h3>
          <p class="help-text">Honest capability verification — browser WebAuthn requires RP ID + HTTPS + server challenge verification (Blaze Cloud Function / WebAuthn backend) before enabling passwordless login.</p>
        </div>
        <span class="badge INFO">Security Audit</span>
      </div>
      <div id="webAuthnAuditBox" class="info-banner" style="margin-top:0;">Checking browser PublicKeyCredential authenticator support...</div>
    </div>

    <div class="panel-card">
      <div class="panel-header">
        <div>
          <h3>Cross-App AuditLog Stream (${filteredEnterprise.length})</h3>
          <p class="help-text">Unified immutable <code>/AuditLog</code> entries recorded across Android, Staff Web App, and Admin Panel (<code>userId</code>, <code>timestamp</code>, <code>actionDescription</code>).</p>
        </div>
        <span class="badge ACTIVE">3-App Audit Trail</span>
      </div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Timestamp</th><th>Portal</th><th>Category</th><th>User ID / Actor</th><th>Action Description</th></tr></thead>
          <tbody>
            ${
              filteredEnterprise
                .slice(0, 60)
                .map(
                  (e) => `
              <tr>
                <td>${fmtTs(e.timestamp)}</td>
                <td><span class="badge INFO">${esc(e.portal || "WEB")}</span></td>
                <td><span class="badge ADMIN">${esc(e.category || "SYSTEM")}</span></td>
                <td><strong>${esc(e.actorName || "Staff")}</strong><br><small><code>${esc(e.userId)}</code></small></td>
                <td>${esc(e.actionDescription)}</td>
              </tr>`
                )
                .join("") || `<tr><td colspan="5"><div class="empty-state">No AuditLog events recorded yet.</div></td></tr>`
            }
          </tbody>
        </table>
      </div>
    </div>

    <div class="panel-card">
      <div class="panel-header">
        <div>
          <h3>Immutable Audit &amp; Security Center</h3>
          <p class="help-text">Firestore rules strictly block updates and deletes on /admin_audit_logs, /AuditLog, and /auth_events.</p>
        </div>
        <span class="badge ACTIVE">Append-Only Enforced</span>
      </div>
      <div class="toolbar">
        <input id="audSearch" class="input" placeholder="Search actor, action, target, reason..." value="${esc(state.filters.auditSearch || "")}" />
        <select id="audCat">
          <option value="ALL">All Categories</option>
          ${["PERMISSION", "EMPLOYEE", "KYC", "LEAD", "BRANCH", "GEO", "TASK", "REPORT", "SECURITY", "SETTINGS"].map((c) => `<option value="${c}" ${cat === c ? "selected" : ""}>${c}</option>`).join("")}
        </select>
      </div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Timestamp</th><th>Category</th><th>Actor</th><th>Action</th><th>Target</th><th>Mandatory Reason</th></tr></thead>
          <tbody>
            ${
              filtered
                .map(
                  (l) => `
              <tr>
                <td>${fmtTs(l.createdAt)}</td>
                <td><span class="badge INFO">${esc(l.category)}</span></td>
                <td><strong>${esc(l.actorName)}</strong></td>
                <td><span class="badge ADMIN">${esc(l.action)}</span></td>
                <td><code>${esc(l.targetType)}:${esc(l.targetId)}</code></td>
                <td>${esc(l.reason)}</td>
              </tr>`
                )
                .join("") || `<tr><td colspan="6"><div class="empty-state">No audit logs matched.</div></td></tr>`
            }
          </tbody>
        </table>
      </div>
    </div>

    <div class="panel-card">
      <div class="panel-header"><h3>Authentication &amp; Access Events (${authEvents.length})</h3></div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Timestamp</th><th>Email / UID</th><th>Portal</th><th>Outcome</th><th>Details</th></tr></thead>
          <tbody>
            ${
              authEvents
                .slice(0, 30)
                .map(
                  (e) => `
              <tr>
                <td>${fmtTs(e.createdAt)}</td>
                <td>${esc(e.email || e.uid)}</td>
                <td>${esc(e.portal || "ADMIN_PANEL")}</td>
                <td><span class="badge ${e.outcome === "SUCCESS" ? "ACTIVE" : "REJECTED"}">${esc(e.outcome)}</span></td>
                <td>${esc(e.details || "")}</td>
              </tr>`
                )
                .join("") || `<tr><td colspan="5"><div class="empty-state">No recent auth events recorded.</div></td></tr>`
            }
          </tbody>
        </table>
      </div>
    </div>
  `;

  getWebAuthnCapability().then((cap) => {
    const el = container.querySelector("#webAuthnAuditBox");
    if (!el) return;
    el.innerHTML = `<strong>Supported:</strong> ${cap.supported ? "Yes" : "No"} · <strong>Platform Authenticator:</strong> ${cap.supported ? "Available" : "Unavailable"}<br>${esc(cap.reason)}`;
  });

  container.querySelectorAll(".btn-resolve-reset").forEach((b) => {
    b.addEventListener("click", async () => {
      if (!db) return;
      b.disabled = true;
      try {
        await updateDoc(doc(db, "password_reset_requests", b.dataset.id), {
          status: b.dataset.st,
          adminNote: b.dataset.st === "RESOLVED" ? "Handled by Administrator (Firebase Console / credential reissue)" : "Dismissed by Administrator",
          resolvedByUid: state.user.uid,
          resolvedByName: state.actorName,
          updatedAt: serverTimestamp()
        });
        await writeAuditLog(db, {
          actorUid: state.user.uid,
          actorName: state.actorName,
          targetType: "PASSWORD_RESET_REQUEST",
          targetId: b.dataset.id,
          action: `RESET_${b.dataset.st}`,
          reason: `Updated password reset request status to ${b.dataset.st}`,
          category: "EMPLOYEE"
        });
        toast?.(`Request marked ${b.dataset.st}.`);
      } catch (err) {
        toast?.(formatFirebaseError(err, "Failed to update request."));
        b.disabled = false;
      }
    });
  });

  container.querySelector("#audSearch")?.addEventListener("input", (e) => {
    state.filters.auditSearch = e.target.value;
    renderAuditModule(container, state, db, toast);
  });
  container.querySelector("#audCat")?.addEventListener("change", (e) => {
    state.filters.auditCat = e.target.value;
    renderAuditModule(container, state, db, toast);
  });
}
