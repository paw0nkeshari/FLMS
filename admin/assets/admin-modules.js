import {
  collection,
  doc,
  setDoc,
  updateDoc,
  deleteDoc,
  getDocs,
  onSnapshot,
  writeBatch,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/11.0.2/firebase-firestore.js";
import {
  ALL_ACTIONS,
  DEFAULT_ROLES,
  PERMISSION_CATALOG,
  buildDefaultRolePermissions,
  evaluatePermission,
  writeAuditLog,
  normalizeInviteId
} from "./permissions.js";

export const esc = (s) =>
  String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

export const fmtInr = (v) => "₹" + Number(v || 0).toLocaleString("en-IN");

export const fmtTs = (ts) => {
  if (!ts) return "—";
  const d = ts.toDate ? ts.toDate() : ts.seconds ? new Date(ts.seconds * 1000) : new Date(ts);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" });
};

export const maskPan = (pan) => {
  if (!pan || String(pan).length < 10) return pan ? esc(pan) : "Not provided";
  const p = String(pan);
  return esc(p.slice(0, 5) + "••••" + p.slice(9));
};

export function can(state, permKey, action = "view") {
  return evaluatePermission({
    roleCode: state.role,
    isAdminFlag: state.isAdmin,
    catalogMap: state.catalogMap,
    rolePermsMap: state.rolePermissions[state.role]?.permissions || {},
    userOverridesMap: state.myOverrides || {},
    permKey,
    action
  });
}

function downloadCsv(filename, headers, rows, state, db, toast) {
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

/* ==================== A. MASTER DASHBOARD ==================== */
export function renderMasterDashboard(container, state) {
  const leads = state.leads || [];
  const users = state.users || [];
  const branches = state.branches || [];
  const auditLogs = state.auditLogs || [];

  const activeEmployees = users.filter((u) => (u.status || "ACTIVE") === "ACTIVE").length;
  const inactiveEmployees = users.filter((u) => u.status === "INACTIVE").length;
  const pendingDocs = leads.filter((l) => l.status === "DOCUMENTS").length;
  const underwriting = leads.filter((l) => l.status === "UNDERWRITING").length;
  const approved = leads.filter((l) => l.status === "APPROVED").length;
  const rejected = leads.filter((l) => l.status === "REJECTED").length;
  const disbursedLeads = leads.filter((l) => l.status === "DISBURSED");
  const disbursedVol = disbursedLeads.reduce((s, l) => s + Number(l.disbursedAmount || l.loanAmount || 0), 0);

  const totalTargetLeads = users.filter((u) => (u.status || "ACTIVE") === "ACTIVE").reduce((s, u) => s + Number(u.monthlyTarget || 0), 0);
  const targetPct = totalTargetLeads > 0 ? Math.min(100, Math.round((leads.length / totalTargetLeads) * 100)) : 0;

  // Branch performance
  const branchRows = branches.map((b) => {
    const bLeads = leads.filter((l) => l.branchId === b.id);
    const bStaff = users.filter((u) => u.branchId === b.id && (u.status || "ACTIVE") === "ACTIVE").length;
    const bDisb = bLeads.filter((l) => l.status === "DISBURSED");
    const bVol = bDisb.reduce((s, l) => s + Number(l.disbursedAmount || l.loanAmount || 0), 0);
    const bConv = bLeads.length ? Math.round((bDisb.length / bLeads.length) * 100) : 0;
    return { branch: b, bStaff, count: bLeads.length, disbCount: bDisb.length, bVol, bConv };
  });

  // Employee performance
  const empRows = users.slice(0, 15).map((u) => {
    const uLeads = leads.filter((l) => l.ownerId === u.userId);
    const uDisb = uLeads.filter((l) => l.status === "DISBURSED");
    const uVol = uDisb.reduce((s, l) => s + Number(l.disbursedAmount || l.loanAmount || 0), 0);
    const ach = u.monthlyTarget > 0 ? Math.round((uLeads.length / u.monthlyTarget) * 100) : 0;
    return { u, count: uLeads.length, disbCount: uDisb.length, uVol, ach };
  });

  const stageCounts = ["NEW", "CONTACTED", "INTERESTED", "DOCUMENTS", "UNDERWRITING", "APPROVED", "DISBURSED", "REJECTED"].map((st) => ({
    st,
    count: leads.filter((l) => l.status === st).length
  }));
  const maxStage = Math.max(1, ...stageCounts.map((s) => s.count));

  container.innerHTML = `
    <div class="kpi-grid">
      <div class="kpi-card">
        <div class="kpi-label">Employees</div>
        <div class="kpi-val">${users.length}</div>
        <div class="kpi-sub">${activeEmployees} Active · ${inactiveEmployees} Inactive</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Branches</div>
        <div class="kpi-val">${branches.length}</div>
        <div class="kpi-sub">${branches.filter((b) => b.active).length} Operational Branches</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Total Leads</div>
        <div class="kpi-val">${leads.length}</div>
        <div class="kpi-sub">Target: ${totalTargetLeads} (${targetPct}% Achieved)</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Pending Docs / UW</div>
        <div class="kpi-val">${pendingDocs + underwriting}</div>
        <div class="kpi-sub">${pendingDocs} Documents · ${underwriting} Underwriting</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Approved / Rejected</div>
        <div class="kpi-val">${approved} / ${rejected}</div>
        <div class="kpi-sub">${approved} Approved · ${rejected} Rejected</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Disbursed Volume</div>
        <div class="kpi-val">${fmtInr(disbursedVol)}</div>
        <div class="kpi-sub">${disbursedLeads.length} Disbursed Loans</div>
      </div>
    </div>

    <div class="grid-2">
      <div class="panel-card">
        <div class="panel-header">
          <h3>Loan Pipeline Stage Distribution</h3>
          <span class="badge INFO">${leads.length} Files</span>
        </div>
        ${stageCounts
          .map(
            (s) => `
          <div style="margin-bottom:10px;">
            <div style="display:flex;justify-content:space-between;font-size:12px;font-weight:700;">
              <span>${esc(s.st)}</span>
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
          <span class="badge ADMIN">Immutable Feed</span>
        </div>
        <div style="display:flex;flex-direction:column;gap:10px;max-height:280px;overflow-y:auto;">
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
              : `<p style="color:var(--text-muted);font-size:13px;">No admin audit events recorded yet.</p>`
          }
        </div>
      </div>
    </div>

    <div class="grid-2">
      <div class="panel-card">
        <div class="panel-header"><h3>Branch-Wise Performance</h3></div>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Branch</th><th>Staff</th><th>Leads</th><th>Disbursed</th><th>Volume</th><th>Conv %</th></tr></thead>
            <tbody>
              ${
                branchRows
                  .map(
                    (r) => `
                <tr>
                  <td><strong>${esc(r.branch.name)}</strong><br><small style="color:var(--text-muted);">${esc(r.branch.code)}</small></td>
                  <td>${r.bStaff}</td>
                  <td>${r.count}</td>
                  <td>${r.disbCount}</td>
                  <td>${fmtInr(r.bVol)}</td>
                  <td><span class="badge ACTIVE">${r.bConv}%</span></td>
                </tr>`
                  )
                  .join("") || `<tr><td colspan="6">No branches configured.</td></tr>`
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
                  .join("") || `<tr><td colspan="5">No employees found.</td></tr>`
              }
            </tbody>
          </table>
        </div>
      </div>
    </div>
  `;
}

/* ==================== B. EMPLOYEE MANAGEMENT ==================== */
export function renderEmployeesModule(container, state, db, toast, openModal) {
  const canManage = can(state, "employees.manage", "edit").allowed;
  const users = state.users || [];
  const invites = state.invites || [];
  const branches = state.branches || [];

  const q = (state.filters.empSearch || "").toLowerCase();
  const roleFilter = state.filters.empRole || "ALL";
  const statusFilter = state.filters.empStatus || "ALL";

  const filteredUsers = users.filter((u) => {
    const st = u.status || "ACTIVE";
    const okRole = roleFilter === "ALL" || u.role === roleFilter;
    const okStatus = statusFilter === "ALL" || st === statusFilter;
    const okQ =
      !q ||
      (u.name || "").toLowerCase().includes(q) ||
      (u.email || "").toLowerCase().includes(q) ||
      (u.employeeId || "").toLowerCase().includes(q) ||
      (u.branchName || "").toLowerCase().includes(q);
    return okRole && okStatus && okQ;
  });

  container.innerHTML = `
    <div class="panel-card">
      <div class="panel-header">
        <div>
          <h3>Employee Directory &amp; Access Lifecycle</h3>
          <p style="font-size:12px;color:var(--text-muted);">Manage active staff, invites, role assignments, targets, and instant account deactivation.</p>
        </div>
        ${canManage ? `<button id="btnOpenInviteModal" class="btn btn-orange">+ Add / Invite Employee</button>` : ""}
      </div>
      <div class="toolbar">
        <input id="empSearchInput" class="input" placeholder="Search name, email, EMP ID..." value="${esc(state.filters.empSearch || "")}" />
        <select id="empRoleFilter">
          <option value="ALL">All Roles</option>
          ${DEFAULT_ROLES.map((r) => `<option value="${r.roleCode}" ${roleFilter === r.roleCode ? "selected" : ""}>${r.roleCode} — ${esc(r.displayName)}</option>`).join("")}
        </select>
        <select id="empStatusFilter">
          <option value="ALL" ${statusFilter === "ALL" ? "selected" : ""}>All Statuses</option>
          <option value="ACTIVE" ${statusFilter === "ACTIVE" ? "selected" : ""}>ACTIVE</option>
          <option value="INACTIVE" ${statusFilter === "INACTIVE" ? "selected" : ""}>INACTIVE</option>
        </select>
      </div>
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Employee</th>
              <th>Role &amp; Designation</th>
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
                  const st = u.status || "ACTIVE";
                  return `
                <tr>
                  <td>
                    <strong>${esc(u.name)}</strong><br>
                    <small style="color:var(--text-muted);">${esc(u.employeeId)} · ${esc(u.email)}</small>
                  </td>
                  <td><span class="badge ${esc(u.role)}">${esc(u.role)}</span><br><small>${esc(u.designation)}</small></td>
                  <td>${esc(u.branchName)}<br><small style="color:var(--text-muted);">${esc(u.area || "All Areas")}</small></td>
                  <td>${esc(u.reportsTo || "—")}</td>
                  <td>${u.monthlyTarget || 0} Leads<br><small>${fmtInr(u.monthlyVolumeTarget || 0)}</small></td>
                  <td><span class="badge ${esc(st)}">${esc(st)}</span></td>
                  <td style="white-space:nowrap;">
                    ${
                      canManage
                        ? `
                      <button class="btn btn-outline btn-sm btn-edit-emp" data-uid="${esc(u.userId)}">Edit</button>
                      <button class="btn ${st === "ACTIVE" ? "btn-danger" : "btn-success"} btn-sm btn-toggle-emp" data-uid="${esc(u.userId)}" data-next="${st === "ACTIVE" ? "INACTIVE" : "ACTIVE"}">${st === "ACTIVE" ? "Deactivate" : "Activate"}</button>
                      <button class="btn btn-outline btn-sm btn-override-emp" data-uid="${esc(u.userId)}">Perms</button>
                    `
                        : `<span style="color:var(--text-muted);font-size:12px;">Read-only</span>`
                    }
                  </td>
                </tr>`;
                })
                .join("") || `<tr><td colspan="7">No matching employees found.</td></tr>`
            }
          </tbody>
        </table>
      </div>
    </div>

    <div class="panel-card">
      <div class="panel-header">
        <h3>Pre-Provisioned Employee Invites (${invites.filter((i) => i.status === "INVITED").length} Pending)</h3>
      </div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Email</th><th>Name &amp; EMP ID</th><th>Assigned Role</th><th>Branch / Area</th><th>Status</th><th>Action</th></tr></thead>
          <tbody>
            ${
              invites
                .map(
                  (inv) => `
              <tr>
                <td><strong>${esc(inv.email)}</strong></td>
                <td>${esc(inv.name)}<br><small>${esc(inv.employeeId)}</small></td>
                <td><span class="badge ${esc(inv.role)}">${esc(inv.role)}</span> · ${esc(inv.designation)}</td>
                <td>${esc(inv.branchName)} · ${esc(inv.area || "—")}</td>
                <td><span class="badge ${esc(inv.status)}">${esc(inv.status)}</span></td>
                <td>
                  ${canManage ? `<button class="btn btn-danger btn-sm btn-del-invite" data-id="${esc(inv.id)}">Revoke</button>` : "—"}
                </td>
              </tr>`
                )
                .join("") || `<tr><td colspan="6">No employee invites created yet.</td></tr>`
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

  container.querySelector("#btnOpenInviteModal")?.addEventListener("click", () => {
    const branchOpts = branches.map((b) => `<option value="${esc(b.id)}">${esc(b.name)} (${esc(b.code)})</option>`).join("");
    const mgrOpts = users.filter((u) => ["BM", "COO", "CEO", "ADMIN"].includes(u.role)).map((m) => `<option value="${esc(m.userId)}">${esc(m.name)} (${esc(m.role)})</option>`).join("");
    openModal(
      "Invite / Pre-Provision Employee",
      `
      <div class="grid-2" style="gap:12px;">
        <div><label class="field-label">Corporate Google Email *</label><input id="invEmail" class="input" type="email" placeholder="officer@company.com" /></div>
        <div><label class="field-label">Full Name *</label><input id="invName" class="input" placeholder="Priya Nair" /></div>
        <div><label class="field-label">Employee ID *</label><input id="invEmpId" class="input" placeholder="EMP-0245" /></div>
        <div><label class="field-label">Mobile</label><input id="invMobile" class="input" placeholder="9876543210" /></div>
        <div><label class="field-label">Role *</label>
          <select id="invRole">${DEFAULT_ROLES.map((r) => `<option value="${r.roleCode}">${r.roleCode} — ${esc(r.displayName)}</option>`).join("")}</select>
        </div>
        <div><label class="field-label">Designation *</label><input id="invDesig" class="input" value="Relationship Manager" /></div>
        <div><label class="field-label">Branch *</label><select id="invBranch">${branchOpts || `<option value="br_mumbai_west">Mumbai West</option>`}</select></div>
        <div><label class="field-label">Area</label><input id="invArea" class="input" placeholder="Andheri East" /></div>
        <div><label class="field-label">Reporting Manager</label><select id="invMgr"><option value="">Branch Manager</option>${mgrOpts}</select></div>
        <div><label class="field-label">Joining Date</label><input id="invJoinDate" class="input" type="date" value="${new Date().toISOString().slice(0, 10)}" /></div>
        <div><label class="field-label">Monthly Lead Target</label><input id="invTarget" class="input" type="number" value="20" /></div>
        <div><label class="field-label">Monthly Volume Target (₹)</label><input id="invVolTarget" class="input" type="number" value="5000000" /></div>
      </div>
      <div style="margin-top:14px;display:flex;justify-content:flex-end;gap:10px;">
        <button id="btnSaveInvite" class="btn btn-primary">Create Employee Invite</button>
      </div>
      `,
      (modalEl, close) => {
        modalEl.querySelector("#btnSaveInvite").addEventListener("click", async () => {
          const email = modalEl.querySelector("#invEmail").value.trim().toLowerCase();
          const name = modalEl.querySelector("#invName").value.trim();
          const employeeId = modalEl.querySelector("#invEmpId").value.trim().toUpperCase();
          if (!email || !name || !employeeId) return toast("Email, Name, and Employee ID are required.");
          const branchId = modalEl.querySelector("#invBranch").value;
          const branchObj = branches.find((b) => b.id === branchId);
          const mgrUid = modalEl.querySelector("#invMgr").value;
          const mgrObj = users.find((u) => u.userId === mgrUid);
          const inviteId = normalizeInviteId(email);
          const payload = {
            email,
            name,
            employeeId,
            mobile: modalEl.querySelector("#invMobile").value.trim() || "9876543210",
            role: modalEl.querySelector("#invRole").value,
            designation: modalEl.querySelector("#invDesig").value.trim() || "Field Officer",
            branchId: branchObj?.id || branchId || "br_mumbai_west",
            branchName: branchObj?.name || "Mumbai West",
            area: modalEl.querySelector("#invArea").value.trim(),
            reportsTo: mgrObj?.name || "Branch Manager",
            reportsToUid: mgrObj?.userId || "",
            joiningDate: modalEl.querySelector("#invJoinDate").value,
            monthlyTarget: Number(modalEl.querySelector("#invTarget").value || 20),
            monthlyVolumeTarget: Number(modalEl.querySelector("#invVolTarget").value || 5000000),
            status: "INVITED",
            invitedBy: state.user.uid,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp()
          };
          await setDoc(doc(db, "employee_invites", inviteId), payload);
          await writeAuditLog(db, {
            actorUid: state.user.uid,
            actorName: state.actorName,
            targetType: "EMPLOYEE_INVITE",
            targetId: inviteId,
            action: "INVITE_CREATED",
            newValue: { email, role: payload.role, branchName: payload.branchName },
            reason: `Pre-provisioned ${name} (${email}) as ${payload.role}`,
            category: "EMPLOYEE"
          });
          toast(`Invite created for ${email}. Role/Branch auto-apply on Google sign-in.`);
          close();
        });
      }
    );
  });

  container.querySelectorAll(".btn-edit-emp").forEach((btn) => {
    btn.addEventListener("click", () => {
      const u = users.find((x) => x.userId === btn.dataset.uid);
      if (!u) return;
      const branchOpts = branches.map((b) => `<option value="${esc(b.id)}" ${u.branchId === b.id ? "selected" : ""}>${esc(b.name)}</option>`).join("");
      openModal(
        `Edit Employee — ${u.name}`,
        `
        <div class="grid-2" style="gap:12px;">
          <div><label class="field-label">Role</label>
            <select id="edRole">${DEFAULT_ROLES.map((r) => `<option value="${r.roleCode}" ${u.role === r.roleCode ? "selected" : ""}>${r.roleCode} — ${esc(r.displayName)}</option>`).join("")}</select>
          </div>
          <div><label class="field-label">Designation</label><input id="edDesig" class="input" value="${esc(u.designation)}" /></div>
          <div><label class="field-label">Branch</label><select id="edBranch">${branchOpts}</select></div>
          <div><label class="field-label">Area</label><input id="edArea" class="input" value="${esc(u.area || "")}" /></div>
          <div><label class="field-label">Reports To</label><input id="edReportsTo" class="input" value="${esc(u.reportsTo || "")}" /></div>
          <div><label class="field-label">Joining Date</label><input id="edJoinDate" class="input" type="date" value="${esc(u.joiningDate || "")}" /></div>
          <div><label class="field-label">Monthly Lead Target</label><input id="edTarget" class="input" type="number" value="${u.monthlyTarget || 20}" /></div>
          <div><label class="field-label">Monthly Volume Target (₹)</label><input id="edVol" class="input" type="number" value="${u.monthlyVolumeTarget || 5000000}" /></div>
        </div>
        <div style="margin-top:12px;">
          <label class="field-label">Mandatory Audit Reason *</label>
          <input id="edReason" class="input" placeholder="e.g., Promoted to Branch Manager for Mumbai West" />
        </div>
        <div style="margin-top:14px;display:flex;justify-content:flex-end;">
          <button id="btnSaveEmpEdit" class="btn btn-primary">Save &amp; Log Audit</button>
        </div>
        `,
        (modalEl, close) => {
          modalEl.querySelector("#btnSaveEmpEdit").addEventListener("click", async () => {
            const reason = modalEl.querySelector("#edReason").value.trim();
            if (reason.length < 3) return toast("Mandatory audit reason (min 3 chars) is required.");
            const newRole = modalEl.querySelector("#edRole").value;
            const branchId = modalEl.querySelector("#edBranch").value;
            const branchObj = branches.find((b) => b.id === branchId);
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
            await updateDoc(doc(db, "users", u.userId), updates);
            // Sync /admins/{uid} when ADMIN role granted or revoked
            if (newRole === "ADMIN") {
              await setDoc(doc(db, "admins", u.userId), { email: u.email, grantedBy: state.user.uid, createdAt: serverTimestamp() });
            } else if (u.role === "ADMIN" && newRole !== "ADMIN" && u.userId !== state.user.uid) {
              await deleteDoc(doc(db, "admins", u.userId)).catch(() => {});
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
          });
        }
      );
    });
  });

  container.querySelectorAll(".btn-toggle-emp").forEach((btn) => {
    btn.addEventListener("click", () => {
      const u = users.find((x) => x.userId === btn.dataset.uid);
      const nextStatus = btn.dataset.next;
      if (!u) return;
      if (u.userId === state.user.uid && nextStatus === "INACTIVE") {
        return toast("Safety guard: You cannot deactivate your own active Admin account.");
      }
      openModal(
        `${nextStatus === "INACTIVE" ? "Deactivate" : "Activate"} ${u.name}`,
        `
        <p style="font-size:13px;color:var(--text-secondary);margin-bottom:12px;">
          ${nextStatus === "INACTIVE" ? "Deactivated users are immediately blocked by Firestore security rules across Android and Web." : "Restores active access across Android and Web."}
        </p>
        <label class="field-label">Mandatory Reason *</label>
        <input id="toggleReason" class="input" placeholder="e.g., Employee resigned / access suspended" />
        <div style="margin-top:14px;display:flex;justify-content:flex-end;">
          <button id="btnConfirmToggle" class="btn ${nextStatus === "INACTIVE" ? "btn-danger" : "btn-success"}">Confirm ${nextStatus}</button>
        </div>
        `,
        (modalEl, close) => {
          modalEl.querySelector("#btnConfirmToggle").addEventListener("click", async () => {
            const reason = modalEl.querySelector("#toggleReason").value.trim();
            if (reason.length < 3) return toast("Audit reason required.");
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
            toast(`${u.name} marked ${nextStatus}`);
            close();
          });
        }
      );
    });
  });

  container.querySelectorAll(".btn-override-emp").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.permTab = "overrides";
      state.selectedPermUid = btn.dataset.uid;
      state.setSection("permissions");
    });
  });

  container.querySelectorAll(".btn-del-invite").forEach((btn) => {
    btn.addEventListener("click", async () => {
      await deleteDoc(doc(db, "employee_invites", btn.dataset.id));
      await writeAuditLog(db, {
        actorUid: state.user.uid,
        actorName: state.actorName,
        targetType: "EMPLOYEE_INVITE",
        targetId: btn.dataset.id,
        action: "INVITE_REVOKED",
        reason: "Revoked pending employee invite",
        category: "EMPLOYEE"
      });
      toast("Invite revoked.");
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
          <p style="font-size:12px;color:var(--text-muted);">Supported roles across Android App, Staff Web App, and Admin Panel: RM, LO, BM, CPA, COO, CEO, ADMIN.</p>
        </div>
      </div>
      <div class="grid-3">
        ${roles
          .slice()
          .sort((a, b) => (a.rank || 0) - (b.rank || 0))
          .map((r) => {
            const count = users.filter((u) => u.role === r.roleCode).length;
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
                <button class="btn btn-outline btn-sm btn-config-role" data-role="${esc(r.roleCode)}">Configure</button>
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

/* ==================== D. CENTRALIZED PERMISSION CONTROL CENTER ==================== */
export function renderPermissionsModule(container, state, db, toast, openModal) {
  const canEditPerms = state.isAdmin || can(state, "permissions.manage", "edit").allowed;
  const activeTab = state.permTab || "role_matrix";
  const selectedRole = state.selectedPermRole || "RM";
  const users = state.users || [];
  const selectedUid = state.selectedPermUid || (users[0]?.userId || "");
  const selectedUser = users.find((u) => u.userId === selectedUid);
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
          <h3>Centralized Permission Control Center</h3>
          <p style="font-size:12px;color:var(--text-muted);">
            Live RBAC matrix synced across Android App, Staff Web App, and Admin Panel. Overrides never bypass Firestore Security Rules.
          </p>
        </div>
      </div>

      <div class="subtabs">
        <button class="subtab-btn ${activeTab === "role_matrix" ? "active" : ""}" data-ptab="role_matrix">Role Permission Matrix</button>
        <button class="subtab-btn ${activeTab === "overrides" ? "active" : ""}" data-ptab="overrides">Employee Overrides</button>
        <button class="subtab-btn ${activeTab === "killswitch" ? "active" : ""}" data-ptab="killswitch">Global Feature Kill-Switches</button>
        <button class="subtab-btn ${activeTab === "history" ? "active" : ""}" data-ptab="history">Permission Change History</button>
      </div>

      ${
        activeTab === "role_matrix"
          ? `
        <div class="toolbar">
          <select id="permRoleSelect">
            ${DEFAULT_ROLES.map((r) => `<option value="${r.roleCode}" ${selectedRole === r.roleCode ? "selected" : ""}>Role: ${r.roleCode} — ${esc(r.displayName)}</option>`).join("")}
          </select>
          <input id="permSearchInput" class="input" placeholder="Search feature or permKey..." value="${esc(state.filters.permSearch || "")}" />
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
                <th>Actions (view / create / edit / delete / approve / reject / export)</th>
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
                      <div style="display:flex;flex-wrap:wrap;gap:6px;max-width:260px;">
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
          <select id="permEmpSelect">
            ${users.map((u) => `<option value="${esc(u.userId)}" ${selectedUid === u.userId ? "selected" : ""}>${esc(u.name)} (${esc(u.role)} · ${esc(u.branchName)})</option>`).join("")}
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
                      <td>
                        <strong>${esc(item.featureName)}</strong><br>
                        <code>${esc(item.permKey)}</code>
                      </td>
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
            : `<p style="color:var(--text-muted);">No employees available.</p>`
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
                  .join("") || `<tr><td colspan="5">No permission change history recorded yet.</td></tr>`
              }
            </tbody>
          </table>
        </div>
      `
      }
    </div>
  `;

  // Sub-tab listeners
  container.querySelectorAll("[data-ptab]").forEach((b) => {
    b.addEventListener("click", () => {
      state.permTab = b.dataset.ptab;
      renderPermissionsModule(container, state, db, toast, openModal);
    });
  });
  container.querySelector("#permRoleSelect")?.addEventListener("change", (e) => {
    state.selectedPermRole = e.target.value;
    renderPermissionsModule(container, state, db, toast, openModal);
  });
  container.querySelector("#permEmpSelect")?.addEventListener("change", (e) => {
    state.selectedPermUid = e.target.value;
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
    btn.addEventListener("click", async () => {
      const pkey = btn.dataset.pkey;
      const row = btn.closest("tr");
      const effect = row.querySelector(".perm-effect-sel").value;
      const scope = row.querySelector(".perm-scope-sel").value;
      const actions = {};
      for (const act of ALL_ACTIONS) actions[act] = false;
      row.querySelectorAll(".perm-act-chk").forEach((chk) => {
        actions[chk.dataset.act] = chk.checked;
      });
      const reason = prompt(`Audit Reason for updating ${selectedRole} -> ${pkey}:`, `Updated ${pkey} to ${effect} (${scope})`);
      if (!reason || reason.trim().length < 3) return toast("Cancelled: Audit reason is mandatory.");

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
        reason: reason.trim(),
        category: "PERMISSION"
      });
      toast(`Saved ${selectedRole} permission for ${pkey}.`);
    });
  });

  // Bulk apply role permissions
  const handleBulkRolePerm = async (effect) => {
    const checked = Array.from(container.querySelectorAll(".chk-perm-row:checked")).map((c) => c.value);
    if (!checked.length) return toast("Select at least one permission checkbox first.");
    const reason = prompt(`Bulk ${effect} ${checked.length} permission(s) for role ${selectedRole}. Enter audit reason:`, `Bulk ${effect} on ${selectedRole}`);
    if (!reason || reason.trim().length < 3) return toast("Audit reason required.");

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
      reason: reason.trim(),
      category: "PERMISSION"
    });
    toast(`Bulk ${effect} applied to ${checked.length} features for ${selectedRole}.`);
  };
  container.querySelector("#btnBulkAllowSelected")?.addEventListener("click", () => handleBulkRolePerm("ALLOW"));
  container.querySelector("#btnBulkDenySelected")?.addEventListener("click", () => handleBulkRolePerm("DENY"));

  // Employee override save / reset
  container.querySelectorAll(".btn-save-ov").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (!selectedUser) return;
      const pkey = btn.dataset.pkey;
      const row = btn.closest("tr");
      const effect = row.querySelector(".ov-effect-sel").value;
      const scope = row.querySelector(".ov-scope-sel").value;
      const actions = {};
      for (const act of ALL_ACTIONS) actions[act] = false;
      row.querySelectorAll(".ov-act-chk").forEach((chk) => { actions[chk.dataset.act] = chk.checked; });
      const reason = prompt(`Audit Reason for overriding ${selectedUser.name} -> ${pkey}:`, `Employee override: ${effect} ${pkey}`);
      if (!reason || reason.trim().length < 3) return toast("Audit reason required.");

      const nextOverrides = { ...userOverrides, [pkey]: { effect, actions, scope, reason: reason.trim() } };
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
        reason: reason.trim(),
        category: "PERMISSION"
      });
      toast(`Override saved for ${selectedUser.name}.`);
    });
  });

  container.querySelectorAll(".btn-clear-ov").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (!selectedUser) return;
      const pkey = btn.dataset.pkey;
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
      toast(`Override removed; inherited ${selectedUser.role} role default restored.`);
    });
  });

  // Feature Kill-Switch
  container.querySelectorAll(".btn-kill-toggle").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const pkey = btn.dataset.pkey;
      const nextEnabled = btn.dataset.next === "true";
      const cat = catalogList.find((c) => c.permKey === pkey);
      const reason = prompt(`Mandatory Audit Reason to ${nextEnabled ? "ENABLE" : "DISABLE GLOBALLY"} feature ${pkey}:`, `${nextEnabled ? "Re-enabled" : "Emergency kill-switch disabled"} ${pkey}`);
      if (!reason || reason.trim().length < 3) return toast("Audit reason required.");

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
        reason: reason.trim(),
        category: "PERMISSION"
      });
      toast(`${pkey} is now ${nextEnabled ? "ENABLED" : "DISABLED GLOBALLY"}.`);
    });
  });
}

/* ==================== E. BRANCH & AREA MANAGEMENT ==================== */
export function renderBranchesModule(container, state, db, toast) {
  const canManage = can(state, "branches.manage", "edit").allowed;
  const branches = state.branches || [];
  const areas = state.areas || [];
  const users = state.users || [];
  const leads = state.leads || [];
  const selBranchId = state.selectedBranchId || branches[0]?.id || "";
  const selBranch = branches.find((b) => b.id === selBranchId);

  container.innerHTML = `
    <div class="grid-2">
      <div class="panel-card">
        <div class="panel-header">
          <h3>Branches Directory (${branches.length})</h3>
        </div>
        ${
          canManage
            ? `
          <div class="grid-2" style="gap:8px;margin-bottom:12px;">
            <input id="brName" class="input" placeholder="Branch Name (e.g., Pune Central)" />
            <input id="brCode" class="input" placeholder="Code (e.g., PUN-01)" />
            <input id="brCity" class="input" placeholder="City" />
            <input id="brState" class="input" placeholder="State" />
          </div>
          <button id="btnAddBranch" class="btn btn-primary btn-sm" style="margin-bottom:14px;">+ Save New Branch</button>
        `
            : ""
        }
        <div class="table-wrap">
          <table>
            <thead><tr><th>Branch</th><th>Manager</th><th>Staff / Leads</th><th>Status</th><th>Action</th></tr></thead>
            <tbody>
              ${
                branches
                  .map((b) => {
                    const stCount = users.filter((u) => u.branchId === b.id).length;
                    const ldCount = leads.filter((l) => l.branchId === b.id).length;
                    return `
                  <tr>
                    <td><strong>${esc(b.name)}</strong><br><small>${esc(b.code)} · ${esc(b.city)}, ${esc(b.state)}</small></td>
                    <td>${esc(b.managerName || "Unassigned")}</td>
                    <td>${stCount} Staff · ${ldCount} Leads</td>
                    <td><span class="badge ${b.active ? "ACTIVE" : "INACTIVE"}">${b.active ? "ACTIVE" : "INACTIVE"}</span></td>
                    <td>
                      <button class="btn btn-outline btn-sm btn-sel-branch" data-id="${esc(b.id)}">Areas</button>
                      ${canManage ? `<button class="btn btn-outline btn-sm btn-tog-branch" data-id="${esc(b.id)}" data-active="${!b.active}">${b.active ? "Disable" : "Enable"}</button>` : ""}
                    </td>
                  </tr>`;
                  })
                  .join("") || `<tr><td colspan="5">No branches found.</td></tr>`
              }
            </tbody>
          </table>
        </div>
      </div>

      <div class="panel-card">
        <div class="panel-header">
          <h3>Areas &amp; PIN Mapping ${selBranch ? `— ${esc(selBranch.name)}` : ""}</h3>
        </div>
        ${
          selBranch && canManage
            ? `
          <div style="display:flex;gap:8px;margin-bottom:12px;">
            <input id="arName" class="input" placeholder="Area Name (e.g., Kothrud)" />
            <input id="arPin" class="input" placeholder="PIN (6 digits)" style="max-width:130px;" />
            <button id="btnAddArea" class="btn btn-orange btn-sm">Add Area</button>
          </div>
        `
            : ""
        }
        <div class="table-wrap">
          <table>
            <thead><tr><th>Area Name</th><th>PIN Code</th><th>Status</th></tr></thead>
            <tbody>
              ${
                areas
                  .map(
                    (a) => `
                <tr>
                  <td><strong>${esc(a.name)}</strong></td>
                  <td><code>${esc(a.pinCode)}</code></td>
                  <td><span class="badge ${a.active ? "ACTIVE" : "INACTIVE"}">${a.active ? "ACTIVE" : "INACTIVE"}</span></td>
                </tr>`
                  )
                  .join("") || `<tr><td colspan="3">Select a branch or add an area.</td></tr>`
              }
            </tbody>
          </table>
        </div>
      </div>
    </div>
  `;

  container.querySelector("#btnAddBranch")?.addEventListener("click", async () => {
    const name = container.querySelector("#brName").value.trim();
    const code = container.querySelector("#brCode").value.trim().toUpperCase();
    const city = container.querySelector("#brCity").value.trim();
    const st = container.querySelector("#brState").value.trim();
    if (!name || !code || !city || !st) return toast("All branch fields are required.");
    const id = "br_" + code.toLowerCase().replace(/[^a-z0-9]/g, "_");
    await setDoc(doc(db, "branches", id), { name, code, city, state: st, active: true, createdAt: serverTimestamp() });
    await writeAuditLog(db, {
      actorUid: state.user.uid,
      actorName: state.actorName,
      targetType: "BRANCH",
      targetId: id,
      action: "BRANCH_CREATED",
      newValue: { name, code, city, state: st },
      reason: `Created branch ${name} (${code})`,
      category: "BRANCH"
    });
    toast(`Branch ${name} saved.`);
  });

  container.querySelectorAll(".btn-sel-branch").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.selectBranch(btn.dataset.id);
    });
  });

  container.querySelectorAll(".btn-tog-branch").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const next = btn.dataset.active === "true";
      await updateDoc(doc(db, "branches", btn.dataset.id), { active: next, updatedAt: serverTimestamp() });
      await writeAuditLog(db, {
        actorUid: state.user.uid,
        actorName: state.actorName,
        targetType: "BRANCH",
        targetId: btn.dataset.id,
        action: next ? "BRANCH_ENABLED" : "BRANCH_DISABLED",
        reason: `Toggled branch status to ${next ? "ACTIVE" : "INACTIVE"}`,
        category: "BRANCH"
      });
      toast("Branch status updated.");
    });
  });

  container.querySelector("#btnAddArea")?.addEventListener("click", async () => {
    if (!selBranch) return;
    const name = container.querySelector("#arName").value.trim();
    const pinCode = container.querySelector("#arPin").value.trim();
    if (!name || pinCode.length < 4) return toast("Valid Area Name and PIN Code required.");
    const areaRef = doc(collection(db, "branches", selBranch.id, "areas"));
    await setDoc(areaRef, { branchId: selBranch.id, name, pinCode, active: true, createdAt: serverTimestamp() });
    toast(`Area ${name} added to ${selBranch.name}.`);
  });
}

/* ==================== F. LEAD MANAGEMENT ADMIN ==================== */
export function renderLeadsAdminModule(container, state, db, toast, openModal) {
  const leads = state.leads || [];
  const users = state.users || [];
  const branches = state.branches || [];
  const canReassign = can(state, "leads.reassign", "edit").allowed;
  const canEdit = can(state, "leads.edit", "edit").allowed;
  const canUnmask = can(state, "kyc.pan_unmask", "view").allowed;

  const q = (state.filters.leadSearch || "").toLowerCase();
  const stFilter = state.filters.leadStatus || "ALL";
  const brFilter = state.filters.leadBranch || "ALL";
  const overdueOnly = Boolean(state.filters.overdueOnly);
  const nowMs = Date.now();

  const filtered = leads.filter((l) => {
    const okSt = stFilter === "ALL" || l.status === stFilter;
    const okBr = brFilter === "ALL" || l.branchId === brFilter;
    const followMs = l.nextFollowUpAt?.seconds ? l.nextFollowUpAt.seconds * 1000 : 0;
    const isOverdue = followMs > 0 && followMs < nowMs && !["DISBURSED", "REJECTED"].includes(l.status);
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
          <p style="font-size:12px;color:var(--text-muted);">Scope: ${esc(can(state, "leads.view", "view").scope)} · Filter overdue leads, reassign ownership, or review full file history.</p>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          ${canReassign ? `<button id="btnBulkReassign" class="btn btn-primary btn-sm">Bulk Reassign (${state.selectedLeadIds.size})</button>` : ""}
          ${canEdit ? `<button id="btnBulkReject" class="btn btn-danger btn-sm">Bulk Reject (${state.selectedLeadIds.size})</button>` : ""}
          <button id="btnExportLeadsCsv" class="btn btn-outline btn-sm">Export CSV</button>
        </div>
      </div>

      <div class="toolbar">
        <input id="ldSearch" class="input" placeholder="Search customer, lead #, mobile, owner..." value="${esc(state.filters.leadSearch || "")}" />
        <select id="ldStatus">
          <option value="ALL">All Stages</option>
          ${["NEW", "CONTACTED", "INTERESTED", "DOCUMENTS", "UNDERWRITING", "APPROVED", "DISBURSED", "REJECTED"].map((s) => `<option value="${s}" ${stFilter === s ? "selected" : ""}>${s}</option>`).join("")}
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
              <th>Stage</th>
              <th>Action</th>
            </tr>
          </thead>
          <tbody>
            ${
              filtered
                .map((l) => {
                  const checked = state.selectedLeadIds.has(l.id);
                  return `
                <tr>
                  <td><input type="checkbox" class="chk-lead-row" value="${esc(l.id)}" ${checked ? "checked" : ""} /></td>
                  <td><strong>${esc(l.leadNumber)}</strong><br><small style="color:var(--text-muted);">${fmtTs(l.createdAt)}</small></td>
                  <td><strong>${esc(l.customerName)}</strong><br><small style="color:var(--text-muted);">${esc(l.mobile)} · PAN: ${maskPan(l.panNumber)}</small></td>
                  <td><strong>${fmtInr(l.loanAmount)}</strong><br><small>${esc(l.product)}</small></td>
                  <td>${esc(l.branchName)}<br><small>${esc(l.area)}</small></td>
                  <td>${esc(l.ownerName)}</td>
                  <td><span class="badge ${esc(l.status)}">${esc(l.status)}</span></td>
                  <td><button class="btn btn-primary btn-sm btn-open-lead" data-id="${esc(l.id)}">Manage</button></td>
                </tr>`;
                })
                .join("") || `<tr><td colspan="8">No matching leads found.</td></tr>`
            }
          </tbody>
        </table>
      </div>
    </div>
  `;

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
    const activeStaff = users.filter((u) => (u.status || "ACTIVE") === "ACTIVE");
    openModal(
      `Bulk Reassign ${state.selectedLeadIds.size} Lead(s)`,
      `
      <label class="field-label">New Lead Owner *</label>
      <select id="bulkOwner">${activeStaff.map((u) => `<option value="${esc(u.userId)}">${esc(u.name)} (${esc(u.role)} · ${esc(u.branchName)})</option>`).join("")}</select>
      <label class="field-label" style="margin-top:12px;">Mandatory Audit Reason *</label>
      <input id="bulkReassignReason" class="input" placeholder="e.g., Territory workload rebalancing" />
      <div style="margin-top:14px;display:flex;justify-content:flex-end;">
        <button id="btnConfirmBulkReassign" class="btn btn-primary">Confirm Bulk Reassign</button>
      </div>
      `,
      (modalEl, close) => {
        modalEl.querySelector("#btnConfirmBulkReassign").addEventListener("click", async () => {
          const newUid = modalEl.querySelector("#bulkOwner").value;
          const reason = modalEl.querySelector("#bulkReassignReason").value.trim();
          if (reason.length < 3) return toast("Audit reason required.");
          const newOwner = activeStaff.find((u) => u.userId === newUid);
          if (!newOwner) return;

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
        });
      }
    );
  });

  container.querySelector("#btnBulkReject")?.addEventListener("click", () => {
    if (!state.selectedLeadIds.size) return toast("Select at least one lead.");
    openModal(
      `Bulk Reject ${state.selectedLeadIds.size} Lead(s)`,
      `
      <label class="field-label">Mandatory Rejection Reason *</label>
      <input id="bulkRejectReason" class="input" placeholder="e.g., Duplicate / unserviceable pin code" />
      <div style="margin-top:14px;display:flex;justify-content:flex-end;">
        <button id="btnConfirmBulkReject" class="btn btn-danger">Confirm Bulk Reject</button>
      </div>
      `,
      (modalEl, close) => {
        modalEl.querySelector("#btnConfirmBulkReject").addEventListener("click", async () => {
          const reason = modalEl.querySelector("#bulkRejectReason").value.trim();
          if (reason.length < 3) return toast("Rejection reason required.");
          const batch = writeBatch(db);
          for (const lid of state.selectedLeadIds) {
            const lead = leads.find((x) => x.id === lid);
            if (!lead) continue;
            batch.update(doc(db, "leads", lid), { status: "REJECTED", lastRemark: reason.slice(0, 400), updatedAt: serverTimestamp() });
            batch.set(doc(collection(db, "leads", lid, "history")), {
              ownerId: lead.ownerId,
              type: "BULK_REJECTED",
              status: "REJECTED",
              remark: reason.slice(0, 400),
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
          toast("Selected leads rejected.");
          close();
        });
      }
    );
  });

  // Lead Detail Modal
  container.querySelectorAll(".btn-open-lead").forEach((btn) => {
    btn.addEventListener("click", () => {
      const lead = leads.find((l) => l.id === btn.dataset.id);
      if (!lead) return;
      openLeadManagementModal(lead, state, db, toast, openModal, canEdit, canReassign, canUnmask);
    });
  });
}

function openLeadManagementModal(lead, state, db, toast, openModal, canEdit, canReassign, canUnmask) {
  const activeStaff = (state.users || []).filter((u) => (u.status || "ACTIVE") === "ACTIVE");
  const canReviewKyc = can(state, "kyc.review", "approve").allowed;
  openModal(
    `Lead ${lead.leadNumber} — ${lead.customerName}`,
    `
    <div class="grid-3" style="margin-bottom:14px;background:var(--bg-subtle);padding:12px;border-radius:12px;border:1px solid var(--border);">
      <div><small class="field-label">Customer / Mobile</small><strong>${esc(lead.customerName)}</strong><br>${esc(lead.mobile)}</div>
      <div><small class="field-label">PAN (Protected)</small><span id="modalPanText">${maskPan(lead.panNumber)}</span> ${canUnmask && lead.panNumber ? `<button id="btnRevealPan" class="btn btn-outline btn-sm" style="margin-left:6px;">Reveal</button>` : ""}</div>
      <div><small class="field-label">Product &amp; Amount</small><strong>${fmtInr(lead.loanAmount)}</strong><br>${esc(lead.product)}</div>
    </div>

    <div class="grid-2" style="gap:12px;margin-bottom:14px;">
      <div>
        <label class="field-label">Stage</label>
        <select id="ldEditStatus" ${!canEdit ? "disabled" : ""}>
          ${["NEW", "CONTACTED", "INTERESTED", "DOCUMENTS", "UNDERWRITING", "APPROVED", "DISBURSED", "REJECTED"].map((s) => `<option value="${s}" ${lead.status === s ? "selected" : ""}>${s}</option>`).join("")}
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
    <label class="field-label">Update / Audit Remark *</label>
    <input id="ldEditRemark" class="input" placeholder="Enter reason for status/owner/disbursement update" />
    ${canEdit || canReassign ? `<div style="margin-top:10px;display:flex;justify-content:flex-end;"><button id="btnSaveLeadAdmin" class="btn btn-primary">Save Lead Update</button></div>` : ""}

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

      modalEl.querySelector("#btnSaveLeadAdmin")?.addEventListener("click", async () => {
        const nextStatus = modalEl.querySelector("#ldEditStatus").value;
        const nextOwnerId = modalEl.querySelector("#ldEditOwner").value;
        const remark = modalEl.querySelector("#ldEditRemark").value.trim();
        if (remark.length < 3) return toast("Audit remark (min 3 chars) is required.");
        const newOwner = activeStaff.find((u) => u.userId === nextOwnerId);
        const sanc = modalEl.querySelector("#ldEditSanc").value ? Number(modalEl.querySelector("#ldEditSanc").value) : null;
        const disb = modalEl.querySelector("#ldEditDisb").value ? Number(modalEl.querySelector("#ldEditDisb").value) : null;
        const reassigned = newOwner && newOwner.userId !== lead.ownerId;
        const updates = {
          status: nextStatus,
          ownerId: newOwner?.userId || lead.ownerId,
          ownerName: newOwner?.name || lead.ownerName,
          lastRemark: remark.slice(0, 400),
          updatedAt: serverTimestamp()
        };
        if (sanc !== null) updates.sanctionedAmount = sanc;
        if (disb !== null) {
          updates.disbursedAmount = disb;
          if (!lead.disbursedAt) updates.disbursedAt = serverTimestamp();
        }
        await updateDoc(doc(db, "leads", lead.id), updates);
        await setDoc(doc(collection(db, "leads", lead.id, "history")), {
          ownerId: updates.ownerId,
          type: reassigned ? "REASSIGNED" : "STATUS_CHANGE",
          status: nextStatus,
          remark: remark.slice(0, 400),
          actorName: state.actorName,
          actorId: state.user.uid,
          createdAt: serverTimestamp()
        });
        await writeAuditLog(db, {
          actorUid: state.user.uid,
          actorName: state.actorName,
          targetType: "LEAD",
          targetId: lead.id,
          action: reassigned ? "LEAD_REASSIGNED" : "LEAD_UPDATED",
          previousValue: { status: lead.status, ownerId: lead.ownerId },
          newValue: { status: nextStatus, ownerId: updates.ownerId },
          reason: remark,
          category: "LEAD"
        });
        toast(`Lead ${lead.leadNumber} saved.`);
        close();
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
          b.addEventListener("click", async () => {
            const st = b.dataset.st;
            const docItem = docs.find((x) => x.id === b.dataset.docid);
            const reason = prompt(`Mandatory audit remark to mark ${docItem.docType} as ${st}:`, st === "VERIFIED" ? "KYC clear & verified" : "Blurry image / mismatch, re-upload required");
            if (!reason || reason.trim().length < 3) return toast("Audit remark required.");
            await updateDoc(doc(db, "leads", lead.id, "documents", docItem.id), {
              verificationStatus: st,
              rejectionReason: st === "REJECTED" ? reason.trim() : "",
              reviewedBy: state.actorName.slice(0, 100),
              updatedAt: serverTimestamp()
            });
            await setDoc(doc(collection(db, "leads", lead.id, "history")), {
              ownerId: lead.ownerId,
              type: "KYC_REVIEW",
              status: lead.status,
              remark: `${docItem.docType} marked ${st} — ${reason.trim()}`.slice(0, 400),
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
                message: reason.trim().slice(0, 400),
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
              reason: reason.trim(),
              category: "KYC"
            });
            toast(`Document marked ${st}.`);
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

/* ==================== G. KYC MANAGEMENT ==================== */
export function renderKycModule(container, state, db, toast, openModal) {
  const leads = state.leads || [];
  const kycQueue = leads.filter((l) => ["DOCUMENTS", "UNDERWRITING", "NEW", "CONTACTED", "INTERESTED", "APPROVED"].includes(l.status));
  const canEdit = can(state, "leads.edit", "edit").allowed;
  const canReassign = can(state, "leads.reassign", "edit").allowed;
  const canUnmask = can(state, "kyc.pan_unmask", "view").allowed;

  container.innerHTML = `
    <div class="panel-card">
      <div class="panel-header">
        <div>
          <h3>KYC &amp; Compliance Review Queue</h3>
          <p style="font-size:12px;color:var(--text-muted);">PAN masking is enforced by default. Every PAN reveal and KYC approval/rejection writes an immutable audit trail.</p>
        </div>
      </div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Lead #</th><th>Customer</th><th>PAN (Masked)</th><th>Stage</th><th>Branch &amp; Owner</th><th>Review</th></tr></thead>
          <tbody>
            ${
              kycQueue
                .map(
                  (l) => `
              <tr>
                <td><strong>${esc(l.leadNumber)}</strong></td>
                <td>${esc(l.customerName)}<br><small>${esc(l.mobile)}</small></td>
                <td><code>${maskPan(l.panNumber)}</code></td>
                <td><span class="badge ${esc(l.status)}">${esc(l.status)}</span></td>
                <td>${esc(l.branchName)} · ${esc(l.ownerName)}</td>
                <td><button class="btn btn-primary btn-sm btn-review-kyc" data-id="${esc(l.id)}">Inspect &amp; Verify KYC</button></td>
              </tr>`
                )
                .join("") || `<tr><td colspan="6">No leads waiting in KYC queue.</td></tr>`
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

/* ==================== H. REPORTS & ANALYTICS ==================== */
export function renderReportsModule(container, state, db, toast) {
  const leads = state.leads || [];
  const users = state.users || [];
  const branches = state.branches || [];
  const attendance = state.attendance || [];
  const visits = state.visits || [];
  const activeRep = state.reportTab || "employee";
  const canExport = can(state, "reports.export", "export").allowed;

  let headers = [];
  let rows = [];
  let filename = `flms_report_${activeRep}.csv`;

  if (activeRep === "employee") {
    headers = ["Employee", "Role", "Branch", "Monthly Target", "Leads Created", "Approved", "Disbursed", "Disbursed Volume"];
    rows = users.map((u) => {
      const ul = leads.filter((l) => l.ownerId === u.userId);
      const ap = ul.filter((l) => l.status === "APPROVED").length;
      const dbL = ul.filter((l) => l.status === "DISBURSED");
      const vol = dbL.reduce((s, l) => s + Number(l.disbursedAmount || l.loanAmount || 0), 0);
      return [u.name, u.role, u.branchName, u.monthlyTarget || 0, ul.length, ap, dbL.length, vol];
    });
  } else if (activeRep === "branch") {
    headers = ["Branch", "Code", "City", "Active Staff", "Total Leads", "Disbursed Leads", "Disbursed Volume"];
    rows = branches.map((b) => {
      const bl = leads.filter((l) => l.branchId === b.id);
      const st = users.filter((u) => u.branchId === b.id && (u.status || "ACTIVE") === "ACTIVE").length;
      const dbl = bl.filter((l) => l.status === "DISBURSED");
      const vol = dbl.reduce((s, l) => s + Number(l.disbursedAmount || l.loanAmount || 0), 0);
      return [b.name, b.code, b.city, st, bl.length, dbl.length, vol];
    });
  } else if (activeRep === "product") {
    headers = ["Product", "Total Leads", "Requested Volume", "Disbursed Count", "Disbursed Volume"];
    const prods = [...new Set(leads.map((l) => l.product || "Business Loan"))];
    rows = prods.map((p) => {
      const pl = leads.filter((l) => (l.product || "Business Loan") === p);
      const dbl = pl.filter((l) => l.status === "DISBURSED");
      return [p, pl.length, pl.reduce((s, l) => s + Number(l.loanAmount || 0), 0), dbl.length, dbl.reduce((s, l) => s + Number(l.disbursedAmount || l.loanAmount || 0), 0)];
    });
  } else if (activeRep === "attendance") {
    headers = ["Date", "Employee", "Branch", "Status", "Site Visits Logged"];
    rows = attendance.map((a) => [a.dateKey, a.employeeName, a.branchName, a.status, a.visitCount || 0]);
  } else if (activeRep === "conversion") {
    headers = ["Stage", "Count", "Pipeline Value"];
    rows = ["NEW", "CONTACTED", "INTERESTED", "DOCUMENTS", "UNDERWRITING", "APPROVED", "DISBURSED", "REJECTED"].map((st) => {
      const sl = leads.filter((l) => l.status === st);
      return [st, sl.length, sl.reduce((s, l) => s + Number(l.loanAmount || 0), 0)];
    });
  } else {
    headers = ["Lead #", "Customer", "Branch", "Owner", "Sanctioned", "Disbursed", "DSA Payout", "Status"];
    rows = leads.filter((l) => ["UNDERWRITING", "APPROVED", "DISBURSED"].includes(l.status)).map((l) => [l.leadNumber, l.customerName, l.branchName, l.ownerName, l.sanctionedAmount || 0, l.disbursedAmount || 0, l.dsaPayoutStatus || "NOT_APPLICABLE", l.status]);
  }

  container.innerHTML = `
    <div class="panel-card">
      <div class="panel-header">
        <div>
          <h3>Reports &amp; MIS Analytics</h3>
          <p style="font-size:12px;color:var(--text-muted);">Live operational metrics across ${leads.length} leads, ${attendance.length} attendance logs, and ${visits.length} site visits.</p>
        </div>
        <button id="btnRepExport" class="btn btn-primary btn-sm" ${!canExport ? "disabled title='Export permission denied'" : ""}>Export CSV Report</button>
      </div>
      <div class="subtabs">
        ${[
          ["employee", "Employee Performance"],
          ["branch", "Branch Performance"],
          ["product", "Product Analytics"],
          ["attendance", "Attendance Report"],
          ["conversion", "Conversion Funnel"],
          ["disbursement", "Credit & Disbursement"]
        ]
          .map(([k, lbl]) => `<button class="subtab-btn ${activeRep === k ? "active" : ""}" data-rtab="${k}">${lbl}</button>`)
          .join("")}
      </div>
      <div class="table-wrap">
        <table>
          <thead><tr>${headers.map((h) => `<th>${esc(h)}</th>`).join("")}</tr></thead>
          <tbody>
            ${rows.map((r) => `<tr>${r.map((c) => `<td>${esc(c)}</td>`).join("")}</tr>`).join("") || `<tr><td colspan="${headers.length}">No records available.</td></tr>`}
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

/* ==================== I. AUDIT & SECURITY CENTER ==================== */
export function renderAuditModule(container, state) {
  const logs = state.auditLogs || [];
  const authEvents = state.authEvents || [];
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

  container.innerHTML = `
    <div class="panel-card">
      <div class="panel-header">
        <div>
          <h3>Immutable Audit &amp; Security Center</h3>
          <p style="font-size:12px;color:var(--text-muted);">Firestore rules strictly block updates and deletes on /admin_audit_logs and /auth_events.</p>
        </div>
        <span class="badge ACTIVE">Append-Only Enforced</span>
      </div>
      <div class="toolbar">
        <input id="audSearch" class="input" placeholder="Search actor, action, target, reason..." value="${esc(state.filters.auditSearch || "")}" />
        <select id="audCat">
          <option value="ALL">All Categories</option>
          ${["PERMISSION", "EMPLOYEE", "KYC", "LEAD", "BRANCH", "REPORT", "SETTINGS"].map((c) => `<option value="${c}" ${cat === c ? "selected" : ""}>${c}</option>`).join("")}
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
                .join("") || `<tr><td colspan="6">No audit logs matched.</td></tr>`
            }
          </tbody>
        </table>
      </div>
    </div>

    <div class="panel-card">
      <div class="panel-header"><h3>Authentication &amp; Access Events (${authEvents.length})</h3></div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Timestamp</th><th>Email</th><th>Portal</th><th>Outcome</th><th>Details</th></tr></thead>
          <tbody>
            ${
              authEvents
                .slice(0, 25)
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
                .join("") || `<tr><td colspan="5">No recent auth events recorded.</td></tr>`
            }
          </tbody>
        </table>
      </div>
    </div>
  `;

  container.querySelector("#audSearch")?.addEventListener("input", (e) => {
    state.filters.auditSearch = e.target.value;
    renderAuditModule(container, state);
  });
  container.querySelector("#audCat")?.addEventListener("change", (e) => {
    state.filters.auditCat = e.target.value;
    renderAuditModule(container, state);
  });
}

/* ==================== J. SYSTEM SETTINGS ==================== */
export function renderSettingsModule(container, state, db, toast) {
  const canManage = can(state, "settings.manage", "edit").allowed;
  const sys = state.systemSettings || {
    companyName: "FLMS Enterprise Lending",
    defaultMonthlyLeadTarget: 20,
    defaultMonthlyVolumeTarget: 5000000,
    slaPendingDocsHours: 48,
    notificationsEnabled: true,
    panMaskingEnabled: true
  };
  const products = state.products || [];
  const dsas = state.dsas || [];
  const branches = state.branches || [];

  container.innerHTML = `
    <div class="panel-card">
      <div class="panel-header"><h3>Enterprise System Configuration</h3></div>
      <div class="grid-3">
        <div><label class="field-label">Company Display Name</label><input id="sysCompany" class="input" value="${esc(sys.companyName)}" ${!canManage ? "disabled" : ""} /></div>
        <div><label class="field-label">Default Monthly Lead Target</label><input id="sysLeadTarget" class="input" type="number" value="${sys.defaultMonthlyLeadTarget || 20}" ${!canManage ? "disabled" : ""} /></div>
        <div><label class="field-label">Default Monthly Volume (₹)</label><input id="sysVolTarget" class="input" type="number" value="${sys.defaultMonthlyVolumeTarget || 5000000}" ${!canManage ? "disabled" : ""} /></div>
        <div><label class="field-label">Pending Docs SLA (Hours)</label><input id="sysSla" class="input" type="number" value="${sys.slaPendingDocsHours || 48}" ${!canManage ? "disabled" : ""} /></div>
        <div>
          <label class="field-label">PAN Masking Policy</label>
          <select id="sysPanMask" ${!canManage ? "disabled" : ""}>
            <option value="true" ${sys.panMaskingEnabled !== false ? "selected" : ""}>Enforce PAN Masking</option>
            <option value="false" ${sys.panMaskingEnabled === false ? "selected" : ""}>Disabled</option>
          </select>
        </div>
        <div>
          <label class="field-label">System Notifications</label>
          <select id="sysNotif" ${!canManage ? "disabled" : ""}>
            <option value="true" ${sys.notificationsEnabled !== false ? "selected" : ""}>Enabled</option>
            <option value="false" ${sys.notificationsEnabled === false ? "selected" : ""}>Paused</option>
          </select>
        </div>
      </div>
      ${canManage ? `<div style="margin-top:14px;"><button id="btnSaveSystemSettings" class="btn btn-primary">Save Shared System Settings</button></div>` : ""}
    </div>

    <div class="grid-2">
      <div class="panel-card">
        <div class="panel-header"><h3>Loan Products Catalog (${products.length})</h3></div>
        ${
          canManage
            ? `
          <div class="grid-2" style="gap:8px;margin-bottom:10px;">
            <input id="catType" class="input" placeholder="Type (e.g., Unsecured)" />
            <input id="catCategory" class="input" placeholder="Category (e.g., MSME Finance)" />
            <input id="catProd" class="input" placeholder="Product (e.g., Business Loan)" />
            <input id="catCode" class="input" placeholder="Code (e.g., BL)" />
            <input id="catPurpose" class="input" placeholder="Purpose" />
            <input id="catSub" class="input" placeholder="Sub-Purpose" />
          </div>
          <button id="btnAddProd" class="btn btn-outline btn-sm" style="margin-bottom:12px;">+ Add Product</button>
        `
            : ""
        }
        <div class="table-wrap">
          <table>
            <thead><tr><th>Product</th><th>Category</th><th>Purpose</th><th>Status</th></tr></thead>
            <tbody>
              ${products.map((p) => `<tr><td><strong>${esc(p.product)}</strong> (${esc(p.productCode)})</td><td>${esc(p.productCategory)}</td><td>${esc(p.purpose)} · ${esc(p.subPurpose)}</td><td><span class="badge ${p.active ? "ACTIVE" : "INACTIVE"}">${p.active ? "ACTIVE" : "OFF"}</span></td></tr>`).join("") || `<tr><td colspan="4">No catalog items yet.</td></tr>`}
            </tbody>
          </table>
        </div>
      </div>

      <div class="panel-card">
        <div class="panel-header"><h3>DSA Partners (${dsas.length})</h3></div>
        ${
          canManage
            ? `
          <div class="grid-2" style="gap:8px;margin-bottom:10px;">
            <input id="dsaCode" class="input" placeholder="DSA Code (DSA-201)" />
            <input id="dsaName" class="input" placeholder="Partner Firm Name" />
            <input id="dsaMob" class="input" placeholder="Mobile" />
            <select id="dsaBr">${branches.map((b) => `<option value="${esc(b.id)}">${esc(b.name)}</option>`).join("")}</select>
            <input id="dsaRate" class="input" type="number" step="0.1" placeholder="Commission %" value="1.5" />
          </div>
          <button id="btnAddDsa" class="btn btn-outline btn-sm" style="margin-bottom:12px;">+ Add DSA Partner</button>
        `
            : ""
        }
        <div class="table-wrap">
          <table>
            <thead><tr><th>Code &amp; Name</th><th>Branch</th><th>Comm %</th><th>Status</th></tr></thead>
            <tbody>
              ${dsas.map((d) => `<tr><td><strong>${esc(d.dsaCode)}</strong><br>${esc(d.name)}</td><td>${esc(d.branchName)}</td><td>${d.commissionRatePercent}%</td><td><span class="badge ${d.active ? "ACTIVE" : "INACTIVE"}">${d.active ? "ACTIVE" : "OFF"}</span></td></tr>`).join("") || `<tr><td colspan="4">No DSA partners configured.</td></tr>`}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  `;

  container.querySelector("#btnSaveSystemSettings")?.addEventListener("click", async () => {
    const payload = {
      companyName: container.querySelector("#sysCompany").value.trim() || "FLMS Enterprise Lending",
      defaultMonthlyLeadTarget: Number(container.querySelector("#sysLeadTarget").value || 20),
      defaultMonthlyVolumeTarget: Number(container.querySelector("#sysVolTarget").value || 5000000),
      slaPendingDocsHours: Number(container.querySelector("#sysSla").value || 48),
      panMaskingEnabled: container.querySelector("#sysPanMask").value === "true",
      notificationsEnabled: container.querySelector("#sysNotif").value === "true",
      pipelineStages: ["NEW", "CONTACTED", "INTERESTED", "DOCUMENTS", "UNDERWRITING", "APPROVED", "DISBURSED", "REJECTED"],
      updatedAt: serverTimestamp(),
      updatedBy: state.actorName
    };
    await setDoc(doc(db, "system_settings", "global"), payload);
    await writeAuditLog(db, {
      actorUid: state.user.uid,
      actorName: state.actorName,
      targetType: "SYSTEM_SETTINGS",
      targetId: "global",
      action: "SETTINGS_UPDATED",
      newValue: payload,
      reason: "Updated shared enterprise system settings",
      category: "SETTINGS"
    });
    toast("Shared system settings saved across all apps.");
  });

  container.querySelector("#btnAddProd")?.addEventListener("click", async () => {
    const productType = container.querySelector("#catType").value.trim();
    const productCategory = container.querySelector("#catCategory").value.trim();
    const product = container.querySelector("#catProd").value.trim();
    const productCode = container.querySelector("#catCode").value.trim().toUpperCase();
    const purpose = container.querySelector("#catPurpose").value.trim();
    const subPurpose = container.querySelector("#catSub").value.trim();
    if (!productType || !productCategory || !product || !productCode || !purpose || !subPurpose) {
      return toast("All catalog fields are required.");
    }
    const ref = doc(collection(db, "loan_catalog"));
    await setDoc(ref, { productType, productCategory, product, productCode, purpose, subPurpose, active: true, createdAt: serverTimestamp() });
    toast(`Added ${product} to loan catalog.`);
  });

  container.querySelector("#btnAddDsa")?.addEventListener("click", async () => {
    const dsaCode = container.querySelector("#dsaCode").value.trim().toUpperCase();
    const name = container.querySelector("#dsaName").value.trim();
    const mobile = container.querySelector("#dsaMob").value.trim();
    const branchId = container.querySelector("#dsaBr").value;
    const branchObj = branches.find((b) => b.id === branchId);
    const commissionRatePercent = Number(container.querySelector("#dsaRate").value || 1.5);
    if (!dsaCode || !name || mobile.length < 10 || !branchObj) return toast("Valid DSA fields and branch required.");
    const ref = doc(collection(db, "dsa_partners"));
    await setDoc(ref, { dsaCode, name, mobile, branchId: branchObj.id, branchName: branchObj.name, commissionRatePercent, active: true, createdAt: serverTimestamp() });
    toast(`DSA ${dsaCode} saved.`);
  });
}
