/*
 * File: admin-config-modules.js
 * Application: FLMS Admin Control Panel
 * Module: Products, Branches & Areas, Master Options, DSA Partners & Admin Profile
 * Purpose: Enterprise configuration CRUD actions with Create, View, Edit, Enable/Disable,
 *          Archive/Restore, Safe Dependency-Checked Delete, Pre-Save Impact Previews,
 *          Branch Transfer Wizards, and Admin Security Profile. Zero Attendance UI/writes.
 * Security & Reliability: Every Firebase mutation uses try/catch, disables submit controls
 *                         during flight, verifies dependencies before permanent delete,
 *                         and writes append-only audit logs.
 */

import {
  collection,
  doc,
  setDoc,
  updateDoc,
  deleteDoc,
  writeBatch,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/11.0.2/firebase-firestore.js";
import {
  FLMS_CONFIG,
  esc,
  fmtInr,
  fmtTs,
  formatFirebaseError,
  slugifyMasterId
} from "../../shared/flms-config.js";
import {
  changePasswordWithReauth,
  getWebAuthnCapability
} from "../../shared/flms-auth.js";
import {
  ELIGIBLE_PHOTO_DOC_TYPES,
  KYC_DOC_TYPES,
  normalizeMediaRetentionSettings,
  resolveTimestampMs
} from "../../shared/flms-media-retention.js";
import { evaluatePermission, writeAuditLog } from "./permissions.js";

function canPerm(state, permKey, action = "view") {
  const brId = state.profile?.branchId || "";
  return evaluatePermission({
    roleCode: state.role,
    isAdminFlag: state.isAdmin,
    catalogMap: state.catalogMap,
    rolePermsMap: state.rolePermissions?.[state.role]?.permissions || {},
    branchOverridesMap: state.branchPermissions?.[brId]?.overrides || {},
    userOverridesMap: state.myOverrides || {},
    permKey,
    action
  });
}

/**
 * Reusable Pre-Save Impact & Audit Reason Confirmation Modal.
 * Eliminates native browser prompt() calls and disables confirm button until Firebase responds.
 */
export function openAuditConfirmModal({
  openModal,
  title,
  summaryHtml,
  defaultReason = "",
  confirmLabel = "Confirm & Save",
  confirmClass = "btn-primary",
  toast,
  onConfirm
}) {
  openModal(
    title,
    `
    <div style="background:var(--bg-subtle);border:1px solid var(--border);border-radius:12px;padding:12px;margin-bottom:14px;font-size:13px;">
      ${summaryHtml}
    </div>
    <label class="field-label">Mandatory Governance Audit Reason *</label>
    <input id="auditConfirmReason" class="input" value="${esc(defaultReason)}" placeholder="Enter clear operational reason (min 3 characters)" />
    <div id="auditConfirmErr" class="error-banner hidden"></div>
    <div style="margin-top:16px;display:flex;justify-content:flex-end;gap:10px;">
      <button id="btnCancelAuditModal" type="button" class="btn btn-outline">Cancel</button>
      <button id="btnDoAuditModal" type="button" class="btn ${confirmClass}">${esc(confirmLabel)}</button>
    </div>
    `,
    (modalEl, close) => {
      const btn = modalEl.querySelector("#btnDoAuditModal");
      const errBox = modalEl.querySelector("#auditConfirmErr");
      modalEl.querySelector("#btnCancelAuditModal")?.addEventListener("click", close);
      btn?.addEventListener("click", async () => {
        const reason = modalEl.querySelector("#auditConfirmReason").value.trim();
        if (reason.length < 3) {
          errBox.textContent = "Audit reason must be at least 3 characters.";
          errBox.classList.remove("hidden");
          return;
        }
        errBox.classList.add("hidden");
        btn.disabled = true;
        const origText = btn.textContent;
        btn.textContent = "Saving to Firebase...";
        try {
          await onConfirm(reason);
          close();
        } catch (err) {
          const msg = formatFirebaseError(err, "Action failed.");
          errBox.textContent = msg;
          errBox.classList.remove("hidden");
          toast?.(msg);
          btn.disabled = false;
          btn.textContent = origText;
        }
      });
    }
  );
}

/* ==================== 1. LOAN PRODUCTS CATALOG CRUD ==================== */
export function renderProductsModule(container, state, db, toast, openModal) {
  const canManage = state.isAdmin || canPerm(state, "products.manage", "edit").allowed || canPerm(state, "settings.manage", "edit").allowed;
  const products = state.products || [];
  const leads = state.leads || [];
  const q = (state.filters.prodSearch || "").toLowerCase();
  const stFilter = state.filters.prodStatus || "ALL";

  const filtered = products.filter((p) => {
    const statusKey = p.archived ? "ARCHIVED" : p.active ? "ACTIVE" : "DISABLED";
    const okSt = stFilter === "ALL" || statusKey === stFilter;
    const okQ =
      !q ||
      (p.product || "").toLowerCase().includes(q) ||
      (p.productCode || "").toLowerCase().includes(q) ||
      (p.productCategory || "").toLowerCase().includes(q) ||
      (p.purpose || "").toLowerCase().includes(q);
    return okSt && okQ;
  });

  const getProductLeadCount = (p) =>
    leads.filter((l) => l.productCode === p.productCode || l.product === p.product).length;

  container.innerHTML = `
    <div class="panel-card">
      <div class="panel-header">
        <div>
          <h3>Loan Products Catalog (${filtered.length})</h3>
          <p class="help-text">Shared product catalog across Android App, Staff Web App, and Admin Panel. Products referenced by historical leads are protected from permanent deletion (use Disable or Archive).</p>
        </div>
        ${canManage ? `<button id="btnNewProduct" class="btn btn-orange">+ Create Product</button>` : ""}
      </div>

      <div class="toolbar">
        <input id="prodSearch" class="input" placeholder="Search product name, code, category, purpose..." value="${esc(state.filters.prodSearch || "")}" />
        <select id="prodStatusFilter">
          <option value="ALL" ${stFilter === "ALL" ? "selected" : ""}>All Statuses</option>
          <option value="ACTIVE" ${stFilter === "ACTIVE" ? "selected" : ""}>Active</option>
          <option value="DISABLED" ${stFilter === "DISABLED" ? "selected" : ""}>Disabled</option>
          <option value="ARCHIVED" ${stFilter === "ARCHIVED" ? "selected" : ""}>Archived</option>
        </select>
      </div>

      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Product &amp; Code</th>
              <th>Type &amp; Category</th>
              <th>Purpose &amp; Sub-Purpose</th>
              <th>Linked Leads</th>
              <th>Status</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            ${
              filtered
                .map((p) => {
                  const statusBadge = p.archived ? "ARCHIVED" : p.active ? "ACTIVE" : "INACTIVE";
                  const statusLabel = p.archived ? "ARCHIVED" : p.active ? "ACTIVE" : "DISABLED";
                  const usage = getProductLeadCount(p);
                  return `
                  <tr>
                    <td><strong>${esc(p.product)}</strong><br><code>${esc(p.productCode)}</code></td>
                    <td>${esc(p.productType)}<br><small style="color:var(--text-muted);">${esc(p.productCategory)}</small></td>
                    <td>${esc(p.purpose)}<br><small style="color:var(--text-muted);">${esc(p.subPurpose)}</small></td>
                    <td><strong>${usage}</strong> leads</td>
                    <td><span class="badge ${statusBadge}">${statusLabel}</span></td>
                    <td style="white-space:nowrap;">
                      <button class="btn btn-outline btn-sm btn-view-prod" data-id="${esc(p.id)}">View</button>
                      ${
                        canManage
                          ? `
                        <button class="btn btn-outline btn-sm btn-edit-prod" data-id="${esc(p.id)}">Edit</button>
                        ${
                          !p.archived
                            ? `<button class="btn ${p.active ? "btn-warn" : "btn-success"} btn-sm btn-tog-prod" data-id="${esc(p.id)}" data-next="${!p.active}">${p.active ? "Disable" : "Enable"}</button>
                               <button class="btn btn-outline btn-sm btn-arch-prod" data-id="${esc(p.id)}" data-arch="true">Archive</button>`
                            : `<button class="btn btn-success btn-sm btn-arch-prod" data-id="${esc(p.id)}" data-arch="false">Restore</button>`
                        }
                        ${state.isAdmin ? `<button class="btn btn-danger btn-sm btn-del-prod" data-id="${esc(p.id)}">Delete</button>` : ""}
                      `
                          : ""
                      }
                    </td>
                  </tr>`;
                })
                .join("") || `<tr><td colspan="6"><div class="empty-state">No loan products match your filters.</div></td></tr>`
            }
          </tbody>
        </table>
      </div>
    </div>
  `;

  container.querySelector("#prodSearch")?.addEventListener("input", (e) => {
    state.filters.prodSearch = e.target.value;
    renderProductsModule(container, state, db, toast, openModal);
  });
  container.querySelector("#prodStatusFilter")?.addEventListener("change", (e) => {
    state.filters.prodStatus = e.target.value;
    renderProductsModule(container, state, db, toast, openModal);
  });

  const openProductEditor = (existing = null) => {
    const isEdit = Boolean(existing);
    openModal(
      isEdit ? `Edit Product — ${existing.product}` : "Create New Loan Product",
      `
      <div class="grid-2" style="gap:12px;">
        <div><label class="field-label">Product Name *</label><input id="pfName" class="input" value="${esc(existing?.product || "")}" placeholder="e.g., Business Loan Express" /></div>
        <div><label class="field-label">Product Code *</label><input id="pfCode" class="input" value="${esc(existing?.productCode || "")}" placeholder="e.g., BLE" /></div>
        <div><label class="field-label">Product Type *</label><input id="pfType" class="input" value="${esc(existing?.productType || "Unsecured")}" placeholder="Secured / Unsecured" /></div>
        <div><label class="field-label">Product Category *</label><input id="pfCat" class="input" value="${esc(existing?.productCategory || "MSME Finance")}" placeholder="MSME Finance / Mortgage" /></div>
        <div><label class="field-label">Purpose *</label><input id="pfPurp" class="input" value="${esc(existing?.purpose || "Working Capital")}" /></div>
        <div><label class="field-label">Sub-Purpose *</label><input id="pfSub" class="input" value="${esc(existing?.subPurpose || "Inventory & Cashflow")}" /></div>
      </div>
      <div style="margin-top:12px;">
        <label class="field-label">Mandatory Audit Reason *</label>
        <input id="pfReason" class="input" value="${isEdit ? `Updated product configuration` : `Added new loan catalog product`}" />
      </div>
      <div id="pfErr" class="error-banner hidden"></div>
      <div style="margin-top:16px;display:flex;justify-content:flex-end;gap:10px;">
        <button id="btnCancelProd" type="button" class="btn btn-outline">Cancel</button>
        <button id="btnSaveProd" type="button" class="btn btn-primary">${isEdit ? "Save Product Changes" : "Create Product"}</button>
      </div>
      `,
      (modalEl, close) => {
        modalEl.querySelector("#btnCancelProd")?.addEventListener("click", close);
        const btn = modalEl.querySelector("#btnSaveProd");
        const errBox = modalEl.querySelector("#pfErr");
        btn?.addEventListener("click", async () => {
          const product = modalEl.querySelector("#pfName").value.trim();
          const productCode = modalEl.querySelector("#pfCode").value.trim().toUpperCase();
          const productType = modalEl.querySelector("#pfType").value.trim();
          const productCategory = modalEl.querySelector("#pfCat").value.trim();
          const purpose = modalEl.querySelector("#pfPurp").value.trim();
          const subPurpose = modalEl.querySelector("#pfSub").value.trim();
          const reason = modalEl.querySelector("#pfReason").value.trim();
          if (!product || !productCode || !productType || !productCategory || !purpose || !subPurpose) {
            errBox.textContent = "All product fields are required.";
            errBox.classList.remove("hidden");
            return;
          }
          if (reason.length < 3) {
            errBox.textContent = "Audit reason (min 3 characters) is required.";
            errBox.classList.remove("hidden");
            return;
          }
          btn.disabled = true;
          btn.textContent = "Saving...";
          try {
            if (isEdit) {
              await updateDoc(doc(db, "loan_catalog", existing.id), {
                product,
                productCode,
                productType,
                productCategory,
                purpose,
                subPurpose,
                updatedBy: state.user.uid,
                updatedAt: serverTimestamp()
              });
              await writeAuditLog(db, {
                actorUid: state.user.uid,
                actorName: state.actorName,
                targetType: "LOAN_PRODUCT",
                targetId: existing.id,
                action: "PRODUCT_UPDATED",
                previousValue: { product: existing.product, productCode: existing.productCode },
                newValue: { product, productCode, productCategory },
                reason,
                category: "SETTINGS"
              });
              toast(`Product "${product}" updated.`);
            } else {
              const ref = doc(collection(db, "loan_catalog"));
              await setDoc(ref, {
                product,
                productCode,
                productType,
                productCategory,
                purpose,
                subPurpose,
                active: true,
                archived: false,
                updatedBy: state.user.uid,
                createdAt: serverTimestamp(),
                updatedAt: serverTimestamp()
              });
              await writeAuditLog(db, {
                actorUid: state.user.uid,
                actorName: state.actorName,
                targetType: "LOAN_PRODUCT",
                targetId: ref.id,
                action: "PRODUCT_CREATED",
                newValue: { product, productCode, productCategory },
                reason,
                category: "SETTINGS"
              });
              toast(`Product "${product}" created.`);
            }
            close();
          } catch (err) {
            errBox.textContent = formatFirebaseError(err, "Failed to save product.");
            errBox.classList.remove("hidden");
            btn.disabled = false;
            btn.textContent = isEdit ? "Save Product Changes" : "Create Product";
          }
        });
      }
    );
  };

  container.querySelector("#btnNewProduct")?.addEventListener("click", () => openProductEditor(null));
  container.querySelectorAll(".btn-edit-prod").forEach((b) => {
    b.addEventListener("click", () => {
      const p = products.find((x) => x.id === b.dataset.id);
      if (p) openProductEditor(p);
    });
  });

  container.querySelectorAll(".btn-view-prod").forEach((b) => {
    b.addEventListener("click", () => {
      const p = products.find((x) => x.id === b.dataset.id);
      if (!p) return;
      const usage = getProductLeadCount(p);
      openModal(
        `Product Details — ${p.product}`,
        `
        <div class="grid-2" style="gap:12px;font-size:13px;">
          <div><label class="field-label">Product</label><strong>${esc(p.product)}</strong> (${esc(p.productCode)})</div>
          <div><label class="field-label">Type / Category</label>${esc(p.productType)} · ${esc(p.productCategory)}</div>
          <div><label class="field-label">Purpose</label>${esc(p.purpose)} — ${esc(p.subPurpose)}</div>
          <div><label class="field-label">Status</label>${p.archived ? "ARCHIVED" : p.active ? "ACTIVE" : "DISABLED"}</div>
          <div><label class="field-label">Historical Lead Usage</label><strong>${usage}</strong> leads reference this product</div>
          <div><label class="field-label">Last Updated</label>${fmtTs(p.updatedAt || p.createdAt)}</div>
        </div>
        `
      );
    });
  });

  container.querySelectorAll(".btn-tog-prod").forEach((b) => {
    b.addEventListener("click", () => {
      const p = products.find((x) => x.id === b.dataset.id);
      const next = b.dataset.next === "true";
      if (!p) return;
      openAuditConfirmModal({
        openModal,
        title: `${next ? "Enable" : "Disable"} Product — ${p.product}`,
        summaryHtml: `<strong>${esc(p.product)} (${esc(p.productCode)})</strong> will be ${next ? "re-enabled for new lead creation across Web & Android" : "hidden from new lead forms while preserving historical leads"}.`,
        defaultReason: next ? `Re-enabled product ${p.productCode}` : `Disabled product ${p.productCode}`,
        confirmLabel: next ? "Enable Product" : "Disable Product",
        confirmClass: next ? "btn-success" : "btn-warn",
        toast,
        onConfirm: async (reason) => {
          await updateDoc(doc(db, "loan_catalog", p.id), {
            active: next,
            updatedBy: state.user.uid,
            updatedAt: serverTimestamp()
          });
          await writeAuditLog(db, {
            actorUid: state.user.uid,
            actorName: state.actorName,
            targetType: "LOAN_PRODUCT",
            targetId: p.id,
            action: next ? "PRODUCT_ENABLED" : "PRODUCT_DISABLED",
            reason,
            category: "SETTINGS"
          });
          toast(`Product ${p.product} ${next ? "enabled" : "disabled"}.`);
        }
      });
    });
  });

  container.querySelectorAll(".btn-arch-prod").forEach((b) => {
    b.addEventListener("click", () => {
      const p = products.find((x) => x.id === b.dataset.id);
      const arch = b.dataset.arch === "true";
      if (!p) return;
      openAuditConfirmModal({
        openModal,
        title: `${arch ? "Archive" : "Restore"} Product — ${p.product}`,
        summaryHtml: arch
          ? `Archiving moves <strong>${esc(p.product)}</strong> out of active catalogs and disables new origination while preserving historical audit integrity.`
          : `Restoring moves <strong>${esc(p.product)}</strong> back to active catalog status.`,
        defaultReason: arch ? `Archived product ${p.productCode}` : `Restored product ${p.productCode}`,
        confirmLabel: arch ? "Archive Product" : "Restore Product",
        confirmClass: arch ? "btn-warn" : "btn-success",
        toast,
        onConfirm: async (reason) => {
          await updateDoc(doc(db, "loan_catalog", p.id), {
            archived: arch,
            active: arch ? false : true,
            archivedBy: arch ? state.user.uid : "",
            updatedBy: state.user.uid,
            ...(arch ? { archivedAt: serverTimestamp() } : {}),
            updatedAt: serverTimestamp()
          });
          await writeAuditLog(db, {
            actorUid: state.user.uid,
            actorName: state.actorName,
            targetType: "LOAN_PRODUCT",
            targetId: p.id,
            action: arch ? "PRODUCT_ARCHIVED" : "PRODUCT_RESTORED",
            reason,
            category: "SETTINGS"
          });
          toast(`Product ${p.product} ${arch ? "archived" : "restored"}.`);
        }
      });
    });
  });

  container.querySelectorAll(".btn-del-prod").forEach((b) => {
    b.addEventListener("click", () => {
      const p = products.find((x) => x.id === b.dataset.id);
      if (!p) return;
      const usage = getProductLeadCount(p);
      if (usage > 0) {
        openModal(
          "Safe Delete Blocked — Dependency Check",
          `
          <div class="warn-banner">
            Cannot permanently delete <strong>${esc(p.product)} (${esc(p.productCode)})</strong> because <strong>${usage}</strong> historical/active lead record(s) reference this product.
          </div>
          <p style="margin-top:12px;font-size:13px;color:var(--text-secondary);">
            Recommended Enterprise Action: Use <strong>Disable</strong> or <strong>Archive</strong> to stop new lead origination without corrupting historical reporting.
          </p>
          `
        );
        return;
      }
      openAuditConfirmModal({
        openModal,
        title: `Permanently Delete Product — ${p.product}`,
        summaryHtml: `<strong>0</strong> leads reference <strong>${esc(p.product)} (${esc(p.productCode)})</strong>. Permanent deletion cannot be undone.`,
        defaultReason: `Removed unused product ${p.productCode}`,
        confirmLabel: "Permanently Delete",
        confirmClass: "btn-danger",
        toast,
        onConfirm: async (reason) => {
          await deleteDoc(doc(db, "loan_catalog", p.id));
          await writeAuditLog(db, {
            actorUid: state.user.uid,
            actorName: state.actorName,
            targetType: "LOAN_PRODUCT",
            targetId: p.id,
            action: "PRODUCT_DELETED",
            previousValue: { product: p.product, productCode: p.productCode },
            reason,
            category: "SETTINGS"
          });
          toast(`Product ${p.product} permanently deleted.`);
        }
      });
    });
  });
}

/* ==================== 2. BRANCHES & AREAS COMPLETE LIFECYCLE ==================== */
export function renderBranchesModule(container, state, db, toast, openModal) {
  const canManage = state.isAdmin || canPerm(state, "branches.manage", "edit").allowed;
  const branches = state.branches || [];
  const areas = state.areas || [];
  const users = state.users || [];
  const leads = state.leads || [];
  const dsas = state.dsas || [];
  const selBranchId = state.selectedBranchId || branches[0]?.id || "";
  const selBranch = branches.find((b) => b.id === selBranchId);

  const brSearch = (state.filters.brSearch || "").toLowerCase();
  const brStatus = state.filters.brStatus || "ALL";
  const filteredBranches = branches.filter((b) => {
    const st = b.archived ? "ARCHIVED" : b.active ? "ACTIVE" : "DISABLED";
    const okSt = brStatus === "ALL" || st === brStatus;
    const okQ =
      !brSearch ||
      (b.name || "").toLowerCase().includes(brSearch) ||
      (b.code || "").toLowerCase().includes(brSearch) ||
      (b.city || "").toLowerCase().includes(brSearch);
    return okSt && okQ;
  });

  container.innerHTML = `
    <div class="panel-card">
      <div class="panel-header">
        <div>
          <h3>Branches Directory (${filteredBranches.length})</h3>
          <p class="help-text">Create, edit, assign Branch Managers, disable, archive, transfer staff/leads between branches, or safely delete unlinked branches.</p>
        </div>
        ${canManage ? `<button id="btnOpenNewBranch" class="btn btn-orange">+ Create Branch</button>` : ""}
      </div>

      <div class="toolbar">
        <input id="brSearchInput" class="input" placeholder="Search branch name, code, city..." value="${esc(state.filters.brSearch || "")}" />
        <select id="brStatusSelect">
          <option value="ALL" ${brStatus === "ALL" ? "selected" : ""}>All Statuses</option>
          <option value="ACTIVE" ${brStatus === "ACTIVE" ? "selected" : ""}>Active</option>
          <option value="DISABLED" ${brStatus === "DISABLED" ? "selected" : ""}>Disabled</option>
          <option value="ARCHIVED" ${brStatus === "ARCHIVED" ? "selected" : ""}>Archived</option>
        </select>
      </div>

      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Branch</th>
              <th>Branch Manager</th>
              <th>Staff / Leads</th>
              <th>Status</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            ${
              filteredBranches
                .map((b) => {
                  const stCount = users.filter((u) => u.branchId === b.id).length;
                  const ldCount = leads.filter((l) => l.branchId === b.id).length;
                  const stBadge = b.archived ? "ARCHIVED" : b.active ? "ACTIVE" : "INACTIVE";
                  const stText = b.archived ? "ARCHIVED" : b.active ? "ACTIVE" : "DISABLED";
                  const selected = b.id === selBranchId;
                  return `
                  <tr style="${selected ? "background:#F5EEFF;" : ""}">
                    <td><strong>${esc(b.name)}</strong><br><small style="color:var(--text-muted);">${esc(b.code)} · ${esc(b.city)}, ${esc(b.state)}</small></td>
                    <td>${esc(b.managerName || "Unassigned")}</td>
                    <td><strong>${stCount}</strong> Staff · <strong>${ldCount}</strong> Leads</td>
                    <td><span class="badge ${stBadge}">${stText}</span></td>
                    <td style="white-space:nowrap;">
                      <button class="btn ${selected ? "btn-primary" : "btn-outline"} btn-sm btn-sel-branch" data-id="${esc(b.id)}">Areas</button>
                      ${
                        canManage
                          ? `
                        <button class="btn btn-outline btn-sm btn-edit-branch" data-id="${esc(b.id)}">Edit</button>
                        <button class="btn btn-outline btn-sm btn-xfer-branch" data-id="${esc(b.id)}">Transfer</button>
                        ${
                          !b.archived
                            ? `<button class="btn ${b.active ? "btn-warn" : "btn-success"} btn-sm btn-tog-branch" data-id="${esc(b.id)}" data-active="${!b.active}">${b.active ? "Disable" : "Enable"}</button>
                               <button class="btn btn-outline btn-sm btn-arch-branch" data-id="${esc(b.id)}" data-arch="true">Archive</button>`
                            : `<button class="btn btn-success btn-sm btn-arch-branch" data-id="${esc(b.id)}" data-arch="false">Restore</button>`
                        }
                        ${state.isAdmin ? `<button class="btn btn-danger btn-sm btn-del-branch" data-id="${esc(b.id)}">Delete</button>` : ""}
                      `
                          : ""
                      }
                    </td>
                  </tr>`;
                })
                .join("") || `<tr><td colspan="5"><div class="empty-state">No branches found.</div></td></tr>`
            }
          </tbody>
        </table>
      </div>
    </div>

    <div class="panel-card">
      <div class="panel-header">
        <div>
          <h3>Service Areas &amp; PIN Mapping ${selBranch ? `— ${esc(selBranch.name)}` : ""}</h3>
          <p class="help-text">Add, edit, disable, archive, or delete PIN code areas inside the selected branch.</p>
        </div>
        ${selBranch && canManage ? `<button id="btnOpenNewArea" class="btn btn-primary btn-sm">+ Add Area</button>` : ""}
      </div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Area Name</th><th>PIN Code</th><th>Status</th><th>Actions</th></tr></thead>
          <tbody>
            ${
              areas
                .map((a) => {
                  const stBadge = a.archived ? "ARCHIVED" : a.active ? "ACTIVE" : "INACTIVE";
                  const stLabel = a.archived ? "ARCHIVED" : a.active ? "ACTIVE" : "DISABLED";
                  return `
                  <tr>
                    <td><strong>${esc(a.name)}</strong></td>
                    <td><code>${esc(a.pinCode)}</code></td>
                    <td><span class="badge ${stBadge}">${stLabel}</span></td>
                    <td style="white-space:nowrap;">
                      ${
                        canManage
                          ? `
                        <button class="btn btn-outline btn-sm btn-edit-area" data-id="${esc(a.id)}">Edit</button>
                        ${
                          !a.archived
                            ? `<button class="btn ${a.active ? "btn-warn" : "btn-success"} btn-sm btn-tog-area" data-id="${esc(a.id)}" data-active="${!a.active}">${a.active ? "Disable" : "Enable"}</button>
                               <button class="btn btn-outline btn-sm btn-arch-area" data-id="${esc(a.id)}" data-arch="true">Archive</button>`
                            : `<button class="btn btn-success btn-sm btn-arch-area" data-id="${esc(a.id)}" data-arch="false">Restore</button>`
                        }
                        ${state.isAdmin ? `<button class="btn btn-danger btn-sm btn-del-area" data-id="${esc(a.id)}">Delete</button>` : ""}
                      `
                          : "Read-only"
                      }
                    </td>
                  </tr>`;
                })
                .join("") || `<tr><td colspan="4"><div class="empty-state">Select a branch above or add an area.</div></td></tr>`
            }
          </tbody>
        </table>
      </div>
    </div>
  `;

  container.querySelector("#brSearchInput")?.addEventListener("input", (e) => {
    state.filters.brSearch = e.target.value;
    renderBranchesModule(container, state, db, toast, openModal);
  });
  container.querySelector("#brStatusSelect")?.addEventListener("change", (e) => {
    state.filters.brStatus = e.target.value;
    renderBranchesModule(container, state, db, toast, openModal);
  });
  container.querySelectorAll(".btn-sel-branch").forEach((b) => {
    b.addEventListener("click", () => state.selectBranch(b.dataset.id));
  });

  const openBranchModal = (existing = null) => {
    const isEdit = Boolean(existing);
    const mgrOpts = users
      .filter((u) => (u.status || "ACTIVE") === "ACTIVE" && ["BM", "COO", "CEO", "ADMIN"].includes(u.role))
      .map((m) => `<option value="${esc(m.userId)}" ${existing?.managerUid === m.userId ? "selected" : ""}>${esc(m.name)} (${esc(m.role)})</option>`)
      .join("");
    openModal(
      isEdit ? `Edit Branch — ${existing.name}` : "Create New Branch",
      `
      <div class="grid-2" style="gap:12px;">
        <div><label class="field-label">Branch Name *</label><input id="bmName" class="input" value="${esc(existing?.name || "")}" placeholder="Pune Central" /></div>
        <div><label class="field-label">Branch Code *</label><input id="bmCode" class="input" value="${esc(existing?.code || "")}" placeholder="PUN-01" ${isEdit ? "readonly" : ""} /></div>
        <div><label class="field-label">City *</label><input id="bmCity" class="input" value="${esc(existing?.city || "")}" /></div>
        <div><label class="field-label">State *</label><input id="bmState" class="input" value="${esc(existing?.state || "")}" /></div>
        <div style="grid-column:1 / -1;">
          <label class="field-label">Branch Manager</label>
          <select id="bmMgr"><option value="">Unassigned</option>${mgrOpts}</select>
        </div>
      </div>
      <div style="margin-top:12px;">
        <label class="field-label">Mandatory Audit Reason *</label>
        <input id="bmReason" class="input" value="${isEdit ? `Updated branch ${existing.code}` : `Created new branch`}" />
      </div>
      <div id="bmErr" class="error-banner hidden"></div>
      <div style="margin-top:16px;display:flex;justify-content:flex-end;gap:10px;">
        <button id="btnCancelBrModal" type="button" class="btn btn-outline">Cancel</button>
        <button id="btnSaveBrModal" type="button" class="btn btn-primary">${isEdit ? "Save Branch" : "Create Branch"}</button>
      </div>
      `,
      (modalEl, close) => {
        modalEl.querySelector("#btnCancelBrModal")?.addEventListener("click", close);
        const btn = modalEl.querySelector("#btnSaveBrModal");
        const errBox = modalEl.querySelector("#bmErr");
        btn?.addEventListener("click", async () => {
          const name = modalEl.querySelector("#bmName").value.trim();
          const code = modalEl.querySelector("#bmCode").value.trim().toUpperCase();
          const city = modalEl.querySelector("#bmCity").value.trim();
          const st = modalEl.querySelector("#bmState").value.trim();
          const mgrUid = modalEl.querySelector("#bmMgr").value;
          const mgrObj = users.find((u) => u.userId === mgrUid);
          const reason = modalEl.querySelector("#bmReason").value.trim();
          if (!name || !code || !city || !st || reason.length < 3) {
            errBox.textContent = "All branch fields and audit reason are required.";
            errBox.classList.remove("hidden");
            return;
          }
          btn.disabled = true;
          btn.textContent = "Saving...";
          try {
            const id = isEdit ? existing.id : "br_" + code.toLowerCase().replace(/[^a-z0-9]/g, "_");
            const payload = {
              name,
              code,
              city,
              state: st,
              managerUid: mgrObj?.userId || "",
              managerName: mgrObj?.name || "",
              updatedBy: state.user.uid,
              updatedAt: serverTimestamp()
            };
            if (isEdit) {
              await updateDoc(doc(db, "branches", id), payload);
              await writeAuditLog(db, {
                actorUid: state.user.uid,
                actorName: state.actorName,
                targetType: "BRANCH",
                targetId: id,
                action: "BRANCH_UPDATED",
                previousValue: { name: existing.name, managerName: existing.managerName || "" },
                newValue: { name, managerName: payload.managerName },
                reason,
                category: "BRANCH"
              });
              toast(`Branch "${name}" updated.`);
            } else {
              await setDoc(doc(db, "branches", id), {
                ...payload,
                active: true,
                archived: false,
                createdAt: serverTimestamp()
              });
              await writeAuditLog(db, {
                actorUid: state.user.uid,
                actorName: state.actorName,
                targetType: "BRANCH",
                targetId: id,
                action: "BRANCH_CREATED",
                newValue: { name, code, city, state: st },
                reason,
                category: "BRANCH"
              });
              toast(`Branch "${name}" created.`);
            }
            close();
          } catch (err) {
            errBox.textContent = formatFirebaseError(err, "Unable to save branch.");
            errBox.classList.remove("hidden");
            btn.disabled = false;
            btn.textContent = isEdit ? "Save Branch" : "Create Branch";
          }
        });
      }
    );
  };

  container.querySelector("#btnOpenNewBranch")?.addEventListener("click", () => openBranchModal(null));
  container.querySelectorAll(".btn-edit-branch").forEach((b) => {
    b.addEventListener("click", () => {
      const br = branches.find((x) => x.id === b.dataset.id);
      if (br) openBranchModal(br);
    });
  });

  container.querySelectorAll(".btn-tog-branch").forEach((b) => {
    b.addEventListener("click", () => {
      const br = branches.find((x) => x.id === b.dataset.id);
      const next = b.dataset.active === "true";
      if (!br) return;
      openAuditConfirmModal({
        openModal,
        title: `${next ? "Enable" : "Disable"} Branch — ${br.name}`,
        summaryHtml: `Branch <strong>${esc(br.name)} (${esc(br.code)})</strong> will be marked <strong>${next ? "ACTIVE" : "DISABLED"}</strong>.`,
        defaultReason: `${next ? "Enabled" : "Disabled"} branch ${br.code}`,
        confirmLabel: next ? "Enable Branch" : "Disable Branch",
        confirmClass: next ? "btn-success" : "btn-warn",
        toast,
        onConfirm: async (reason) => {
          await updateDoc(doc(db, "branches", br.id), {
            active: next,
            updatedBy: state.user.uid,
            updatedAt: serverTimestamp()
          });
          await writeAuditLog(db, {
            actorUid: state.user.uid,
            actorName: state.actorName,
            targetType: "BRANCH",
            targetId: br.id,
            action: next ? "BRANCH_ENABLED" : "BRANCH_DISABLED",
            reason,
            category: "BRANCH"
          });
          toast(`Branch ${br.name} ${next ? "enabled" : "disabled"}.`);
        }
      });
    });
  });

  container.querySelectorAll(".btn-arch-branch").forEach((b) => {
    b.addEventListener("click", () => {
      const br = branches.find((x) => x.id === b.dataset.id);
      const arch = b.dataset.arch === "true";
      if (!br) return;
      openAuditConfirmModal({
        openModal,
        title: `${arch ? "Archive" : "Restore"} Branch — ${br.name}`,
        summaryHtml: arch
          ? `Archiving moves <strong>${esc(br.name)}</strong> out of active dropdowns while keeping historical leads intact.`
          : `Restores <strong>${esc(br.name)}</strong> to operational status.`,
        defaultReason: `${arch ? "Archived" : "Restored"} branch ${br.code}`,
        confirmLabel: arch ? "Archive Branch" : "Restore Branch",
        confirmClass: arch ? "btn-warn" : "btn-success",
        toast,
        onConfirm: async (reason) => {
          await updateDoc(doc(db, "branches", br.id), {
            archived: arch,
            active: arch ? false : true,
            archivedBy: arch ? state.user.uid : "",
            updatedBy: state.user.uid,
            ...(arch ? { archivedAt: serverTimestamp() } : {}),
            updatedAt: serverTimestamp()
          });
          await writeAuditLog(db, {
            actorUid: state.user.uid,
            actorName: state.actorName,
            targetType: "BRANCH",
            targetId: br.id,
            action: arch ? "BRANCH_ARCHIVED" : "BRANCH_RESTORED",
            reason,
            category: "BRANCH"
          });
          toast(`Branch ${br.name} ${arch ? "archived" : "restored"}.`);
        }
      });
    });
  });

  container.querySelectorAll(".btn-xfer-branch").forEach((b) => {
    b.addEventListener("click", () => {
      const src = branches.find((x) => x.id === b.dataset.id);
      if (!src) return;
      const targets = branches.filter((x) => x.id !== src.id && !x.archived);
      if (!targets.length) return toast("Create another active branch before transferring staff/leads.");
      const empCount = users.filter((u) => u.branchId === src.id).length;
      const ldCount = leads.filter((l) => l.branchId === src.id).length;
      openModal(
        `Transfer Employees & Leads from ${src.name}`,
        `
        <div class="info-banner" style="margin-top:0;margin-bottom:12px;">
          Source branch currently holds <strong>${empCount}</strong> employee(s) and <strong>${ldCount}</strong> lead(s).
        </div>
        <label class="field-label">Destination Branch *</label>
        <select id="xfTarget">${targets.map((t) => `<option value="${esc(t.id)}">${esc(t.name)} (${esc(t.code)})</option>`).join("")}</select>
        <div style="display:flex;gap:14px;margin:12px 0;">
          <label style="font-size:13px;font-weight:700;"><input id="xfUsers" type="checkbox" checked /> Transfer Employees (${empCount})</label>
          <label style="font-size:13px;font-weight:700;"><input id="xfLeads" type="checkbox" checked /> Reassign Leads (${ldCount})</label>
        </div>
        <label class="field-label">Mandatory Audit Reason *</label>
        <input id="xfReason" class="input" placeholder="e.g., Branch consolidation" />
        <div id="xfErr" class="error-banner hidden"></div>
        <div style="margin-top:16px;display:flex;justify-content:flex-end;gap:10px;">
          <button id="btnCancelXf" type="button" class="btn btn-outline">Cancel</button>
          <button id="btnRunXf" type="button" class="btn btn-primary">Execute Transfer</button>
        </div>
        `,
        (modalEl, close) => {
          modalEl.querySelector("#btnCancelXf")?.addEventListener("click", close);
          const btn = modalEl.querySelector("#btnRunXf");
          const errBox = modalEl.querySelector("#xfErr");
          btn?.addEventListener("click", async () => {
            const targetId = modalEl.querySelector("#xfTarget").value;
            const targetBr = targets.find((t) => t.id === targetId);
            const moveUsers = modalEl.querySelector("#xfUsers").checked;
            const moveLeads = modalEl.querySelector("#xfLeads").checked;
            const reason = modalEl.querySelector("#xfReason").value.trim();
            if (!targetBr || (!moveUsers && !moveLeads) || reason.length < 3) {
              errBox.textContent = "Select items to transfer and enter an audit reason (min 3 chars).";
              errBox.classList.remove("hidden");
              return;
            }
            btn.disabled = true;
            btn.textContent = "Transferring...";
            try {
              const ops = [];
              if (moveUsers) {
                users.filter((u) => u.branchId === src.id).forEach((u) => {
                  ops.push({ type: "user", id: u.userId });
                });
              }
              if (moveLeads) {
                leads.filter((l) => l.branchId === src.id).forEach((l) => {
                  ops.push({ type: "lead", id: l.id, lead: l });
                });
              }
              // Commit in Firestore-safe batches of up to 200 writes
              for (let i = 0; i < ops.length; i += 200) {
                const batch = writeBatch(db);
                for (const op of ops.slice(i, i + 200)) {
                  if (op.type === "user") {
                    batch.update(doc(db, "users", op.id), {
                      branchId: targetBr.id,
                      branchName: targetBr.name,
                      updatedBy: state.user.uid,
                      updatedAt: serverTimestamp()
                    });
                  } else {
                    batch.update(doc(db, "leads", op.id), {
                      branchId: targetBr.id,
                      branchName: targetBr.name,
                      lastRemark: `Branch transferred from ${src.name} to ${targetBr.name}: ${reason}`.slice(0, 400),
                      updatedAt: serverTimestamp()
                    });
                    batch.set(doc(collection(db, "leads", op.id, "history")), {
                      ownerId: op.lead.ownerId,
                      type: "REASSIGNED",
                      status: op.lead.status,
                      remark: `Branch transferred to ${targetBr.name} — ${reason}`.slice(0, 400),
                      actorName: state.actorName,
                      actorId: state.user.uid,
                      createdAt: serverTimestamp()
                    });
                  }
                }
                await batch.commit();
              }
              await writeAuditLog(db, {
                actorUid: state.user.uid,
                actorName: state.actorName,
                targetType: "BRANCH_TRANSFER",
                targetId: `${src.id}->${targetBr.id}`,
                action: "BRANCH_RESOURCES_TRANSFERRED",
                newValue: { movedCount: ops.length, targetBranch: targetBr.name },
                reason,
                category: "BRANCH"
              });
              toast(`Transferred ${ops.length} record(s) to ${targetBr.name}.`);
              close();
            } catch (err) {
              errBox.textContent = formatFirebaseError(err, "Transfer failed.");
              errBox.classList.remove("hidden");
              btn.disabled = false;
              btn.textContent = "Execute Transfer";
            }
          });
        }
      );
    });
  });

  container.querySelectorAll(".btn-del-branch").forEach((b) => {
    b.addEventListener("click", () => {
      const br = branches.find((x) => x.id === b.dataset.id);
      if (!br) return;
      const empDeps = users.filter((u) => u.branchId === br.id).length;
      const leadDeps = leads.filter((l) => l.branchId === br.id).length;
      const dsaDeps = dsas.filter((d) => d.branchId === br.id).length;
      if (empDeps > 0 || leadDeps > 0 || dsaDeps > 0) {
        openModal(
          "Safe Delete Blocked — Branch Has Dependencies",
          `
          <div class="warn-banner">
            Cannot permanently delete <strong>${esc(br.name)}</strong> while active/historical records reference it:
            <ul style="margin:8px 0 0 18px;">
              <li>Employees assigned: <strong>${empDeps}</strong></li>
              <li>Leads assigned: <strong>${leadDeps}</strong></li>
              <li>DSA Partners assigned: <strong>${dsaDeps}</strong></li>
            </ul>
          </div>
          <p style="margin-top:12px;font-size:13px;color:var(--text-secondary);">
            Use <strong>Transfer</strong> to move employees and leads to another branch first, or click <strong>Archive</strong> to safely retire this branch.
          </p>
          `
        );
        return;
      }
      openAuditConfirmModal({
        openModal,
        title: `Permanently Delete Branch — ${br.name}`,
        summaryHtml: `Verified <strong>0</strong> employee, lead, and DSA dependencies on <strong>${esc(br.name)} (${esc(br.code)})</strong>.`,
        defaultReason: `Deleted unlinked branch ${br.code}`,
        confirmLabel: "Permanently Delete Branch",
        confirmClass: "btn-danger",
        toast,
        onConfirm: async (reason) => {
          await deleteDoc(doc(db, "branches", br.id));
          await writeAuditLog(db, {
            actorUid: state.user.uid,
            actorName: state.actorName,
            targetType: "BRANCH",
            targetId: br.id,
            action: "BRANCH_DELETED",
            previousValue: { name: br.name, code: br.code },
            reason,
            category: "BRANCH"
          });
          if (state.selectedBranchId === br.id) state.selectBranch("");
          toast(`Branch ${br.name} permanently deleted.`);
        }
      });
    });
  });

  // Area CRUD handlers
  const openAreaModal = (existing = null) => {
    if (!selBranch) return toast("Select a branch first.");
    const isEdit = Boolean(existing);
    openModal(
      isEdit ? `Edit Area — ${existing.name}` : `Add Area to ${selBranch.name}`,
      `
      <div class="grid-2" style="gap:12px;">
        <div><label class="field-label">Area Name *</label><input id="amName" class="input" value="${esc(existing?.name || "")}" placeholder="Andheri East" /></div>
        <div><label class="field-label">PIN Code (4–12 chars) *</label><input id="amPin" class="input" value="${esc(existing?.pinCode || "")}" placeholder="400069" /></div>
      </div>
      <div style="margin-top:12px;">
        <label class="field-label">Audit Reason *</label>
        <input id="amReason" class="input" value="${isEdit ? `Updated area ${existing.name}` : `Added service area in ${selBranch.name}`}" />
      </div>
      <div id="amErr" class="error-banner hidden"></div>
      <div style="margin-top:16px;display:flex;justify-content:flex-end;gap:10px;">
        <button id="btnCancelArea" type="button" class="btn btn-outline">Cancel</button>
        <button id="btnSaveArea" type="button" class="btn btn-primary">${isEdit ? "Save Area" : "Add Area"}</button>
      </div>
      `,
      (modalEl, close) => {
        modalEl.querySelector("#btnCancelArea")?.addEventListener("click", close);
        const btn = modalEl.querySelector("#btnSaveArea");
        const errBox = modalEl.querySelector("#amErr");
        btn?.addEventListener("click", async () => {
          const name = modalEl.querySelector("#amName").value.trim();
          const pinCode = modalEl.querySelector("#amPin").value.trim();
          const reason = modalEl.querySelector("#amReason").value.trim();
          if (!name || pinCode.length < 4 || reason.length < 3) {
            errBox.textContent = "Area name, valid PIN code, and audit reason are required.";
            errBox.classList.remove("hidden");
            return;
          }
          btn.disabled = true;
          btn.textContent = "Saving...";
          try {
            if (isEdit) {
              await updateDoc(doc(db, "branches", selBranch.id, "areas", existing.id), {
                name,
                pinCode,
                updatedBy: state.user.uid,
                updatedAt: serverTimestamp()
              });
              await writeAuditLog(db, {
                actorUid: state.user.uid,
                actorName: state.actorName,
                targetType: "AREA",
                targetId: `${selBranch.id}/${existing.id}`,
                action: "AREA_UPDATED",
                reason,
                category: "BRANCH"
              });
              toast(`Area ${name} updated.`);
            } else {
              const ref = doc(collection(db, "branches", selBranch.id, "areas"));
              await setDoc(ref, {
                branchId: selBranch.id,
                name,
                pinCode,
                active: true,
                archived: false,
                updatedBy: state.user.uid,
                createdAt: serverTimestamp(),
                updatedAt: serverTimestamp()
              });
              await writeAuditLog(db, {
                actorUid: state.user.uid,
                actorName: state.actorName,
                targetType: "AREA",
                targetId: `${selBranch.id}/${ref.id}`,
                action: "AREA_CREATED",
                reason,
                category: "BRANCH"
              });
              toast(`Area ${name} added to ${selBranch.name}.`);
            }
            close();
          } catch (err) {
            errBox.textContent = formatFirebaseError(err, "Unable to save area.");
            errBox.classList.remove("hidden");
            btn.disabled = false;
            btn.textContent = isEdit ? "Save Area" : "Add Area";
          }
        });
      }
    );
  };

  container.querySelector("#btnOpenNewArea")?.addEventListener("click", () => openAreaModal(null));
  container.querySelectorAll(".btn-edit-area").forEach((b) => {
    b.addEventListener("click", () => {
      const a = areas.find((x) => x.id === b.dataset.id);
      if (a) openAreaModal(a);
    });
  });
  container.querySelectorAll(".btn-tog-area").forEach((b) => {
    b.addEventListener("click", () => {
      const a = areas.find((x) => x.id === b.dataset.id);
      const next = b.dataset.active === "true";
      if (!a || !selBranch) return;
      openAuditConfirmModal({
        openModal,
        title: `${next ? "Enable" : "Disable"} Area — ${a.name}`,
        summaryHtml: `Area <strong>${esc(a.name)} (${esc(a.pinCode)})</strong> under ${esc(selBranch.name)}.`,
        defaultReason: `${next ? "Enabled" : "Disabled"} area ${a.name}`,
        confirmLabel: next ? "Enable Area" : "Disable Area",
        confirmClass: next ? "btn-success" : "btn-warn",
        toast,
        onConfirm: async (reason) => {
          await updateDoc(doc(db, "branches", selBranch.id, "areas", a.id), {
            active: next,
            updatedBy: state.user.uid,
            updatedAt: serverTimestamp()
          });
          await writeAuditLog(db, {
            actorUid: state.user.uid,
            actorName: state.actorName,
            targetType: "AREA",
            targetId: `${selBranch.id}/${a.id}`,
            action: next ? "AREA_ENABLED" : "AREA_DISABLED",
            reason,
            category: "BRANCH"
          });
          toast(`Area ${a.name} ${next ? "enabled" : "disabled"}.`);
        }
      });
    });
  });
  container.querySelectorAll(".btn-arch-area").forEach((b) => {
    b.addEventListener("click", () => {
      const a = areas.find((x) => x.id === b.dataset.id);
      const arch = b.dataset.arch === "true";
      if (!a || !selBranch) return;
      openAuditConfirmModal({
        openModal,
        title: `${arch ? "Archive" : "Restore"} Area — ${a.name}`,
        summaryHtml: `Area <strong>${esc(a.name)}</strong> in ${esc(selBranch.name)}.`,
        defaultReason: `${arch ? "Archived" : "Restored"} area ${a.name}`,
        confirmLabel: arch ? "Archive" : "Restore",
        confirmClass: arch ? "btn-warn" : "btn-success",
        toast,
        onConfirm: async (reason) => {
          await updateDoc(doc(db, "branches", selBranch.id, "areas", a.id), {
            archived: arch,
            active: arch ? false : true,
            archivedBy: arch ? state.user.uid : "",
            updatedBy: state.user.uid,
            ...(arch ? { archivedAt: serverTimestamp() } : {}),
            updatedAt: serverTimestamp()
          });
          await writeAuditLog(db, {
            actorUid: state.user.uid,
            actorName: state.actorName,
            targetType: "AREA",
            targetId: `${selBranch.id}/${a.id}`,
            action: arch ? "AREA_ARCHIVED" : "AREA_RESTORED",
            reason,
            category: "BRANCH"
          });
          toast(`Area ${a.name} ${arch ? "archived" : "restored"}.`);
        }
      });
    });
  });
  container.querySelectorAll(".btn-del-area").forEach((b) => {
    b.addEventListener("click", () => {
      const a = areas.find((x) => x.id === b.dataset.id);
      if (!a || !selBranch) return;
      openAuditConfirmModal({
        openModal,
        title: `Delete Area — ${a.name}`,
        summaryHtml: `Permanently delete service area <strong>${esc(a.name)} (${esc(a.pinCode)})</strong> from <strong>${esc(selBranch.name)}</strong>.`,
        defaultReason: `Removed area ${a.name}`,
        confirmLabel: "Delete Area",
        confirmClass: "btn-danger",
        toast,
        onConfirm: async (reason) => {
          await deleteDoc(doc(db, "branches", selBranch.id, "areas", a.id));
          await writeAuditLog(db, {
            actorUid: state.user.uid,
            actorName: state.actorName,
            targetType: "AREA",
            targetId: `${selBranch.id}/${a.id}`,
            action: "AREA_DELETED",
            reason,
            category: "BRANCH"
          });
          toast(`Area ${a.name} deleted.`);
        }
      });
    });
  });
}

/* ==================== 3. CONFIGURATION CENTER (POLICIES, MASTER OPTIONS, DSA) ==================== */
const DEFAULT_SEED_OPTIONS = [
  { optionType: "DEPARTMENT", code: "RETAIL_LENDING", label: "Retail & MSME Lending", sortOrder: 10 },
  { optionType: "DEPARTMENT", code: "CREDIT_OPS", label: "Credit & Underwriting", sortOrder: 20 },
  { optionType: "DEPARTMENT", code: "ADMIN_GOV", label: "Administration & Governance", sortOrder: 30 },
  { optionType: "LOAN_CATEGORY", code: "MSME_FIN", label: "MSME Finance", sortOrder: 10 },
  { optionType: "LOAN_CATEGORY", code: "SECURED_LAP", label: "Secured Mortgage / LAP", sortOrder: 20 },
  { optionType: "LOAN_PURPOSE", code: "WORKING_CAP", label: "Working Capital", sortOrder: 10 },
  { optionType: "LOAN_PURPOSE", code: "MACHINERY", label: "Machinery & Equipment", sortOrder: 20 },
  { optionType: "LOAN_SUB_PURPOSE", code: "INVENTORY_CASH", label: "Inventory & Cashflow", sortOrder: 10 },
  { optionType: "BUSINESS_TYPE", code: "TRADING", label: "Retail & Wholesale Trading", sortOrder: 10 },
  { optionType: "BUSINESS_TYPE", code: "MANUFACTURING", label: "Manufacturing MSME", sortOrder: 20 },
  { optionType: "ENTITY_TYPE", code: "PROPRIETORSHIP", label: "Sole Proprietorship", sortOrder: 10 },
  { optionType: "ENTITY_TYPE", code: "PVT_LTD", label: "Private Limited Company", sortOrder: 20 },
  { optionType: "PREMISES_TYPE", code: "OWNED", label: "Owned Premises", sortOrder: 10 },
  { optionType: "PREMISES_TYPE", code: "RENTED", label: "Rented / Leased Premises", sortOrder: 20 },
  { optionType: "DESIGNATION", code: "RM_FIELD", label: "Relationship Manager", sortOrder: 10 },
  { optionType: "DESIGNATION", code: "LO_SENIOR", label: "Senior Loan Officer", sortOrder: 20 },
  { optionType: "DESIGNATION", code: "BM_HEAD", label: "Branch Manager", sortOrder: 30 },
  { optionType: "DOCUMENT_TYPE", code: "PAN_CARD", label: "PAN Card", sortOrder: 10 },
  { optionType: "DOCUMENT_TYPE", code: "AADHAAR_FRONT", label: "Aadhaar Front & Back", sortOrder: 20 },
  { optionType: "REJECTION_REASON", code: "DOC_BLURRY", label: "Blurry KYC document / re-upload required", sortOrder: 10 },
  { optionType: "REJECTION_REASON", code: "OUT_OF_AREA", label: "Unserviceable branch PIN code", sortOrder: 20 }
];

export function renderSettingsModule(container, state, db, toast, openModal) {
  const canManage = state.isAdmin || canPerm(state, "settings.manage", "edit").allowed;
  const tab = state.settingsTab || "policies";
  const sys = state.systemSettings || {
    companyName: "FLMS Enterprise Lending",
    defaultMonthlyLeadTarget: 20,
    defaultMonthlyVolumeTarget: 5000000,
    slaPendingDocsHours: 48,
    notificationsEnabled: true,
    panMaskingEnabled: true
  };
  const masterOptions = state.masterOptions || [];
  const selectedOptCat = state.filters.masterOptType || "LOAN_CATEGORY";
  const optSearch = (state.filters.masterOptSearch || "").toLowerCase();
  const filteredOpts = masterOptions.filter(
    (o) => o.optionType === selectedOptCat && (!optSearch || (o.label || "").toLowerCase().includes(optSearch) || (o.code || "").toLowerCase().includes(optSearch))
  );

  const dsas = state.dsas || [];
  const branches = state.branches || [];
  const leads = state.leads || [];
  const retCfg = normalizeMediaRetentionSettings(state.mediaRetentionSettings);
  const cleanupRuns = state.mediaCleanupRuns || [];
  const pendingDeletionLeads = leads
    .filter((l) => String(l.status || "").toUpperCase() === "REJECTED" && l.mediaRetentionStatus === "PENDING_DELETION")
    .sort((a, b) => (resolveTimestampMs(a.mediaDeleteAfter) || 0) - (resolveTimestampMs(b.mediaDeleteAfter) || 0));
  const dueNowCount = pendingDeletionLeads.filter((l) => {
    const ms = resolveTimestampMs(l.mediaDeleteAfter);
    return ms !== null && ms <= Date.now() && !l.legalHold && !l.appealActive;
  }).length;

  container.innerHTML = `
    <div class="panel-card">
      <div class="panel-header">
        <div>
          <h3>Enterprise Configuration Center</h3>
          <p class="help-text">Centralized controls for System Policies, Media Retention &amp; Cleanup, Master Options, and DSA Partners — synchronized in real time.</p>
        </div>
      </div>

      <div class="subtabs">
        <button class="subtab-btn ${tab === "policies" ? "active" : ""}" data-stab="policies">System Policies</button>
        <button class="subtab-btn ${tab === "retention" ? "active" : ""}" data-stab="retention">Media Retention (${pendingDeletionLeads.length})</button>
        <button class="subtab-btn ${tab === "options" ? "active" : ""}" data-stab="options">Master Options (${masterOptions.length})</button>
        <button class="subtab-btn ${tab === "dsas" ? "active" : ""}" data-stab="dsas">DSA Partners (${dsas.length})</button>
      </div>

      ${
        tab === "policies"
          ? `
        <div class="grid-3">
          <div><label class="field-label">Company Display Name</label><input id="sysCompany" class="input" value="${esc(sys.companyName)}" ${!canManage ? "disabled" : ""} /></div>
          <div><label class="field-label">Default Monthly Lead Target</label><input id="sysLeadTarget" class="input" type="number" value="${sys.defaultMonthlyLeadTarget || 20}" ${!canManage ? "disabled" : ""} /></div>
          <div><label class="field-label">Default Monthly Volume Target (₹)</label><input id="sysVolTarget" class="input" type="number" value="${sys.defaultMonthlyVolumeTarget || 5000000}" ${!canManage ? "disabled" : ""} /></div>
          <div><label class="field-label">Pending Docs SLA (Hours)</label><input id="sysSla" class="input" type="number" value="${sys.slaPendingDocsHours || 48}" ${!canManage ? "disabled" : ""} /></div>
          <div>
            <label class="field-label">PAN Masking Enforcement</label>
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
        <div class="info-banner" style="margin-top:14px;">
          Security Session Policy: All FLMS applications enforce automatic <strong>5-minute (300s)</strong> inactivity sign-out with a 60-second visible warning.
        </div>
        ${canManage ? `<div style="margin-top:14px;"><button id="btnPreviewSysSave" class="btn btn-primary">Preview Impact &amp; Save Settings</button></div>` : ""}
      `
          : tab === "retention"
          ? `
        <div class="info-banner" style="margin-top:0;margin-bottom:14px;">
          <strong>Owner / Admin Governance:</strong> Only authorized Owner/Admin accounts may alter media retention settings. Automatic cleanup runs via the restricted local workstation utility (<code>tools/flms-media-cleanup</code>) in <strong>DRY-RUN mode by default</strong>. Approved, Pending, Open leads, Employee photos, Legal Holds, and KYC documents remain excluded by default.
        </div>
        ${!state.isAdmin ? `<div class="error-banner" style="margin-bottom:14px;">Read-only view: Your current role does not hold Owner/Admin authority to modify media retention policies.</div>` : ""}

        <div class="grid-3" style="margin-bottom:14px;">
          <div style="background:var(--bg-subtle);padding:12px;border-radius:12px;border:1px solid var(--border);">
            <small class="field-label">Pending Deletion Queue</small>
            <div style="font-size:24px;font-weight:800;">${pendingDeletionLeads.length}</div>
            <small style="color:var(--text-muted);">${dueNowCount} elapsed &amp; eligible now</small>
          </div>
          <div style="background:var(--bg-subtle);padding:12px;border-radius:12px;border:1px solid var(--border);">
            <small class="field-label">Auto-Cleanup Policy</small>
            <div style="margin-top:4px;"><span class="badge ${retCfg.enabled ? "APPROVED" : "PENDING"}">${retCfg.enabled ? "ENABLED" : "DISABLED BY DEFAULT"}</span></div>
            <small style="color:var(--text-muted);">Retention: ${retCfg.retentionDays} days</small>
          </div>
          <div style="background:var(--bg-subtle);padding:12px;border-radius:12px;border:1px solid var(--border);">
            <small class="field-label">KYC Exclusion Policy</small>
            <div style="margin-top:4px;"><span class="badge ${retCfg.excludeKyc ? "APPROVED" : "REJECTED"}">${retCfg.excludeKyc ? "KYC PROTECTED (EXCLUDED)" : "KYC RETENTION UNLOCKED"}</span></div>
            <small style="color:var(--text-muted);">${retCfg.kycRetentionApproved ? `Approved: ${esc(retCfg.complianceOfficerName || "Compliance")}` : "Requires Compliance Officer approval"}</small>
          </div>
        </div>

        <div class="grid-3" style="gap:12px;margin-bottom:14px;">
          <div>
            <label class="field-label">Automatic Media Cleanup</label>
            <select id="retEnabled" ${!state.isAdmin ? "disabled" : ""}>
              <option value="false" ${!retCfg.enabled ? "selected" : ""}>Disabled (Safe Default — Dry-Run Only)</option>
              <option value="true" ${retCfg.enabled ? "selected" : ""}>Enabled (Allows Authorized --execute Cleanup)</option>
            </select>
          </div>
          <div>
            <label class="field-label">Rejected Lead Retention Period (Days)</label>
            <input id="retDays" class="input" type="number" min="1" max="3650" value="${retCfg.retentionDays}" ${!state.isAdmin ? "disabled" : ""} />
          </div>
          <div>
            <label class="field-label">Legal Hold Override Flag</label>
            <select id="retLegalOverride" ${!state.isAdmin ? "disabled" : ""}>
              <option value="false" ${!retCfg.legalHoldOverrideAllowed ? "selected" : ""}>Blocked (Recommended — Legal Hold Always Wins)</option>
              <option value="true" ${retCfg.legalHoldOverrideAllowed ? "selected" : ""}>Override Permitted (Requires Explicit Audit)</option>
            </select>
          </div>
        </div>

        <div style="background:var(--bg-subtle);border:1px solid var(--border);border-radius:12px;padding:12px;margin-bottom:14px;">
          <div style="font-weight:700;font-size:13px;margin-bottom:8px;">Eligible Rejected-Lead Photo Categories</div>
          <div style="display:flex;gap:18px;flex-wrap:wrap;margin-bottom:10px;">
            ${ELIGIBLE_PHOTO_DOC_TYPES.map((cat) => `
              <label style="display:flex;align-items:center;gap:6px;font-size:13px;cursor:pointer;">
                <input type="checkbox" class="ret-cat-chk" value="${esc(cat)}" ${retCfg.eligibleCategories.includes(cat) ? "checked" : ""} ${!state.isAdmin ? "disabled" : ""} />
                <span><code>${esc(cat)}</code></span>
              </label>
            `).join("")}
          </div>
          <hr style="border:none;border-top:1px solid var(--border);margin:10px 0;" />
          <div style="font-weight:700;font-size:13px;margin-bottom:6px;">KYC Document Protection (Separate Compliance Configuration)</div>
          <p class="help-text" style="margin-bottom:8px;">PAN Card, Aadhaar Front/Back, and Address Proof remain permanently excluded unless the Compliance Officer explicitly unlocks KYC retention.</p>
          <div class="grid-3" style="gap:10px;">
            <div>
              <label style="display:flex;align-items:center;gap:6px;font-size:12px;cursor:pointer;">
                <input id="retKycApproved" type="checkbox" ${retCfg.kycRetentionApproved ? "checked" : ""} ${!state.isAdmin ? "disabled" : ""} />
                <span>Compliance Officer Approved KYC Retention</span>
              </label>
              <label style="display:flex;align-items:center;gap:6px;font-size:12px;margin-top:6px;cursor:pointer;">
                <input id="retExcludeKyc" type="checkbox" ${retCfg.excludeKyc ? "checked" : ""} ${!state.isAdmin || !retCfg.kycRetentionApproved ? "disabled" : ""} />
                <span>Exclude All KYC Documents (${KYC_DOC_TYPES.join(", ")})</span>
              </label>
            </div>
            <div>
              <label class="field-label">Compliance Officer Name</label>
              <input id="retCompName" class="input" placeholder="Required if approving KYC retention" value="${esc(retCfg.complianceOfficerName)}" ${!state.isAdmin ? "disabled" : ""} />
            </div>
            <div>
              <label class="field-label">Compliance Approval Reference</label>
              <input id="retCompNote" class="input" placeholder="Policy / Circular / Sign-off ID" value="${esc(retCfg.complianceApprovalNote)}" ${!state.isAdmin ? "disabled" : ""} />
            </div>
          </div>
        </div>

        ${state.isAdmin ? `<div style="margin-bottom:18px;"><button id="btnPreviewRetentionSave" class="btn btn-primary">Preview Impact &amp; Save Retention Policy</button></div>` : ""}

        <h4 style="margin-bottom:8px;">Upcoming &amp; Pending Deletion Queue (${pendingDeletionLeads.length})</h4>
        <div class="table-wrap" style="margin-bottom:18px;">
          <table>
            <thead><tr><th>Lead</th><th>Customer</th><th>Rejected At</th><th>Delete After</th><th>Operation ID</th><th>Protection</th></tr></thead>
            <tbody>
              ${
                pendingDeletionLeads
                  .slice(0, 25)
                  .map((l) => {
                    const delMs = resolveTimestampMs(l.mediaDeleteAfter);
                    const elapsed = delMs !== null && delMs <= Date.now();
                    const holdText = l.legalHold
                      ? `<span class="badge REJECTED">LEGAL HOLD</span>`
                      : l.appealActive
                        ? `<span class="badge PENDING">APPEAL ACTIVE</span>`
                        : elapsed
                          ? `<span class="badge PENDING">DUE FOR CLEANUP</span>`
                          : `<span class="badge OPEN">SCHEDULED</span>`;
                    return `
                  <tr>
                    <td><strong>${esc(l.leadNumber || l.id)}</strong></td>
                    <td>${esc(l.customerName)}</td>
                    <td>${esc(fmtTs(l.rejectedAt))}</td>
                    <td>${esc(fmtTs(l.mediaDeleteAfter))}</td>
                    <td><code>${esc(l.operationId || "—")}</code></td>
                    <td>${holdText}</td>
                  </tr>`;
                  })
                  .join("") || `<tr><td colspan="6"><div class="empty-state">No rejected leads currently scheduled for media deletion.</div></td></tr>`
              }
            </tbody>
          </table>
        </div>

        <h4 style="margin-bottom:8px;">Cleanup Run History &amp; Failure Report (${cleanupRuns.length})</h4>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Run ID</th><th>Mode</th><th>Operator</th><th>Started</th><th>Eligible</th><th>Deleted</th><th>Failures</th><th>Status</th></tr></thead>
            <tbody>
              ${
                cleanupRuns
                  .slice(0, 20)
                  .map((r) => `
                  <tr>
                    <td><code>${esc(r.runId || r.id)}</code></td>
                    <td><span class="badge ${r.dryRun ? "OPEN" : "APPROVED"}">${r.dryRun ? "DRY-RUN" : "EXECUTE"}</span></td>
                    <td>${esc(r.operatorEmail || "—")}</td>
                    <td>${esc(fmtTs(r.startedAt))}</td>
                    <td>${Number(r.eligibleLeads || 0)}</td>
                    <td>${Number(r.deletedObjects || 0)}</td>
                    <td>${Number(r.failedCount || 0)}${Array.isArray(r.errors) && r.errors.length ? `<br><small style="color:var(--danger-fg);">${esc(r.errors[0]?.error || "Error")}</small>` : ""}</td>
                    <td><span class="badge ${r.status === "COMPLETED" ? "APPROVED" : r.status === "PARTIAL_FAILURE" ? "PENDING" : "REJECTED"}">${esc(r.status || "UNKNOWN")}</span></td>
                  </tr>`)
                  .join("") || `<tr><td colspan="8"><div class="empty-state">No media cleanup runs recorded yet.</div></td></tr>`
              }
            </tbody>
          </table>
        </div>
      `
          : tab === "options"
          ? `
        <div class="toolbar">
          <select id="optCategorySel">
            ${FLMS_CONFIG.masterOptionCategories.map((c) => `<option value="${esc(c.key)}" ${selectedOptCat === c.key ? "selected" : ""}>${esc(c.label)}</option>`).join("")}
          </select>
          <input id="optSearchInput" class="input" placeholder="Search label or code..." value="${esc(state.filters.masterOptSearch || "")}" />
          ${canManage ? `<button id="btnNewMasterOpt" class="btn btn-orange btn-sm">+ Add Option</button>` : ""}
          ${state.isAdmin && masterOptions.length === 0 ? `<button id="btnSeedMasterOpts" class="btn btn-outline btn-sm">Seed Defaults</button>` : ""}
        </div>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Code</th><th>Label</th><th>Description</th><th>Order</th><th>Status</th><th>Actions</th></tr></thead>
            <tbody>
              ${
                filteredOpts
                  .map((o) => {
                    const stBadge = o.archived ? "ARCHIVED" : o.active ? "ACTIVE" : "INACTIVE";
                    const stText = o.archived ? "ARCHIVED" : o.active ? "ACTIVE" : "DISABLED";
                    return `
                  <tr>
                    <td><code>${esc(o.code)}</code></td>
                    <td><strong>${esc(o.label)}</strong></td>
                    <td>${esc(o.description || "—")}</td>
                    <td>${o.sortOrder ?? 10}</td>
                    <td><span class="badge ${stBadge}">${stText}</span></td>
                    <td style="white-space:nowrap;">
                      ${
                        canManage
                          ? `
                        <button class="btn btn-outline btn-sm btn-edit-opt" data-id="${esc(o.id)}">Edit</button>
                        ${
                          !o.archived
                            ? `<button class="btn ${o.active ? "btn-warn" : "btn-success"} btn-sm btn-tog-opt" data-id="${esc(o.id)}" data-active="${!o.active}">${o.active ? "Disable" : "Enable"}</button>
                               <button class="btn btn-outline btn-sm btn-arch-opt" data-id="${esc(o.id)}" data-arch="true">Archive</button>`
                            : `<button class="btn btn-success btn-sm btn-arch-opt" data-id="${esc(o.id)}" data-arch="false">Restore</button>`
                        }
                        ${state.isAdmin ? `<button class="btn btn-danger btn-sm btn-del-opt" data-id="${esc(o.id)}">Delete</button>` : ""}
                      `
                          : "Read-only"
                      }
                    </td>
                  </tr>`;
                  })
                  .join("") || `<tr><td colspan="6"><div class="empty-state">No options configured for this category yet. Click <strong>+ Add Option</strong>${state.isAdmin && masterOptions.length === 0 ? " or <strong>Seed Defaults</strong>" : ""}.</div></td></tr>`
              }
            </tbody>
          </table>
        </div>
      `
          : buildDsaTableSectionHtml(state)
      }
    </div>
  `;

  container.querySelectorAll("[data-stab]").forEach((b) => {
    b.addEventListener("click", () => {
      state.settingsTab = b.dataset.stab;
      renderSettingsModule(container, state, db, toast, openModal);
    });
  });

  // Policies Save with Pre-Save Impact Summary
  container.querySelector("#btnPreviewSysSave")?.addEventListener("click", () => {
    const payload = {
      companyName: container.querySelector("#sysCompany").value.trim() || "FLMS Enterprise Lending",
      defaultMonthlyLeadTarget: Number(container.querySelector("#sysLeadTarget").value || 20),
      defaultMonthlyVolumeTarget: Number(container.querySelector("#sysVolTarget").value || 5000000),
      slaPendingDocsHours: Number(container.querySelector("#sysSla").value || 48),
      panMaskingEnabled: container.querySelector("#sysPanMask").value === "true",
      notificationsEnabled: container.querySelector("#sysNotif").value === "true",
      pipelineStages: FLMS_CONFIG.pipelineStages,
      updatedAt: serverTimestamp(),
      updatedBy: state.actorName
    };
    const activeStaffCount = (state.users || []).filter((u) => (u.status || "ACTIVE") === "ACTIVE").length;
    openAuditConfirmModal({
      openModal,
      title: "Pre-Save Impact Summary — Shared System Settings",
      summaryHtml: `
        <div><strong>Scope:</strong> Applies to all <strong>${activeStaffCount}</strong> active employees across Android App, Staff Web App, and Admin Panel.</div>
        <ul style="margin:8px 0 0 18px;">
          <li>Company Name: <strong>${esc(sys.companyName)}</strong> &rarr; <strong>${esc(payload.companyName)}</strong></li>
          <li>Default Lead Target: <strong>${sys.defaultMonthlyLeadTarget}</strong> &rarr; <strong>${payload.defaultMonthlyLeadTarget}</strong></li>
          <li>Default Volume Target: <strong>${fmtInr(sys.defaultMonthlyVolumeTarget)}</strong> &rarr; <strong>${fmtInr(payload.defaultMonthlyVolumeTarget)}</strong></li>
          <li>Pending Docs SLA: <strong>${sys.slaPendingDocsHours}h</strong> &rarr; <strong>${payload.slaPendingDocsHours}h</strong></li>
          <li>PAN Masking: <strong>${payload.panMaskingEnabled ? "ENFORCED" : "DISABLED"}</strong> · Notifications: <strong>${payload.notificationsEnabled ? "ENABLED" : "PAUSED"}</strong></li>
        </ul>
      `,
      defaultReason: "Updated enterprise system configuration",
      confirmLabel: "Apply Across All Apps",
      toast,
      onConfirm: async (reason) => {
        await setDoc(doc(db, "system_settings", "global"), payload);
        await writeAuditLog(db, {
          actorUid: state.user.uid,
          actorName: state.actorName,
          targetType: "SYSTEM_SETTINGS",
          targetId: "global",
          action: "SETTINGS_UPDATED",
          previousValue: { companyName: sys.companyName, slaPendingDocsHours: sys.slaPendingDocsHours },
          newValue: { companyName: payload.companyName, slaPendingDocsHours: payload.slaPendingDocsHours },
          reason,
          category: "SETTINGS"
        });
        toast("Shared system settings confirmed and synchronized.");
      }
    });
  });

  // Media Retention Compliance Lock & Save Handler (Owner / Admin Only)
  const kycAppChk = container.querySelector("#retKycApproved");
  const kycExclChk = container.querySelector("#retExcludeKyc");
  kycAppChk?.addEventListener("change", () => {
    if (!kycExclChk) return;
    if (!kycAppChk.checked) {
      kycExclChk.checked = true;
      kycExclChk.disabled = true;
    } else if (state.isAdmin) {
      kycExclChk.disabled = false;
    }
  });

  container.querySelector("#btnPreviewRetentionSave")?.addEventListener("click", () => {
    if (!state.isAdmin) return toast("Only Owner/Admin can change media retention settings.");
    const kycApproved = Boolean(container.querySelector("#retKycApproved")?.checked);
    const compName = String(container.querySelector("#retCompName")?.value || "").trim();
    const compNote = String(container.querySelector("#retCompNote")?.value || "").trim();
    if (kycApproved && (!compName || !compNote)) {
      return toast("Enter Compliance Officer name and approval reference before unlocking KYC retention.");
    }
    const selectedCats = Array.from(container.querySelectorAll(".ret-cat-chk:checked")).map((c) => c.value);
    const nextCfg = normalizeMediaRetentionSettings({
      enabled: container.querySelector("#retEnabled")?.value === "true",
      retentionDays: Number(container.querySelector("#retDays")?.value || 30),
      eligibleCategories: selectedCats,
      excludeKyc: kycApproved ? Boolean(container.querySelector("#retExcludeKyc")?.checked) : true,
      kycRetentionApproved: kycApproved,
      complianceOfficerName: compName,
      complianceApprovalNote: compNote,
      legalHoldOverrideAllowed: container.querySelector("#retLegalOverride")?.value === "true"
    });
    openAuditConfirmModal({
      openModal,
      title: "Pre-Save Impact Summary — Media Retention Policy",
      summaryHtml: `
        <ul style="margin:6px 0 0 18px;">
          <li>Auto-Cleanup Status: <strong>${retCfg.enabled ? "ENABLED" : "DISABLED"}</strong> &rarr; <strong>${nextCfg.enabled ? "ENABLED" : "DISABLED"}</strong></li>
          <li>Retention Period: <strong>${retCfg.retentionDays} days</strong> &rarr; <strong>${nextCfg.retentionDays} days</strong></li>
          <li>Eligible Photo Categories: <code>${esc(nextCfg.eligibleCategories.join(", "))}</code></li>
          <li>KYC Protection: <strong>${nextCfg.excludeKyc ? "EXCLUDED (Protected)" : "UNLOCKED BY COMPLIANCE"}</strong></li>
          <li>Legal Hold Override: <strong>${nextCfg.legalHoldOverrideAllowed ? "ALLOWED" : "BLOCKED"}</strong></li>
        </ul>
      `,
      defaultReason: "Updated rejected-lead media retention policy",
      confirmLabel: "Save Retention Policy",
      confirmClass: nextCfg.enabled ? "btn-warn" : "btn-primary",
      toast,
      onConfirm: async (reason) => {
        await setDoc(doc(db, "system_settings", "media_retention"), {
          ...nextCfg,
          updatedAt: serverTimestamp(),
          updatedBy: state.actorName,
          updatedByUid: state.user.uid
        });
        await writeAuditLog(db, {
          actorUid: state.user.uid,
          actorName: state.actorName,
          targetType: "SYSTEM_SETTINGS",
          targetId: "media_retention",
          action: "MEDIA_RETENTION_POLICY_UPDATED",
          previousValue: { enabled: retCfg.enabled, retentionDays: retCfg.retentionDays, excludeKyc: retCfg.excludeKyc },
          newValue: { enabled: nextCfg.enabled, retentionDays: nextCfg.retentionDays, excludeKyc: nextCfg.excludeKyc },
          reason,
          category: "SETTINGS"
        });
        toast("Media retention policy saved and logged.");
      }
    });
  });

  // Master Options Handlers
  container.querySelector("#optCategorySel")?.addEventListener("change", (e) => {
    state.filters.masterOptType = e.target.value;
    renderSettingsModule(container, state, db, toast, openModal);
  });
  container.querySelector("#optSearchInput")?.addEventListener("input", (e) => {
    state.filters.masterOptSearch = e.target.value;
    renderSettingsModule(container, state, db, toast, openModal);
  });
  container.querySelector("#btnSeedMasterOpts")?.addEventListener("click", async () => {
    try {
      const batch = writeBatch(db);
      for (const item of DEFAULT_SEED_OPTIONS) {
        const ref = doc(db, "master_options", `opt_${item.optionType.toLowerCase()}_${item.code.toLowerCase()}`);
        batch.set(ref, { ...item, description: "", active: true, archived: false, updatedBy: state.user.uid, createdAt: serverTimestamp(), updatedAt: serverTimestamp() });
      }
      await batch.commit();
      await writeAuditLog(db, {
        actorUid: state.user.uid,
        actorName: state.actorName,
        targetType: "MASTER_OPTIONS",
        targetId: "seed",
        action: "MASTER_OPTIONS_SEEDED",
        reason: "Initialized baseline configurable master options",
        category: "SETTINGS"
      });
      toast("Seeded default master options.");
    } catch (err) {
      toast(formatFirebaseError(err, "Failed to seed master options."));
    }
  });

  const openOptionModal = (existing = null) => {
    const isEdit = Boolean(existing);
    openModal(
      isEdit ? `Edit Master Option — ${existing.label}` : "Create Master Option",
      `
      <div class="grid-2" style="gap:12px;">
        <div><label class="field-label">Category *</label>
          <select id="moType" ${isEdit ? "disabled" : ""}>
            ${FLMS_CONFIG.masterOptionCategories.map((c) => `<option value="${esc(c.key)}" ${(existing?.optionType || selectedOptCat) === c.key ? "selected" : ""}>${esc(c.label)}</option>`).join("")}
          </select>
        </div>
        <div><label class="field-label">Code *</label><input id="moCode" class="input" value="${esc(existing?.code || "")}" placeholder="e.g., GOLD_LOAN" /></div>
        <div><label class="field-label">Display Label *</label><input id="moLabel" class="input" value="${esc(existing?.label || "")}" placeholder="e.g., Gold Loan Financing" /></div>
        <div><label class="field-label">Sort Order</label><input id="moOrder" class="input" type="number" value="${existing?.sortOrder ?? 10}" /></div>
        <div style="grid-column:1 / -1;"><label class="field-label">Description</label><input id="moDesc" class="input" value="${esc(existing?.description || "")}" placeholder="Operational note or usage guideline" /></div>
      </div>
      <div style="margin-top:12px;"><label class="field-label">Audit Reason *</label><input id="moReason" class="input" value="${isEdit ? `Updated option ${existing.code}` : `Added option`}" /></div>
      <div id="moErr" class="error-banner hidden"></div>
      <div style="margin-top:16px;display:flex;justify-content:flex-end;gap:10px;">
        <button id="btnCancelMo" type="button" class="btn btn-outline">Cancel</button>
        <button id="btnSaveMo" type="button" class="btn btn-primary">${isEdit ? "Save Option" : "Create Option"}</button>
      </div>
      `,
      (modalEl, close) => {
        modalEl.querySelector("#btnCancelMo")?.addEventListener("click", close);
        const btn = modalEl.querySelector("#btnSaveMo");
        const errBox = modalEl.querySelector("#moErr");
        btn?.addEventListener("click", async () => {
          const optionType = modalEl.querySelector("#moType").value;
          const code = modalEl.querySelector("#moCode").value.trim().toUpperCase().replace(/[^A-Z0-9_]/g, "_");
          const label = modalEl.querySelector("#moLabel").value.trim();
          const sortOrder = Number(modalEl.querySelector("#moOrder").value || 10);
          const description = modalEl.querySelector("#moDesc").value.trim();
          const reason = modalEl.querySelector("#moReason").value.trim();
          if (!code || !label || reason.length < 3) {
            errBox.textContent = "Code, Display Label, and audit reason are required.";
            errBox.classList.remove("hidden");
            return;
          }
          btn.disabled = true;
          btn.textContent = "Saving...";
          try {
            if (isEdit) {
              await updateDoc(doc(db, "master_options", existing.id), {
                code, label, sortOrder, description, updatedBy: state.user.uid, updatedAt: serverTimestamp()
              });
              await writeAuditLog(db, {
                actorUid: state.user.uid, actorName: state.actorName, targetType: "MASTER_OPTION", targetId: existing.id, action: "OPTION_UPDATED", reason, category: "SETTINGS"
              });
              toast(`Option "${label}" updated.`);
            } else {
              const ref = doc(collection(db, "master_options"));
              await setDoc(ref, {
                optionType, code, label, sortOrder, description, active: true, archived: false, updatedBy: state.user.uid, createdAt: serverTimestamp(), updatedAt: serverTimestamp()
              });
              await writeAuditLog(db, {
                actorUid: state.user.uid, actorName: state.actorName, targetType: "MASTER_OPTION", targetId: ref.id, action: "OPTION_CREATED", reason, category: "SETTINGS"
              });
              toast(`Option "${label}" added.`);
            }
            close();
          } catch (err) {
            errBox.textContent = formatFirebaseError(err, "Failed to save option.");
            errBox.classList.remove("hidden");
            btn.disabled = false;
            btn.textContent = isEdit ? "Save Option" : "Create Option";
          }
        });
      }
    );
  };

  container.querySelector("#btnNewMasterOpt")?.addEventListener("click", () => openOptionModal(null));
  container.querySelectorAll(".btn-edit-opt").forEach((b) => {
    b.addEventListener("click", () => {
      const o = masterOptions.find((x) => x.id === b.dataset.id);
      if (o) openOptionModal(o);
    });
  });
  container.querySelectorAll(".btn-tog-opt").forEach((b) => {
    b.addEventListener("click", () => {
      const o = masterOptions.find((x) => x.id === b.dataset.id);
      const next = b.dataset.active === "true";
      if (!o) return;
      openAuditConfirmModal({
        openModal,
        title: `${next ? "Enable" : "Disable"} Option — ${o.label}`,
        summaryHtml: `Option <strong>${esc(o.label)}</strong> (<code>${esc(o.code)}</code>).`,
        defaultReason: `${next ? "Enabled" : "Disabled"} option ${o.code}`,
        confirmLabel: next ? "Enable" : "Disable",
        confirmClass: next ? "btn-success" : "btn-warn",
        toast,
        onConfirm: async (reason) => {
          await updateDoc(doc(db, "master_options", o.id), { active: next, updatedBy: state.user.uid, updatedAt: serverTimestamp() });
          await writeAuditLog(db, { actorUid: state.user.uid, actorName: state.actorName, targetType: "MASTER_OPTION", targetId: o.id, action: next ? "OPTION_ENABLED" : "OPTION_DISABLED", reason, category: "SETTINGS" });
          toast(`Option ${o.label} ${next ? "enabled" : "disabled"}.`);
        }
      });
    });
  });
  container.querySelectorAll(".btn-arch-opt").forEach((b) => {
    b.addEventListener("click", () => {
      const o = masterOptions.find((x) => x.id === b.dataset.id);
      const arch = b.dataset.arch === "true";
      if (!o) return;
      openAuditConfirmModal({
        openModal,
        title: `${arch ? "Archive" : "Restore"} Option — ${o.label}`,
        summaryHtml: `Option <strong>${esc(o.label)}</strong>.`,
        defaultReason: `${arch ? "Archived" : "Restored"} option ${o.code}`,
        confirmLabel: arch ? "Archive" : "Restore",
        confirmClass: arch ? "btn-warn" : "btn-success",
        toast,
        onConfirm: async (reason) => {
          await updateDoc(doc(db, "master_options", o.id), {
            archived: arch, active: arch ? false : true, archivedBy: arch ? state.user.uid : "", updatedBy: state.user.uid, updatedAt: serverTimestamp()
          });
          await writeAuditLog(db, { actorUid: state.user.uid, actorName: state.actorName, targetType: "MASTER_OPTION", targetId: o.id, action: arch ? "OPTION_ARCHIVED" : "OPTION_RESTORED", reason, category: "SETTINGS" });
          toast(`Option ${o.label} ${arch ? "archived" : "restored"}.`);
        }
      });
    });
  });
  container.querySelectorAll(".btn-del-opt").forEach((b) => {
    b.addEventListener("click", () => {
      const o = masterOptions.find((x) => x.id === b.dataset.id);
      if (!o) return;
      openAuditConfirmModal({
        openModal,
        title: `Delete Master Option — ${o.label}`,
        summaryHtml: `Permanently delete <strong>${esc(o.label)}</strong> (<code>${esc(o.code)}</code>).`,
        defaultReason: `Deleted option ${o.code}`,
        confirmLabel: "Delete Permanently",
        confirmClass: "btn-danger",
        toast,
        onConfirm: async (reason) => {
          await deleteDoc(doc(db, "master_options", o.id));
          await writeAuditLog(db, { actorUid: state.user.uid, actorName: state.actorName, targetType: "MASTER_OPTION", targetId: o.id, action: "OPTION_DELETED", reason, category: "SETTINGS" });
          toast(`Option ${o.label} deleted.`);
        }
      });
    });
  });

  bindDsaSectionHandlers(container, state, db, toast, openModal, () => renderSettingsModule(container, state, db, toast, openModal));
}

function getFilteredDsas(state) {
  const dsas = state.dsas || [];
  const q = String(state.filters.dsaSearch || "").trim().toLowerCase();
  const brFilter = state.filters.dsaBranch || "ALL";
  const stFilter = state.filters.dsaStatus || "ALL";

  return dsas.filter((d) => {
    const matchText =
      !q ||
      (d.name || "").toLowerCase().includes(q) ||
      (d.dsaCode || "").toLowerCase().includes(q) ||
      (d.mobile || "").toLowerCase().includes(q) ||
      (d.branchName || "").toLowerCase().includes(q);
    const matchBranch = brFilter === "ALL" || d.branchId === brFilter;
    const statusKey = d.archived ? "ARCHIVED" : d.active !== false ? "ACTIVE" : "DISABLED";
    const matchStatus = stFilter === "ALL" || statusKey === stFilter;
    return matchText && matchBranch && matchStatus;
  });
}

function buildDsaTableSectionHtml(state) {
  const canManage =
    state.isAdmin ||
    canPerm(state, "dsa.manage", "edit").allowed ||
    canPerm(state, "settings.manage", "edit").allowed;
  const dsas = state.dsas || [];
  const branches = state.branches || [];
  const leads = state.leads || [];
  const filteredDsas = getFilteredDsas(state);
  const brFilter = state.filters.dsaBranch || "ALL";
  const stFilter = state.filters.dsaStatus || "ALL";

  return `
    <div class="toolbar">
      <input id="dsaSearchInput" class="input" placeholder="Search DSA code, partner, mobile, or branch..." value="${esc(state.filters.dsaSearch || "")}" />
      <select id="dsaBranchFilter">
        <option value="ALL" ${brFilter === "ALL" ? "selected" : ""}>All Branches (${branches.length})</option>
        ${branches.map((b) => `<option value="${esc(b.id)}" ${brFilter === b.id ? "selected" : ""}>${esc(b.name)}</option>`).join("")}
      </select>
      <select id="dsaStatusFilter">
        <option value="ALL" ${stFilter === "ALL" ? "selected" : ""}>All Statuses (${dsas.length})</option>
        <option value="ACTIVE" ${stFilter === "ACTIVE" ? "selected" : ""}>Active Only</option>
        <option value="DISABLED" ${stFilter === "DISABLED" ? "selected" : ""}>Disabled</option>
        <option value="ARCHIVED" ${stFilter === "ARCHIVED" ? "selected" : ""}>Archived</option>
      </select>
      ${canManage ? `<button id="btnNewDsaModal" class="btn btn-orange btn-sm">+ Add DSA Partner</button>` : ""}
    </div>
    <div class="table-wrap">
      <table>
        <thead><tr><th>Code &amp; Partner</th><th>Mobile</th><th>Branch</th><th>Commission %</th><th>Leads</th><th>Status</th><th>Actions</th></tr></thead>
        <tbody>
          ${
            filteredDsas
              .map((d) => {
                const usage = leads.filter((l) => l.dsaId === d.id || l.dsaId === d.dsaCode).length;
                const stBadge = d.archived ? "ARCHIVED" : d.active !== false ? "ACTIVE" : "INACTIVE";
                const stText = d.archived ? "ARCHIVED" : d.active !== false ? "ACTIVE" : "DISABLED";
                return `
              <tr>
                <td><strong>${esc(d.dsaCode)}</strong><br>${esc(d.name)}</td>
                <td>${esc(d.mobile)}</td>
                <td>${esc(d.branchName)}</td>
                <td>${Number(d.commissionRatePercent ?? 0)}%</td>
                <td>${usage}</td>
                <td><span class="badge ${stBadge}">${stText}</span></td>
                <td style="white-space:nowrap;">
                  <button class="btn btn-outline btn-sm btn-view-dsa" data-id="${esc(d.id)}">View</button>
                  ${
                    canManage
                      ? `
                    <button class="btn btn-outline btn-sm btn-edit-dsa" data-id="${esc(d.id)}">Edit</button>
                    ${
                      !d.archived
                        ? `<button class="btn ${d.active !== false ? "btn-warn" : "btn-success"} btn-sm btn-tog-dsa" data-id="${esc(d.id)}" data-active="${d.active === false}">${d.active !== false ? "Disable" : "Enable"}</button>
                           <button class="btn btn-outline btn-sm btn-arch-dsa" data-id="${esc(d.id)}" data-arch="true">Archive</button>`
                        : `<button class="btn btn-success btn-sm btn-arch-dsa" data-id="${esc(d.id)}" data-arch="false">Restore</button>`
                    }
                    ${state.isAdmin ? `<button class="btn btn-danger btn-sm btn-del-dsa" data-id="${esc(d.id)}">Delete</button>` : ""}
                  `
                      : ""
                  }
                </td>
              </tr>`;
              })
              .join("") || `<tr><td colspan="7"><div class="empty-state">No matching DSA partners found.</div></td></tr>`
          }
        </tbody>
      </table>
    </div>
  `;
}

export function renderDsaPartnersModule(container, state, db, toast, openModal) {
  const dsas = state.dsas || [];
  const leads = state.leads || [];
  const activeCount = dsas.filter((d) => !d.archived && d.active !== false).length;
  const archivedCount = dsas.filter((d) => d.archived).length;
  const disabledCount = dsas.filter((d) => !d.archived && d.active === false).length;
  const dsaLinkedLeads = leads.filter((l) => l.dsaId && dsas.some((d) => d.id === l.dsaId || d.dsaCode === l.dsaId)).length;

  container.innerHTML = `
    <div class="kpi-grid">
      <div class="kpi-card"><div class="kpi-label">Total DSA Partners</div><div class="kpi-val">${dsas.length}</div><div class="kpi-sub">${activeCount} active channel partners</div></div>
      <div class="kpi-card"><div class="kpi-label">Disabled / Archived</div><div class="kpi-val">${disabledCount + archivedCount}</div><div class="kpi-sub">${disabledCount} disabled · ${archivedCount} archived</div></div>
      <div class="kpi-card"><div class="kpi-label">DSA-Sourced Leads</div><div class="kpi-val">${dsaLinkedLeads}</div><div class="kpi-sub">Attributed across active branches</div></div>
    </div>

    <div class="panel-card">
      <div class="panel-header">
        <div>
          <h3>DSA Partner Directory &amp; Governance</h3>
          <p class="help-text">Onboard Direct Selling Agents, manage branch mapping and commission rates, and inspect attributed lead pipelines.</p>
        </div>
      </div>
      ${buildDsaTableSectionHtml(state)}
    </div>
  `;

  bindDsaSectionHandlers(container, state, db, toast, openModal, () => renderDsaPartnersModule(container, state, db, toast, openModal));
}

function bindDsaSectionHandlers(container, state, db, toast, openModal, onRerender) {
  const dsas = state.dsas || [];
  const branches = state.branches || [];
  const leads = state.leads || [];

  container.querySelector("#dsaSearchInput")?.addEventListener("input", (e) => {
    state.filters.dsaSearch = e.target.value;
    onRerender();
  });
  container.querySelector("#dsaBranchFilter")?.addEventListener("change", (e) => {
    state.filters.dsaBranch = e.target.value;
    onRerender();
  });
  container.querySelector("#dsaStatusFilter")?.addEventListener("change", (e) => {
    state.filters.dsaStatus = e.target.value;
    onRerender();
  });

  container.querySelectorAll(".btn-view-dsa").forEach((b) => {
    b.addEventListener("click", () => {
      const d = dsas.find((x) => x.id === b.dataset.id);
      if (!d) return;
      const dsaLeads = leads.filter((l) => l.dsaId === d.id || l.dsaId === d.dsaCode);
      const stText = d.archived ? "ARCHIVED" : d.active !== false ? "ACTIVE" : "DISABLED";
      const stBadge = d.archived ? "ARCHIVED" : d.active !== false ? "ACTIVE" : "INACTIVE";
      openModal(
        `DSA Partner Details — ${d.dsaCode}`,
        `
        <div class="grid-2" style="gap:12px;font-size:13px;margin-bottom:14px;">
          <div><label class="field-label">DSA Code</label><strong>${esc(d.dsaCode)}</strong></div>
          <div><label class="field-label">Partner / Firm Name</label><strong>${esc(d.name)}</strong></div>
          <div><label class="field-label">Contact Mobile</label>${esc(d.mobile)}</div>
          <div><label class="field-label">Assigned Branch</label>${esc(d.branchName || "Unassigned")}</div>
          <div><label class="field-label">Commission Rate</label>${Number(d.commissionRatePercent ?? 0)}%</div>
          <div><label class="field-label">Lifecycle Status</label><span class="badge ${stBadge}">${stText}</span></div>
          <div><label class="field-label">Linked Leads</label><strong>${dsaLeads.length}</strong></div>
          <div><label class="field-label">Last Updated</label>${fmtTs(d.updatedAt || d.createdAt)}</div>
        </div>
        <h4 style="margin-bottom:8px;">Recent Attributed Leads (${dsaLeads.length})</h4>
        <div class="table-wrap" style="max-height:220px;overflow-y:auto;">
          <table>
            <thead><tr><th>Lead #</th><th>Customer</th><th>Loan Amount</th><th>Status</th><th>Updated</th></tr></thead>
            <tbody>
              ${
                dsaLeads
                  .slice(0, 15)
                  .map((l) => `<tr><td><strong>${esc(l.leadNumber || l.id)}</strong></td><td>${esc(l.customerName)}</td><td>${fmtInr(l.loanAmount)}</td><td><span class="badge ${esc(l.status || "OPEN")}">${esc(l.status || "OPEN")}</span></td><td>${fmtTs(l.updatedAt || l.createdAt)}</td></tr>`)
                  .join("") || `<tr><td colspan="5"><div class="empty-state">No leads sourced by this DSA yet.</div></td></tr>`
              }
            </tbody>
          </table>
        </div>
        `
      );
    });
  });

  const openDsaModal = (existing = null) => {
    const isEdit = Boolean(existing);
    const activeBranches = branches.filter((b) => !b.archived && b.active !== false);
    const selectableBranches =
      isEdit && existing?.branchId && !activeBranches.some((b) => b.id === existing.branchId)
        ? [...activeBranches, ...branches.filter((b) => b.id === existing.branchId)]
        : activeBranches;

    openModal(
      isEdit ? `Edit DSA Partner — ${existing.name}` : "Create DSA Partner",
      `
      <div class="grid-2" style="gap:12px;">
        <div><label class="field-label">DSA Code *</label><input id="dmCode" class="input" value="${esc(existing?.dsaCode || "")}" placeholder="DSA-201" /></div>
        <div><label class="field-label">Firm / Partner Name *</label><input id="dmName" class="input" value="${esc(existing?.name || "")}" placeholder="FinEdge Partners" /></div>
        <div><label class="field-label">Mobile (10–15 digits) *</label><input id="dmMob" class="input" value="${esc(existing?.mobile || "")}" placeholder="9876543210" /></div>
        <div><label class="field-label">Branch *</label>
          <select id="dmBr">${selectableBranches.map((b) => `<option value="${esc(b.id)}" ${existing?.branchId === b.id ? "selected" : ""}>${esc(b.name)}${b.active === false || b.archived ? " (Inactive)" : ""}</option>`).join("") || `<option value="">No active branches available</option>`}</select>
        </div>
        <div><label class="field-label">Commission % (0–20)</label><input id="dmRate" class="input" type="number" step="0.1" min="0" max="20" value="${existing?.commissionRatePercent ?? 1.5}" /></div>
      </div>
      <div style="margin-top:12px;"><label class="field-label">Audit Reason *</label><input id="dmReason" class="input" value="${isEdit ? `Updated DSA ${existing.dsaCode}` : "Onboarded new DSA partner"}" /></div>
      <div id="dmErr" class="error-banner hidden"></div>
      <div style="margin-top:16px;display:flex;justify-content:flex-end;gap:10px;">
        <button id="btnCancelDm" type="button" class="btn btn-outline">Cancel</button>
        <button id="btnSaveDm" type="button" class="btn btn-primary">${isEdit ? "Save DSA" : "Create DSA"}</button>
      </div>
      `,
      (modalEl, close) => {
        modalEl.querySelector("#btnCancelDm")?.addEventListener("click", close);
        const btn = modalEl.querySelector("#btnSaveDm");
        const errBox = modalEl.querySelector("#dmErr");
        btn?.addEventListener("click", async () => {
          errBox.classList.add("hidden");
          const dsaCode = modalEl.querySelector("#dmCode").value.trim().toUpperCase();
          const name = modalEl.querySelector("#dmName").value.trim();
          const mobile = modalEl.querySelector("#dmMob").value.replace(/\D/g, "");
          const branchId = modalEl.querySelector("#dmBr").value;
          const branchObj = branches.find((b) => b.id === branchId);
          const commissionRatePercent = Number(modalEl.querySelector("#dmRate").value);
          const reason = modalEl.querySelector("#dmReason").value.trim();

          if (dsaCode.length < 2 || dsaCode.length > 32) {
            errBox.textContent = "DSA Code must be between 2 and 32 characters.";
            errBox.classList.remove("hidden");
            return;
          }
          if (name.length < 2 || name.length > 120) {
            errBox.textContent = "Partner / Firm Name must be between 2 and 120 characters.";
            errBox.classList.remove("hidden");
            return;
          }
          if (mobile.length < 10 || mobile.length > 15) {
            errBox.textContent = "Mobile number must be 10–15 digits.";
            errBox.classList.remove("hidden");
            return;
          }
          if (!branchObj || (!isEdit && (branchObj.archived || branchObj.active === false))) {
            errBox.textContent = "Select an active branch for this DSA partner.";
            errBox.classList.remove("hidden");
            return;
          }
          if (!Number.isFinite(commissionRatePercent) || commissionRatePercent < 0 || commissionRatePercent > 20) {
            errBox.textContent = "Commission % must be between 0 and 20.";
            errBox.classList.remove("hidden");
            return;
          }
          if (reason.length < 2) {
            errBox.textContent = "Audit reason is required.";
            errBox.classList.remove("hidden");
            return;
          }

          const duplicate = dsas.find(
            (d) => d.id !== existing?.id && (d.dsaCode || "").trim().toUpperCase() === dsaCode
          );
          if (duplicate) {
            errBox.textContent = `DSA Code "${dsaCode}" is already assigned to ${duplicate.name}.`;
            errBox.classList.remove("hidden");
            return;
          }

          btn.disabled = true;
          btn.textContent = "Saving...";
          let savedId = existing?.id || "";
          const payload = {
            dsaCode,
            name,
            mobile,
            branchId: branchObj.id,
            branchName: branchObj.name,
            commissionRatePercent,
            active: isEdit ? existing.active !== false : true,
            archived: isEdit ? Boolean(existing.archived) : false,
            updatedBy: state.user.uid,
            updatedAt: serverTimestamp()
          };
          try {
            if (isEdit) {
              await setDoc(doc(db, "dsa_partners", existing.id), payload, { merge: true });
            } else {
              const candidate = slugifyMasterId("dsa", dsaCode, 64);
              savedId = dsas.some((d) => d.id === candidate) ? `${candidate}_${Date.now().toString(36)}` : candidate;
              await setDoc(doc(db, "dsa_partners", savedId), { ...payload, createdAt: serverTimestamp() });
            }
          } catch (err) {
            errBox.textContent = formatFirebaseError(err, "Unable to save DSA partner.");
            errBox.classList.remove("hidden");
            btn.disabled = false;
            btn.textContent = isEdit ? "Save DSA" : "Create DSA";
            return;
          }

          close();
          try {
            await writeAuditLog(db, {
              actorUid: state.user.uid,
              actorName: state.actorName,
              targetType: "DSA_PARTNER",
              targetId: savedId,
              action: isEdit ? "DSA_UPDATED" : "DSA_CREATED",
              reason,
              category: "SETTINGS"
            });
            toast(`DSA ${dsaCode} ${isEdit ? "updated" : "created"}.`);
          } catch (_) {
            toast(`DSA ${dsaCode} saved (audit log warning).`);
          }
        });
      }
    );
  };

  container.querySelector("#btnNewDsaModal")?.addEventListener("click", () => openDsaModal(null));
  container.querySelectorAll(".btn-edit-dsa").forEach((b) => {
    b.addEventListener("click", () => {
      const d = dsas.find((x) => x.id === b.dataset.id);
      if (d) openDsaModal(d);
    });
  });
  container.querySelectorAll(".btn-tog-dsa").forEach((b) => {
    b.addEventListener("click", () => {
      const d = dsas.find((x) => x.id === b.dataset.id);
      const next = b.dataset.active === "true";
      if (!d) return;
      openAuditConfirmModal({
        openModal,
        title: `${next ? "Enable" : "Disable"} DSA — ${d.name}`,
        summaryHtml: `DSA Partner <strong>${esc(d.dsaCode)}</strong> (${esc(d.name)}).`,
        defaultReason: `${next ? "Enabled" : "Disabled"} DSA ${d.dsaCode}`,
        confirmLabel: next ? "Enable" : "Disable",
        confirmClass: next ? "btn-success" : "btn-warn",
        toast,
        onConfirm: async (reason) => {
          await updateDoc(doc(db, "dsa_partners", d.id), {
            active: next,
            archived: Boolean(d.archived),
            updatedBy: state.user.uid,
            updatedAt: serverTimestamp()
          });
          try {
            await writeAuditLog(db, {
              actorUid: state.user.uid,
              actorName: state.actorName,
              targetType: "DSA_PARTNER",
              targetId: d.id,
              action: next ? "DSA_ENABLED" : "DSA_DISABLED",
              reason,
              category: "SETTINGS"
            });
            toast(`DSA ${d.dsaCode} ${next ? "enabled" : "disabled"}.`);
          } catch (_) {
            toast(`DSA ${d.dsaCode} ${next ? "enabled" : "disabled"} (audit warning).`);
          }
        }
      });
    });
  });
  container.querySelectorAll(".btn-arch-dsa").forEach((b) => {
    b.addEventListener("click", () => {
      const d = dsas.find((x) => x.id === b.dataset.id);
      const arch = b.dataset.arch === "true";
      if (!d) return;
      openAuditConfirmModal({
        openModal,
        title: `${arch ? "Archive" : "Restore"} DSA — ${d.name}`,
        summaryHtml: `DSA Partner <strong>${esc(d.dsaCode)}</strong>.`,
        defaultReason: `${arch ? "Archived" : "Restored"} DSA ${d.dsaCode}`,
        confirmLabel: arch ? "Archive" : "Restore",
        confirmClass: arch ? "btn-warn" : "btn-success",
        toast,
        onConfirm: async (reason) => {
          await updateDoc(doc(db, "dsa_partners", d.id), {
            archived: arch,
            active: arch ? false : true,
            archivedBy: arch ? state.user.uid : "",
            updatedBy: state.user.uid,
            updatedAt: serverTimestamp()
          });
          try {
            await writeAuditLog(db, {
              actorUid: state.user.uid,
              actorName: state.actorName,
              targetType: "DSA_PARTNER",
              targetId: d.id,
              action: arch ? "DSA_ARCHIVED" : "DSA_RESTORED",
              reason,
              category: "SETTINGS"
            });
            toast(`DSA ${d.dsaCode} ${arch ? "archived" : "restored"}.`);
          } catch (_) {
            toast(`DSA ${d.dsaCode} ${arch ? "archived" : "restored"} (audit warning).`);
          }
        }
      });
    });
  });
  container.querySelectorAll(".btn-del-dsa").forEach((b) => {
    b.addEventListener("click", () => {
      const d = dsas.find((x) => x.id === b.dataset.id);
      if (!d) return;
      const usage = leads.filter((l) => l.dsaId === d.id || l.dsaId === d.dsaCode).length;
      if (usage > 0) {
        openModal(
          "Safe Delete Blocked — DSA Has Linked Leads",
          `<div class="warn-banner">Cannot permanently delete <strong>${esc(d.dsaCode)}</strong> because <strong>${usage}</strong> lead(s) reference this DSA. Use <strong>Disable</strong> or <strong>Archive</strong> instead.</div>`
        );
        return;
      }
      openAuditConfirmModal({
        openModal,
        title: `Delete DSA Partner — ${d.dsaCode}`,
        summaryHtml: `Verified <strong>0</strong> linked leads. Permanent delete cannot be undone.`,
        defaultReason: `Removed unused DSA ${d.dsaCode}`,
        confirmLabel: "Delete DSA",
        confirmClass: "btn-danger",
        toast,
        onConfirm: async (reason) => {
          await deleteDoc(doc(db, "dsa_partners", d.id));
          try {
            await writeAuditLog(db, {
              actorUid: state.user.uid,
              actorName: state.actorName,
              targetType: "DSA_PARTNER",
              targetId: d.id,
              action: "DSA_DELETED",
              reason,
              category: "SETTINGS"
            });
            toast(`DSA ${d.dsaCode} deleted.`);
          } catch (_) {
            toast(`DSA ${d.dsaCode} deleted (audit warning).`);
          }
        }
      });
    });
  });
}

/* ==================== 4. MY ADMIN PROFILE & AUTH CREDENTIALS ==================== */
export async function renderAdminProfileModule(container, state, auth, db, toast, openModal) {
  const user = auth.currentUser;
  const profile = state.profile || {};
  const adminDoc = user ? state.adminsMap?.[user.uid] : null;
  const isOwner = adminDoc?.isOwner === true;
  const webAuthn = await getWebAuthnCapability();

  container.innerHTML = `
    <div class="grid-2">
      <div class="panel-card">
        <div class="panel-header"><h3>My Account &amp; Authorization</h3></div>
        <div class="grid-2" style="gap:10px;font-size:13px;">
          <div><label class="field-label">Display Name</label><strong>${esc(state.actorName)}</strong></div>
          <div><label class="field-label">Role &amp; Governance</label>
            <span class="badge ${esc(state.role)}">${esc(state.role)}</span>
            ${state.isAdmin ? `<span class="badge ADMIN">${isOwner ? "PRIMARY OWNER ADMIN" : "ADMIN"}</span>` : ""}
          </div>
          <div><label class="field-label">FLMS Login ID</label><code>${esc(profile.loginId || user?.email?.split("@")[0] || "N/A")}</code></div>
          <div><label class="field-label">Employee Code</label><code>${esc(profile.employeeId || "ADMIN")}</code></div>
          <div><label class="field-label">Department / Designation</label>${esc(profile.department || "Governance")} · ${esc(profile.designation || state.role)}</div>
          <div><label class="field-label">Branch</label>${esc(profile.branchName || "Global Executive")}</div>
          <div><label class="field-label">Authentication Method</label>Login ID + Password (Spark Standard)</div>
          <div><label class="field-label">First-Login Rotation</label>${profile.mustChangePassword ? `<span class="badge PENDING">PENDING CHANGE</span>` : `<span class="badge ACTIVE">VERIFIED</span>`}</div>
        </div>

        <div style="margin-top:16px;padding-top:14px;border-top:1px solid var(--border);display:flex;gap:10px;flex-wrap:wrap;">
          <button id="btnChangePassModal" class="btn btn-primary">Change Password</button>
        </div>
      </div>

      <div class="panel-card">
        <div class="panel-header"><h3>Security, Biometric &amp; Session Policy</h3></div>
        <div class="info-banner" style="margin-top:0;">
          <strong>5-Minute Auto Sign-Out Active:</strong> Idle sessions trigger a 60-second countdown at 4:00 and automatically clear Firestore streams and sign out at 5:00 across tabs.
        </div>
        <div class="warn-banner">
          <strong>Web Browser Biometric / Passkey Readiness:</strong><br>
          ${esc(webAuthn.reason)}
        </div>
        <p style="font-size:12px;color:var(--text-muted);margin-top:10px;">
          Authentication uses Firebase Auth <code>EmailAuthProvider</code> bound to your FLMS Login ID. Plaintext or hashed passwords are never stored in Firestore.
        </p>
      </div>
    </div>
  `;

  container.querySelector("#btnChangePassModal")?.addEventListener("click", () => {
    openModal(
      "Change FLMS Password (Reauthenticated)",
      `
      <div style="display:flex;flex-direction:column;gap:10px;">
        <div>
          <label class="field-label">Current Password *</label>
          <div class="password-wrap"><input id="cpCurr" class="input" type="password" /><button type="button" class="password-toggle-btn" data-target="cpCurr">Show</button></div>
        </div>
        <div>
          <label class="field-label">New Strong Password *</label>
          <div class="password-wrap"><input id="cpNew" class="input" type="password" /><button type="button" class="password-toggle-btn" data-target="cpNew">Show</button></div>
        </div>
        <div>
          <label class="field-label">Confirm New Password *</label>
          <div class="password-wrap"><input id="cpConf" class="input" type="password" /><button type="button" class="password-toggle-btn" data-target="cpConf">Show</button></div>
        </div>
      </div>
      <div id="cpErr" class="error-banner hidden"></div>
      <div style="margin-top:16px;display:flex;justify-content:flex-end;gap:10px;">
        <button id="btnCancelCp" type="button" class="btn btn-outline">Cancel</button>
        <button id="btnSaveCp" type="button" class="btn btn-primary">Update Password</button>
      </div>
      `,
      (modalEl, close) => {
        modalEl.querySelectorAll(".password-toggle-btn").forEach((t) => {
          t.addEventListener("click", () => {
            const inp = modalEl.querySelector("#" + t.dataset.target);
            if (!inp) return;
            inp.type = inp.type === "password" ? "text" : "password";
            t.textContent = inp.type === "password" ? "Show" : "Hide";
          });
        });
        modalEl.querySelector("#btnCancelCp")?.addEventListener("click", close);
        const btn = modalEl.querySelector("#btnSaveCp");
        const errBox = modalEl.querySelector("#cpErr");
        btn?.addEventListener("click", async () => {
          btn.disabled = true;
          btn.textContent = "Updating...";
          errBox.classList.add("hidden");
          try {
            await changePasswordWithReauth({
              auth,
              db,
              currentPassword: modalEl.querySelector("#cpCurr").value,
              newPassword: modalEl.querySelector("#cpNew").value,
              confirmPassword: modalEl.querySelector("#cpConf").value
            });
            toast("Password updated securely.");
            close();
          } catch (err) {
            errBox.textContent = err.message;
            errBox.classList.remove("hidden");
            btn.disabled = false;
            btn.textContent = "Update Password";
          }
        });
      }
    );
  });
}
