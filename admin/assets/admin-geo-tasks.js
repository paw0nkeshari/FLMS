/*
 * File: admin-geo-tasks.js
 * Application: FLMS Admin Control Panel
 * Module: Geographic Hierarchy, Task Management, A-to-Z Field Configs & Lead Status Migration Preview
 * Purpose: Implements:
 *   1. Full Geography Master Management (/geo_countries, /geo_states, /geo_districts + linked Branches/PINs).
 *   2. Enterprise Task Management Console (/tasks + /tasks/{id}/history) with Create, Assign, Reassign,
 *      Edit, Priority, Due Date, Progress Status (OPEN/IN_PROGRESS/COMPLETED), and Overdue indicators.
 *   3. A-to-Z Page/Section/Field Configurator (/ui_field_configs) across Role, Branch, and Employee scopes.
 *   4. Non-Destructive Lead Status Migration Preview & Dry-Run Analyzer (read-only over production leads).
 */

import {
  collection,
  doc,
  setDoc,
  updateDoc,
  deleteDoc,
  onSnapshot,
  Timestamp,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/11.0.2/firebase-firestore.js";
import {
  FLMS_CONFIG,
  esc,
  fmtTs,
  normalizeLeadStatus,
  formatLeadStatusLabel,
  buildLeadMigrationPreview,
  formatFirebaseError,
  slugifyMasterId
} from "../../shared/flms-config.js";
import {
  UI_FIELD_CATALOG,
  evaluateFieldConfig,
  writeAuditLog
} from "./permissions.js";
import { openAuditConfirmModal } from "./admin-config-modules.js";

/* ==================== 5. GEOGRAPHIC HIERARCHY MANAGEMENT ==================== */
export function renderGeographyModule(container, state, db, toast, openModal, canManage) {
  const tab = state.geoTab || "countries";
  const countries = state.geoCountries || [];
  const states = state.geoStates || [];
  const districts = state.geoDistricts || [];
  const branches = state.branches || [];
  const q = (state.filters.geoSearch || "").toLowerCase();

  const countryOpts = countries.filter((c) => !c.archived);
  const stateOpts = states.filter((s) => !s.archived);

  container.innerHTML = `
    <div class="panel-card">
      <div class="panel-header">
        <div>
          <h3>Geographic Master Hierarchy</h3>
          <p class="help-text">Manage Country &rarr; State &rarr; District &rarr; Branch &rarr; Service Area / PIN codes with dependency-checked safe deletion and live sync to Android &amp; Staff Web.</p>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          ${canManage && state.isAdmin && countries.length === 0 ? `<button id="btnSeedGeo" class="btn btn-outline btn-sm">Seed India Geo Defaults</button>` : ""}
          ${canManage ? `<button id="btnNewGeoItem" class="btn btn-orange">+ Add ${tab === "countries" ? "Country" : tab === "states" ? "State" : "District"}</button>` : ""}
        </div>
      </div>

      <div class="subtabs">
        <button class="subtab-btn ${tab === "countries" ? "active" : ""}" data-gtab="countries">Countries (${countries.length})</button>
        <button class="subtab-btn ${tab === "states" ? "active" : ""}" data-gtab="states">States (${states.length})</button>
        <button class="subtab-btn ${tab === "districts" ? "active" : ""}" data-gtab="districts">Districts (${districts.length})</button>
        <button class="subtab-btn" id="btnJumpBranchesGeo">Branches &amp; PIN Areas (${branches.length}) &rarr;</button>
      </div>

      <div class="toolbar">
        <input id="geoSearchInput" class="input" placeholder="Search name, code, parent..." value="${esc(state.filters.geoSearch || "")}" />
      </div>

      <div class="table-wrap">
        ${
          tab === "countries"
            ? `
          <table>
            <thead><tr><th>Country Name</th><th>ISO Code</th><th>Linked States</th><th>Status</th><th>Actions</th></tr></thead>
            <tbody>
              ${countries
                .filter((c) => !q || (c.name || "").toLowerCase().includes(q) || (c.code || "").toLowerCase().includes(q))
                .map((c) => {
                  const childCount = states.filter((s) => s.countryId === c.id).length;
                  const badge = c.archived ? "ARCHIVED" : c.active ? "ACTIVE" : "INACTIVE";
                  const label = c.archived ? "ARCHIVED" : c.active ? "ACTIVE" : "DISABLED";
                  return `
                  <tr>
                    <td><strong>${esc(c.name)}</strong></td>
                    <td><code>${esc(c.code)}</code></td>
                    <td>${childCount} state(s)</td>
                    <td><span class="badge ${badge}">${label}</span></td>
                    <td style="white-space:nowrap;">
                      ${
                        canManage
                          ? `
                        <button class="btn btn-outline btn-sm btn-edit-geo" data-kind="countries" data-id="${esc(c.id)}">Edit</button>
                        ${!c.archived ? `<button class="btn ${c.active ? "btn-warn" : "btn-success"} btn-sm btn-tog-geo" data-col="geo_countries" data-id="${esc(c.id)}" data-active="${!c.active}">${c.active ? "Disable" : "Enable"}</button>
                        <button class="btn btn-outline btn-sm btn-arch-geo" data-col="geo_countries" data-id="${esc(c.id)}" data-arch="true">Archive</button>`
                        : `<button class="btn btn-success btn-sm btn-arch-geo" data-col="geo_countries" data-id="${esc(c.id)}" data-arch="false">Restore</button>`}
                        ${state.isAdmin ? `<button class="btn btn-danger btn-sm btn-del-geo" data-kind="countries" data-id="${esc(c.id)}">Delete</button>` : ""}
                      `
                          : "Read-only"
                      }
                    </td>
                  </tr>`;
                })
                .join("") || `<tr><td colspan="5"><div class="empty-state">No countries added yet.</div></td></tr>`}
            </tbody>
          </table>
        `
            : tab === "states"
            ? `
          <table>
            <thead><tr><th>State Name</th><th>Code</th><th>Country</th><th>Linked Districts</th><th>Status</th><th>Actions</th></tr></thead>
            <tbody>
              ${states
                .filter((s) => !q || (s.name || "").toLowerCase().includes(q) || (s.code || "").toLowerCase().includes(q) || (s.countryName || "").toLowerCase().includes(q))
                .map((s) => {
                  const childCount = districts.filter((d) => d.stateId === s.id).length;
                  const badge = s.archived ? "ARCHIVED" : s.active ? "ACTIVE" : "INACTIVE";
                  const label = s.archived ? "ARCHIVED" : s.active ? "ACTIVE" : "DISABLED";
                  return `
                  <tr>
                    <td><strong>${esc(s.name)}</strong></td>
                    <td><code>${esc(s.code)}</code></td>
                    <td>${esc(s.countryName || "India")}</td>
                    <td>${childCount} district(s)</td>
                    <td><span class="badge ${badge}">${label}</span></td>
                    <td style="white-space:nowrap;">
                      ${
                        canManage
                          ? `
                        <button class="btn btn-outline btn-sm btn-edit-geo" data-kind="states" data-id="${esc(s.id)}">Edit</button>
                        ${!s.archived ? `<button class="btn ${s.active ? "btn-warn" : "btn-success"} btn-sm btn-tog-geo" data-col="geo_states" data-id="${esc(s.id)}" data-active="${!s.active}">${s.active ? "Disable" : "Enable"}</button>
                        <button class="btn btn-outline btn-sm btn-arch-geo" data-col="geo_states" data-id="${esc(s.id)}" data-arch="true">Archive</button>`
                        : `<button class="btn btn-success btn-sm btn-arch-geo" data-col="geo_states" data-id="${esc(s.id)}" data-arch="false">Restore</button>`}
                        ${state.isAdmin ? `<button class="btn btn-danger btn-sm btn-del-geo" data-kind="states" data-id="${esc(s.id)}">Delete</button>` : ""}
                      `
                          : "Read-only"
                      }
                    </td>
                  </tr>`;
                })
                .join("") || `<tr><td colspan="6"><div class="empty-state">No states added yet.</div></td></tr>`}
            </tbody>
          </table>
        `
            : `
          <table>
            <thead><tr><th>District Name</th><th>Code</th><th>State</th><th>Linked Branches</th><th>Status</th><th>Actions</th></tr></thead>
            <tbody>
              ${districts
                .filter((d) => !q || (d.name || "").toLowerCase().includes(q) || (d.stateName || "").toLowerCase().includes(q))
                .map((d) => {
                  const brCount = branches.filter((b) => (b.district || "").toLowerCase() === (d.name || "").toLowerCase() || b.districtId === d.id).length;
                  const badge = d.archived ? "ARCHIVED" : d.active ? "ACTIVE" : "INACTIVE";
                  const label = d.archived ? "ARCHIVED" : d.active ? "ACTIVE" : "DISABLED";
                  return `
                  <tr>
                    <td><strong>${esc(d.name)}</strong></td>
                    <td><code>${esc(d.code || "—")}</code></td>
                    <td>${esc(d.stateName || "—")}</td>
                    <td>${brCount} branch(es)</td>
                    <td><span class="badge ${badge}">${label}</span></td>
                    <td style="white-space:nowrap;">
                      ${
                        canManage
                          ? `
                        <button class="btn btn-outline btn-sm btn-edit-geo" data-kind="districts" data-id="${esc(d.id)}">Edit</button>
                        ${!d.archived ? `<button class="btn ${d.active ? "btn-warn" : "btn-success"} btn-sm btn-tog-geo" data-col="geo_districts" data-id="${esc(d.id)}" data-active="${!d.active}">${d.active ? "Disable" : "Enable"}</button>
                        <button class="btn btn-outline btn-sm btn-arch-geo" data-col="geo_districts" data-id="${esc(d.id)}" data-arch="true">Archive</button>`
                        : `<button class="btn btn-success btn-sm btn-arch-geo" data-col="geo_districts" data-id="${esc(d.id)}" data-arch="false">Restore</button>`}
                        ${state.isAdmin ? `<button class="btn btn-danger btn-sm btn-del-geo" data-kind="districts" data-id="${esc(d.id)}">Delete</button>` : ""}
                      `
                          : "Read-only"
                      }
                    </td>
                  </tr>`;
                })
                .join("") || `<tr><td colspan="6"><div class="empty-state">No districts added yet.</div></td></tr>`}
            </tbody>
          </table>
        `
        }
      </div>
    </div>
  `;

  container.querySelectorAll("[data-gtab]").forEach((b) => {
    b.addEventListener("click", () => {
      state.geoTab = b.dataset.gtab;
      renderGeographyModule(container, state, db, toast, openModal, canManage);
    });
  });
  container.querySelector("#btnJumpBranchesGeo")?.addEventListener("click", () => state.setSection("branches"));
  container.querySelector("#geoSearchInput")?.addEventListener("input", (e) => {
    state.filters.geoSearch = e.target.value;
    renderGeographyModule(container, state, db, toast, openModal, canManage);
  });

  container.querySelector("#btnSeedGeo")?.addEventListener("click", async () => {
    try {
      await setDoc(doc(db, "geo_countries", "country_in"), {
        name: "India", code: "IN", active: true, archived: false, createdAt: serverTimestamp(), updatedAt: serverTimestamp()
      });
      await setDoc(doc(db, "geo_states", "state_mh"), {
        countryId: "country_in", countryName: "India", name: "Maharashtra", code: "MH", active: true, archived: false, createdAt: serverTimestamp(), updatedAt: serverTimestamp()
      });
      await setDoc(doc(db, "geo_states", "state_dl"), {
        countryId: "country_in", countryName: "India", name: "Delhi", code: "DL", active: true, archived: false, createdAt: serverTimestamp(), updatedAt: serverTimestamp()
      });
      await setDoc(doc(db, "geo_districts", "dist_mumbai_suburban"), {
        countryId: "country_in", stateId: "state_mh", stateName: "Maharashtra", name: "Mumbai Suburban", code: "MUM_SUB", active: true, archived: false, createdAt: serverTimestamp(), updatedAt: serverTimestamp()
      });
      await writeAuditLog(db, {
        actorUid: state.user.uid, actorName: state.actorName, targetType: "GEOGRAPHY", targetId: "seed", action: "GEO_SEEDED", reason: "Initialized default India geo hierarchy", category: "BRANCH"
      });
      toast("Seeded default India geographic hierarchy.");
    } catch (err) {
      toast(formatFirebaseError(err, "Failed to seed geographic hierarchy."));
    }
  });

  const openGeoEditor = (kind, existing = null) => {
    const isEdit = Boolean(existing);
    const parentField =
      kind === "states"
        ? `<div><label class="field-label">Country *</label><select id="gfParent">${countryOpts.map((c) => `<option value="${esc(c.id)}" ${existing?.countryId === c.id ? "selected" : ""}>${esc(c.name)} (${esc(c.code)})</option>`).join("") || `<option value="country_in">India (IN)</option>`}</select></div>`
        : kind === "districts"
        ? `<div><label class="field-label">State *</label><select id="gfParent">${stateOpts.map((s) => `<option value="${esc(s.id)}" ${existing?.stateId === s.id ? "selected" : ""}>${esc(s.name)} (${esc(s.code)})</option>`).join("") || `<option value="state_mh">Maharashtra (MH)</option>`}</select></div>`
        : "";
    openModal(
      `${isEdit ? "Edit" : "Add"} ${kind === "countries" ? "Country" : kind === "states" ? "State" : "District"}`,
      `
      <div class="grid-2" style="gap:12px;">
        ${parentField}
        <div><label class="field-label">Name *</label><input id="gfName" class="input" value="${esc(existing?.name || "")}" placeholder="Enter official name" /></div>
        <div><label class="field-label">Code *</label><input id="gfCode" class="input" value="${esc(existing?.code || "")}" placeholder="e.g., MH / IN / BLR_URB" /></div>
      </div>
      <div style="margin-top:12px;"><label class="field-label">Audit Reason *</label><input id="gfReason" class="input" value="${isEdit ? `Updated ${kind} entry` : `Added ${kind} entry`}" /></div>
      <div id="gfErr" class="error-banner hidden"></div>
      <div style="margin-top:16px;display:flex;justify-content:flex-end;gap:10px;">
        <button id="btnCancelGf" type="button" class="btn btn-outline">Cancel</button>
        <button id="btnSaveGf" type="button" class="btn btn-primary">${isEdit ? "Save Changes" : "Create"}</button>
      </div>
      `,
      (modalEl, close) => {
        modalEl.querySelector("#btnCancelGf")?.addEventListener("click", close);
        const btn = modalEl.querySelector("#btnSaveGf");
        const errBox = modalEl.querySelector("#gfErr");
        btn?.addEventListener("click", async () => {
          errBox.classList.add("hidden");
          const name = modalEl.querySelector("#gfName").value.trim();
          const code = modalEl.querySelector("#gfCode").value.trim().toUpperCase();
          const reason = modalEl.querySelector("#gfReason").value.trim();

          if (name.length < 2 || name.length > 100) {
            errBox.textContent = "Name must be between 2 and 100 characters.";
            errBox.classList.remove("hidden");
            return;
          }
          if (kind === "countries" && (code.length < 2 || code.length > 16)) {
            errBox.textContent = "Country ISO code must be 2–16 characters (e.g., IN, US).";
            errBox.classList.remove("hidden");
            return;
          }
          if (kind !== "countries" && (code.length < 1 || code.length > 20)) {
            errBox.textContent = "Geographic code must be 1–20 characters.";
            errBox.classList.remove("hidden");
            return;
          }
          if (reason.length < 2) {
            errBox.textContent = "Audit reason must be at least 2 characters.";
            errBox.classList.remove("hidden");
            return;
          }

          const col = kind === "countries" ? "geo_countries" : kind === "states" ? "geo_states" : "geo_districts";
          const payload = {
            name,
            code,
            active: isEdit ? existing.active !== false : true,
            archived: isEdit ? Boolean(existing.archived) : false,
            updatedAt: serverTimestamp()
          };

          if (kind === "countries") {
            const dup = countries.find(
              (c) =>
                c.id !== existing?.id &&
                ((c.code || "").trim().toUpperCase() === code || (c.name || "").trim().toLowerCase() === name.toLowerCase())
            );
            if (dup) {
              errBox.textContent = `Country "${dup.name} (${dup.code})" already exists.`;
              errBox.classList.remove("hidden");
              return;
            }
          } else if (kind === "states") {
            const cid = modalEl.querySelector("#gfParent")?.value;
            const cObj = countries.find((x) => x.id === cid);
            if (!cObj || cObj.archived === true || cObj.active === false) {
              errBox.textContent = "Select an active, non-archived parent Country first.";
              errBox.classList.remove("hidden");
              return;
            }
            const dup = states.find(
              (s) =>
                s.id !== existing?.id &&
                s.countryId === cid &&
                ((s.code || "").trim().toUpperCase() === code || (s.name || "").trim().toLowerCase() === name.toLowerCase())
            );
            if (dup) {
              errBox.textContent = `State "${dup.name} (${dup.code})" already exists under ${cObj.name}.`;
              errBox.classList.remove("hidden");
              return;
            }
            payload.countryId = cid;
            payload.countryName = cObj.name;
          } else if (kind === "districts") {
            const sid = modalEl.querySelector("#gfParent")?.value;
            const sObj = states.find((x) => x.id === sid);
            if (!sObj || sObj.archived === true || sObj.active === false) {
              errBox.textContent = "Select an active, non-archived parent State first.";
              errBox.classList.remove("hidden");
              return;
            }
            const dup = districts.find(
              (d) =>
                d.id !== existing?.id &&
                d.stateId === sid &&
                (d.name || "").trim().toLowerCase() === name.toLowerCase()
            );
            if (dup) {
              errBox.textContent = `District "${dup.name}" already exists under ${sObj.name}.`;
              errBox.classList.remove("hidden");
              return;
            }
            payload.stateId = sid;
            payload.stateName = sObj.name;
            payload.countryId = sObj.countryId || "country_in";
          }

          btn.disabled = true;
          btn.textContent = "Saving...";
          let savedId = existing?.id || "";
          try {
            if (isEdit) {
              await setDoc(doc(db, col, existing.id), payload, { merge: true });
            } else {
              const prefix =
                kind === "countries"
                  ? "country"
                  : kind === "states"
                    ? "state"
                    : `dist_${slugifyMasterId("", payload.stateId, 24)}`;
              const baseSlug = slugifyMasterId(prefix, kind === "districts" ? name : code, 72);
              const existingList = kind === "countries" ? countries : kind === "states" ? states : districts;
              savedId = existingList.some((x) => x.id === baseSlug) ? `${baseSlug}_${Date.now().toString(36)}` : baseSlug;
              await setDoc(doc(db, col, savedId), { ...payload, createdAt: serverTimestamp() });
            }
          } catch (err) {
            errBox.textContent = formatFirebaseError(err, "Failed to save geographic entry.");
            errBox.classList.remove("hidden");
            btn.disabled = false;
            btn.textContent = isEdit ? "Save Changes" : "Create";
            return;
          }

          close();
          try {
            await writeAuditLog(db, {
              actorUid: state.user.uid,
              actorName: state.actorName,
              targetType: col.toUpperCase(),
              targetId: savedId,
              action: isEdit ? "GEO_UPDATED" : "GEO_CREATED",
              newValue: { name: payload.name, code: payload.code, active: payload.active, archived: payload.archived },
              reason,
              category: "BRANCH"
            });
            toast(`${name} ${isEdit ? "updated" : "added"}.`);
          } catch (_) {
            toast(`${name} saved, but audit log recording had a warning.`);
          }
        });
      }
    );
  };

  container.querySelector("#btnNewGeoItem")?.addEventListener("click", () => openGeoEditor(tab, null));
  container.querySelectorAll(".btn-edit-geo").forEach((b) => {
    b.addEventListener("click", () => {
      const k = b.dataset.kind;
      const list = k === "countries" ? countries : k === "states" ? states : districts;
      const item = list.find((x) => x.id === b.dataset.id);
      if (item) openGeoEditor(k, item);
    });
  });

  container.querySelectorAll(".btn-tog-geo").forEach((b) => {
    b.addEventListener("click", () => {
      const col = b.dataset.col;
      const id = b.dataset.id;
      const next = b.dataset.active === "true";
      const list = col === "geo_countries" ? countries : col === "geo_states" ? states : districts;
      const item = list.find((x) => x.id === id);
      if (next && col === "geo_states") {
        const parentCountry = countries.find((c) => c.id === item?.countryId);
        if (parentCountry && (parentCountry.active === false || parentCountry.archived === true)) {
          toast(`Enable or restore parent Country (${parentCountry.name}) before enabling ${item?.name}.`);
          return;
        }
      }
      if (next && col === "geo_districts") {
        const parentState = states.find((s) => s.id === item?.stateId);
        if (parentState && (parentState.active === false || parentState.archived === true)) {
          toast(`Enable or restore parent State (${parentState.name}) before enabling ${item?.name}.`);
          return;
        }
      }
      openAuditConfirmModal({
        openModal,
        title: `${next ? "Enable" : "Disable"} Geographic Master`,
        summaryHtml: `Updates visibility across Web &amp; Android address selectors.`,
        defaultReason: `${next ? "Enabled" : "Disabled"} geo entry ${id}`,
        confirmLabel: next ? "Enable" : "Disable",
        confirmClass: next ? "btn-success" : "btn-warn",
        toast,
        onConfirm: async (reason) => {
          await updateDoc(doc(db, col, id), {
            active: next,
            archived: Boolean(item?.archived),
            updatedAt: serverTimestamp()
          });
          try {
            await writeAuditLog(db, {
              actorUid: state.user.uid,
              actorName: state.actorName,
              targetType: col.toUpperCase(),
              targetId: id,
              action: next ? "GEO_ENABLED" : "GEO_DISABLED",
              reason,
              category: "BRANCH"
            });
            toast(`Geographic master ${next ? "enabled" : "disabled"}.`);
          } catch (_) {
            toast(`Geographic master ${next ? "enabled" : "disabled"} (audit warning).`);
          }
        }
      });
    });
  });

  container.querySelectorAll(".btn-arch-geo").forEach((b) => {
    b.addEventListener("click", () => {
      const col = b.dataset.col;
      const arch = b.dataset.arch === "true";
      openAuditConfirmModal({
        openModal,
        title: `${arch ? "Archive" : "Restore"} Geographic Master`,
        summaryHtml: `Preserves historical attribution while ${arch ? "hiding" : "restoring"} entry.`,
        defaultReason: `${arch ? "Archived" : "Restored"} geo entry ${b.dataset.id}`,
        confirmLabel: arch ? "Archive" : "Restore",
        confirmClass: arch ? "btn-warn" : "btn-success",
        toast,
        onConfirm: async (reason) => {
          await updateDoc(doc(db, col, b.dataset.id), { archived: arch, active: arch ? false : true, updatedAt: serverTimestamp() });
          try {
            await writeAuditLog(db, { actorUid: state.user.uid, actorName: state.actorName, targetType: col.toUpperCase(), targetId: b.dataset.id, action: arch ? "GEO_ARCHIVED" : "GEO_RESTORED", reason, category: "BRANCH" });
            toast(`Geographic entry ${arch ? "archived" : "restored"}.`);
          } catch (_) {
            toast(`Geographic entry ${arch ? "archived" : "restored"} (audit warning).`);
          }
        }
      });
    });
  });

  container.querySelectorAll(".btn-del-geo").forEach((b) => {
    b.addEventListener("click", () => {
      const k = b.dataset.kind;
      const id = b.dataset.id;
      const col = k === "countries" ? "geo_countries" : k === "states" ? "geo_states" : "geo_districts";
      let deps = 0;
      if (k === "countries") deps = states.filter((s) => s.countryId === id).length;
      else if (k === "states") deps = districts.filter((d) => d.stateId === id).length;
      else deps = branches.filter((br) => br.districtId === id).length;

      if (deps > 0) {
        openModal(
          "Safe Delete Blocked — Child Dependencies Present",
          `<div class="warn-banner">Cannot permanently delete this record because <strong>${deps}</strong> child entity/entities link to it. Use <strong>Disable</strong> or <strong>Archive</strong> instead.</div>`
        );
        return;
      }
      openAuditConfirmModal({
        openModal,
        title: `Permanently Delete Geographic Entry`,
        summaryHtml: `Verified <strong>0</strong> child dependencies. Permanent removal cannot be undone.`,
        defaultReason: `Deleted unused geo entry ${id}`,
        confirmLabel: "Delete Permanently",
        confirmClass: "btn-danger",
        toast,
        onConfirm: async (reason) => {
          await deleteDoc(doc(db, col, id));
          await writeAuditLog(db, { actorUid: state.user.uid, actorName: state.actorName, targetType: col.toUpperCase(), targetId: id, action: "GEO_DELETED", reason, category: "BRANCH" });
          toast("Geographic entry deleted.");
        }
      });
    });
  });
}

/* ==================== 9. TASK MANAGEMENT CONSOLE ==================== */
export function renderTasksAdminModule(container, state, db, toast, openModal, canAssign, canManage) {
  const tasks = state.tasks || [];
  const users = (state.users || []).filter((u) => (u.status || "ACTIVE") === "ACTIVE" && !u.archived);
  const branches = (state.branches || []).filter((b) => !b.archived);
  const nowMs = Date.now();

  const q = (state.filters.taskSearch || "").toLowerCase();
  const stFilter = state.filters.taskStatus || "ALL";
  const prFilter = state.filters.taskPriority || "ALL";
  const empFilter = state.filters.taskEmp || "ALL";
  const brFilter = state.filters.taskBranch || "ALL";

  const normStatus = (t) => t.status || (t.completed ? "COMPLETED" : "OPEN");
  const isOverdue = (t) => {
    const st = normStatus(t);
    const dueMs = t.dueAt?.toMillis ? t.dueAt.toMillis() : t.dueAt?.seconds ? t.dueAt.seconds * 1000 : 0;
    return st !== "COMPLETED" && dueMs > 0 && dueMs < nowMs;
  };

  const filtered = tasks.filter((t) => {
    const st = normStatus(t);
    const pri = t.priority || "MEDIUM";
    const okSt = stFilter === "ALL" || (stFilter === "OVERDUE" ? isOverdue(t) : st === stFilter);
    const okPr = prFilter === "ALL" || pri === prFilter;
    const okEmp = empFilter === "ALL" || t.ownerId === empFilter;
    const okBr = brFilter === "ALL" || t.branchId === brFilter;
    const okQ =
      !q ||
      (t.title || "").toLowerCase().includes(q) ||
      (t.description || "").toLowerCase().includes(q) ||
      (t.ownerName || "").toLowerCase().includes(q) ||
      (t.customerName || "").toLowerCase().includes(q);
    return okSt && okPr && okEmp && okBr && okQ;
  });

  const openCnt = tasks.filter((t) => normStatus(t) === "OPEN").length;
  const inProgCnt = tasks.filter((t) => normStatus(t) === "IN_PROGRESS").length;
  const doneCnt = tasks.filter((t) => normStatus(t) === "COMPLETED").length;
  const overdueCnt = tasks.filter((t) => isOverdue(t)).length;

  container.innerHTML = `
    <div class="kpi-grid">
      <div class="kpi-card"><div class="kpi-label">Total Tasks</div><div class="kpi-val">${tasks.length}</div><div class="kpi-sub">Shared Web &amp; Android</div></div>
      <div class="kpi-card"><div class="kpi-label">Open Tasks</div><div class="kpi-val">${openCnt}</div><div class="kpi-sub">Awaiting pickup</div></div>
      <div class="kpi-card"><div class="kpi-label">In Progress</div><div class="kpi-val">${inProgCnt}</div><div class="kpi-sub">Active execution</div></div>
      <div class="kpi-card"><div class="kpi-label">Completed</div><div class="kpi-val">${doneCnt}</div><div class="kpi-sub">Closed tasks</div></div>
      <div class="kpi-card"><div class="kpi-label">Overdue</div><div class="kpi-val" style="color:var(--danger-fg);">${overdueCnt}</div><div class="kpi-sub">Past due date</div></div>
    </div>

    <div class="panel-card">
      <div class="panel-header">
        <div>
          <h3>Operational Task Administration (${filtered.length})</h3>
          <p class="help-text">Create, assign, reassign, prioritize, and audit staff tasks across Android and Staff Web in real time.</p>
        </div>
        ${canAssign || canManage ? `<button id="btnAdminNewTask" class="btn btn-orange">+ Create &amp; Assign Task</button>` : ""}
      </div>

      <div class="toolbar">
        <input id="tkSearch" class="input" placeholder="Search title, notes, assignee..." value="${esc(state.filters.taskSearch || "")}" />
        <select id="tkStatus">
          <option value="ALL">All Statuses</option>
          <option value="OPEN" ${stFilter === "OPEN" ? "selected" : ""}>OPEN</option>
          <option value="IN_PROGRESS" ${stFilter === "IN_PROGRESS" ? "selected" : ""}>IN_PROGRESS</option>
          <option value="COMPLETED" ${stFilter === "COMPLETED" ? "selected" : ""}>COMPLETED</option>
          <option value="OVERDUE" ${stFilter === "OVERDUE" ? "selected" : ""}>OVERDUE ONLY</option>
        </select>
        <select id="tkPriority">
          <option value="ALL">All Priorities</option>
          ${FLMS_CONFIG.taskPriorities.map((p) => `<option value="${p}" ${prFilter === p ? "selected" : ""}>${p}</option>`).join("")}
        </select>
        <select id="tkEmp">
          <option value="ALL">All Employees</option>
          ${users.map((u) => `<option value="${esc(u.userId)}" ${empFilter === u.userId ? "selected" : ""}>${esc(u.name)} (${esc(u.role)})</option>`).join("")}
        </select>
        <select id="tkBranch">
          <option value="ALL">All Branches</option>
          ${branches.map((b) => `<option value="${esc(b.id)}" ${brFilter === b.id ? "selected" : ""}>${esc(b.name)}</option>`).join("")}
        </select>
      </div>

      <div class="table-wrap">
        <table>
          <thead><tr><th>Task</th><th>Assignee &amp; Branch</th><th>Type</th><th>Priority</th><th>Due Date</th><th>Status</th><th>Actions</th></tr></thead>
          <tbody>
            ${filtered
              .map((t) => {
                const st = normStatus(t);
                const pri = t.priority || "MEDIUM";
                const ov = isOverdue(t);
                return `
                <tr style="${ov ? "background:#FFF5F5;" : ""}">
                  <td>
                    <strong>${esc(t.title)}</strong>
                    ${ov ? ` <span class="badge OVERDUE">OVERDUE</span>` : ""}
                    ${t.description ? `<br><small style="color:var(--text-muted);">${esc(t.description).slice(0, 90)}</small>` : ""}
                  </td>
                  <td>${esc(t.ownerName || t.ownerId)}<br><small style="color:var(--text-muted);">${esc(t.branchName || "—")}</small></td>
                  <td><span class="badge INFO">${esc(t.taskType || "GENERAL")}</span></td>
                  <td><span class="badge ${esc(pri)}">${esc(pri)}</span></td>
                  <td>${esc(t.dueLabel || fmtTs(t.dueAt))}</td>
                  <td><span class="badge ${esc(st)}">${esc(st)}</span></td>
                  <td style="white-space:nowrap;">
                    <button class="btn btn-primary btn-sm btn-open-task" data-id="${esc(t.id)}">Manage</button>
                    ${state.isAdmin ? `<button class="btn btn-danger btn-sm btn-del-task" data-id="${esc(t.id)}">Delete</button>` : ""}
                  </td>
                </tr>`;
              })
              .join("") || `<tr><td colspan="7"><div class="empty-state">No tasks match your filters.</div></td></tr>`}
          </tbody>
        </table>
      </div>
    </div>
  `;

  container.querySelector("#tkSearch")?.addEventListener("input", (e) => { state.filters.taskSearch = e.target.value; renderTasksAdminModule(container, state, db, toast, openModal, canAssign, canManage); });
  container.querySelector("#tkStatus")?.addEventListener("change", (e) => { state.filters.taskStatus = e.target.value; renderTasksAdminModule(container, state, db, toast, openModal, canAssign, canManage); });
  container.querySelector("#tkPriority")?.addEventListener("change", (e) => { state.filters.taskPriority = e.target.value; renderTasksAdminModule(container, state, db, toast, openModal, canAssign, canManage); });
  container.querySelector("#tkEmp")?.addEventListener("change", (e) => { state.filters.taskEmp = e.target.value; renderTasksAdminModule(container, state, db, toast, openModal, canAssign, canManage); });
  container.querySelector("#tkBranch")?.addEventListener("change", (e) => { state.filters.taskBranch = e.target.value; renderTasksAdminModule(container, state, db, toast, openModal, canAssign, canManage); });

  const openTaskModal = (existing = null) => {
    const isEdit = Boolean(existing);
    const defaultDate = existing?.dueAt?.toDate
      ? existing.dueAt.toDate().toISOString().slice(0, 10)
      : new Date(Date.now() + 86400000).toISOString().slice(0, 10);
    openModal(
      isEdit ? `Manage Task — ${existing.title}` : "Create & Assign Operational Task",
      `
      <div class="grid-2" style="gap:12px;">
        <div style="grid-column:1 / -1;"><label class="field-label">Task Title *</label><input id="tkTitle" class="input" value="${esc(existing?.title || "")}" placeholder="e.g., Collect signed loan agreement & post-dated cheques" /></div>
        <div style="grid-column:1 / -1;"><label class="field-label">Description</label><textarea id="tkDesc" rows="2" placeholder="Clear instructions for field officer...">${esc(existing?.description || "")}</textarea></div>
        <div><label class="field-label">Assign To Employee *</label>
          <select id="tkOwner" ${isEdit && !canAssign && !canManage ? "disabled" : ""}>
            ${users.map((u) => `<option value="${esc(u.userId)}" ${(existing?.ownerId || state.user.uid) === u.userId ? "selected" : ""}>${esc(u.name)} (${esc(u.role)} · ${esc(u.branchName)})</option>`).join("")}
          </select>
        </div>
        <div><label class="field-label">Task Type</label>
          <select id="tkType">${FLMS_CONFIG.taskTypes.map((tp) => `<option value="${tp}" ${(existing?.taskType || "FOLLOW_UP") === tp ? "selected" : ""}>${tp}</option>`).join("")}</select>
        </div>
        <div><label class="field-label">Priority</label>
          <select id="tkPrio">${FLMS_CONFIG.taskPriorities.map((p) => `<option value="${p}" ${(existing?.priority || "MEDIUM") === p ? "selected" : ""}>${p}</option>`).join("")}</select>
        </div>
        <div><label class="field-label">Progress Status</label>
          <select id="tkStat">${FLMS_CONFIG.taskStatuses.map((s) => `<option value="${s}" ${(existing?.status || (existing?.completed ? "COMPLETED" : "OPEN")) === s ? "selected" : ""}>${s}</option>`).join("")}</select>
        </div>
        <div><label class="field-label">Due Date *</label><input id="tkDueDate" class="input" type="date" value="${defaultDate}" /></div>
      </div>
      <div style="margin-top:12px;"><label class="field-label">Audit / Assignment Note</label><input id="tkNote" class="input" value="${isEdit ? "Updated task details" : "Assigned via Admin Task Center"}" /></div>
      <div id="tkErr" class="error-banner hidden"></div>
      <div style="margin-top:16px;display:flex;justify-content:flex-end;gap:10px;">
        <button id="btnCancelTk" type="button" class="btn btn-outline">Cancel</button>
        <button id="btnSaveTk" type="button" class="btn btn-primary">${isEdit ? "Save Task Update" : "Create & Assign Task"}</button>
      </div>
      ${isEdit ? `<hr style="border:none;border-top:1px solid var(--border);margin:16px 0;" /><h4 style="margin-bottom:8px;">Task Audit History</h4><div id="modalTaskHist" style="max-height:170px;overflow-y:auto;display:flex;flex-direction:column;gap:6px;"><small style="color:var(--text-muted);">Loading history...</small></div>` : ""}
      `,
      (modalEl, close) => {
        modalEl.querySelector("#btnCancelTk")?.addEventListener("click", close);
        let unsubHist = null;
        if (isEdit) {
          unsubHist = onSnapshot(collection(db, "tasks", existing.id, "history"), (snap) => {
            const items = snap.docs.map((d) => d.data()).sort((a, b) => (b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0));
            const box = modalEl.querySelector("#modalTaskHist");
            if (!box) return;
            box.innerHTML = items.map((h) => `<div style="padding:7px 10px;border:1px solid var(--border);border-radius:8px;font-size:12px;"><strong>${esc(h.action)}</strong> · ${esc(h.status || "")} — ${esc(h.remark || "")}<br><small style="color:var(--text-muted);">${esc(h.actorName)} · ${fmtTs(h.createdAt)}</small></div>`).join("") || `<small style="color:var(--text-muted);">No history recorded yet.</small>`;
          });
        }
        const btn = modalEl.querySelector("#btnSaveTk");
        const errBox = modalEl.querySelector("#tkErr");
        btn?.addEventListener("click", async () => {
          const title = modalEl.querySelector("#tkTitle").value.trim();
          const description = modalEl.querySelector("#tkDesc").value.trim();
          const ownerId = modalEl.querySelector("#tkOwner").value;
          const ownerObj = users.find((u) => u.userId === ownerId);
          const taskType = modalEl.querySelector("#tkType").value;
          const priority = modalEl.querySelector("#tkPrio").value;
          const status = modalEl.querySelector("#tkStat").value;
          const dueDateStr = modalEl.querySelector("#tkDueDate").value;
          const note = modalEl.querySelector("#tkNote").value.trim() || "Task updated";
          if (title.length < 2 || !ownerObj || !dueDateStr) {
            errBox.textContent = "Task title, assigned employee, and due date are required.";
            errBox.classList.remove("hidden");
            return;
          }
          const dueDate = new Date(`${dueDateStr}T17:30:00`);
          const dueLabel = dueDate.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
          const payload = {
            ownerId: ownerObj.userId,
            ownerName: ownerObj.name,
            branchId: ownerObj.branchId || state.profile?.branchId || "",
            branchName: ownerObj.branchName || state.profile?.branchName || "",
            title,
            description: description.slice(0, 600),
            taskType,
            priority,
            status,
            completed: status === "COMPLETED",
            dueAt: Timestamp.fromDate(dueDate),
            dueLabel,
            updatedAt: serverTimestamp()
          };
          btn.disabled = true;
          btn.textContent = "Saving...";
          try {
            if (isEdit) {
              const reassigned = existing.ownerId !== ownerObj.userId;
              await updateDoc(doc(db, "tasks", existing.id), payload);
              await setDoc(doc(collection(db, "tasks", existing.id, "history")), {
                actorId: state.user.uid,
                actorName: state.actorName,
                action: reassigned ? "REASSIGNED" : "UPDATED",
                status,
                remark: `${reassigned ? `Reassigned to ${ownerObj.name}: ` : ""}${note}`.slice(0, 400),
                createdAt: serverTimestamp()
              });
              await writeAuditLog(db, {
                actorUid: state.user.uid,
                actorName: state.actorName,
                targetType: "TASK",
                targetId: existing.id,
                action: reassigned ? "TASK_REASSIGNED" : "TASK_UPDATED",
                reason: `${reassigned ? `Reassigned to ${ownerObj.name}` : `Updated task (${status}/${priority})`} — ${note}`,
                category: "TASK"
              });
              toast("Task updated.");
            } else {
              const ref = doc(collection(db, "tasks"));
              await setDoc(ref, {
                ...payload,
                assignedByUid: state.user.uid,
                assignedByName: state.actorName,
                createdAt: serverTimestamp()
              });
              await setDoc(doc(collection(db, "tasks", ref.id, "history")), {
                actorId: state.user.uid,
                actorName: state.actorName,
                action: "CREATED",
                status,
                remark: `Assigned to ${ownerObj.name} (${priority}) — ${note}`.slice(0, 400),
                createdAt: serverTimestamp()
              });
              await writeAuditLog(db, {
                actorUid: state.user.uid,
                actorName: state.actorName,
                targetType: "TASK",
                targetId: ref.id,
                action: "TASK_CREATED",
                reason: `Created task "${title}" for ${ownerObj.name} (${priority})`,
                category: "TASK"
              });
              toast(`Task assigned to ${ownerObj.name}.`);
            }
            close();
          } catch (err) {
            errBox.textContent = formatFirebaseError(err, "Failed to save task.");
            errBox.classList.remove("hidden");
            btn.disabled = false;
            btn.textContent = isEdit ? "Save Task Update" : "Create & Assign Task";
          }
        });
        return () => unsubHist && unsubHist();
      }
    );
  };

  container.querySelector("#btnAdminNewTask")?.addEventListener("click", () => openTaskModal(null));
  container.querySelectorAll(".btn-open-task").forEach((b) => {
    b.addEventListener("click", () => {
      const t = tasks.find((x) => x.id === b.dataset.id);
      if (t) openTaskModal(t);
    });
  });
  container.querySelectorAll(".btn-del-task").forEach((b) => {
    b.addEventListener("click", () => {
      const t = tasks.find((x) => x.id === b.dataset.id);
      if (!t) return;
      openAuditConfirmModal({
        openModal,
        title: `Delete Task — ${t.title}`,
        summaryHtml: `Permanently delete task assigned to <strong>${esc(t.ownerName || t.ownerId)}</strong>.`,
        defaultReason: `Deleted task ${t.id}`,
        confirmLabel: "Delete Task",
        confirmClass: "btn-danger",
        toast,
        onConfirm: async (reason) => {
          await deleteDoc(doc(db, "tasks", t.id));
          await writeAuditLog(db, { actorUid: state.user.uid, actorName: state.actorName, targetType: "TASK", targetId: t.id, action: "TASK_DELETED", reason, category: "SETTINGS" });
          toast("Task deleted.");
        }
      });
    });
  });
}

/* ==================== A-TO-Z PAGE / SECTION / FIELD CONFIGURATOR ==================== */
export function renderFieldConfigPanelHtml(state, canEditPerms) {
  const scopeType = state.fieldCfgScopeType || "ROLE";
  const roles = FLMS_CONFIG.portalEligibleRoles.concat(["RM", "LO"]);
  const branches = (state.branches || []).filter((b) => !b.archived);
  const users = (state.users || []).filter((u) => !u.archived);
  const targetId =
    scopeType === "ROLE"
      ? state.fieldCfgTargetId || "RM"
      : scopeType === "BRANCH"
      ? state.fieldCfgTargetId || branches[0]?.id || ""
      : state.fieldCfgTargetId || users[0]?.userId || "";
  const docId = `${scopeType}_${targetId}`;
  const existingDoc = state.uiFieldConfigs?.[docId] || { fields: {} };

  const targetSelectHtml =
    scopeType === "ROLE"
      ? `<select id="fcTargetId">${["RM", "LO", "CPA", "BM", "COO", "CEO"].map((r) => `<option value="${r}" ${targetId === r ? "selected" : ""}>Role: ${r}</option>`).join("")}</select>`
      : scopeType === "BRANCH"
      ? `<select id="fcTargetId">${branches.map((b) => `<option value="${esc(b.id)}" ${targetId === b.id ? "selected" : ""}>Branch: ${esc(b.name)}</option>`).join("")}</select>`
      : `<select id="fcTargetId">${users.map((u) => `<option value="${esc(u.userId)}" ${targetId === u.userId ? "selected" : ""}>Employee: ${esc(u.name)} (${esc(u.role)})</option>`).join("")}</select>`;

  return `
    <div class="info-banner" style="margin-top:0;margin-bottom:14px;">
      <strong>A-to-Z UI Field &amp; Section Governance (<code>/ui_field_configs</code>):</strong>
      Control Visible/Hidden, Required/Optional, and Editable/Read-Only states across Role, Branch, and Individual Employee scopes (Employee &gt; Branch &gt; Role &gt; Catalog Default).
    </div>
    <div class="toolbar">
      <select id="fcScopeType">
        <option value="ROLE" ${scopeType === "ROLE" ? "selected" : ""}>Scope: Role</option>
        <option value="BRANCH" ${scopeType === "BRANCH" ? "selected" : ""}>Scope: Branch</option>
        <option value="EMP" ${scopeType === "EMP" ? "selected" : ""}>Scope: Individual Employee</option>
      </select>
      ${targetSelectHtml}
    </div>
    <div class="table-wrap">
      <table>
        <thead><tr><th>Page</th><th>Field / Section</th><th>Effective Now</th><th>Visible</th><th>Required</th><th>Editable</th><th>Save</th></tr></thead>
        <tbody>
          ${UI_FIELD_CATALOG.map((f) => {
            const rule = existingDoc.fields?.[f.key] || {
              visible: f.defaultVisible !== false,
              required: Boolean(f.defaultRequired),
              editable: f.defaultEditable !== false
            };
            const eff = evaluateFieldConfig({
              roleCode: scopeType === "ROLE" ? targetId : "RM",
              branchId: scopeType === "BRANCH" ? targetId : "",
              uid: scopeType === "EMP" ? targetId : "",
              fieldConfigsMap: state.uiFieldConfigs || {},
              fieldKey: f.key
            });
            return `
            <tr data-fkey="${esc(f.key)}">
              <td><span class="badge INFO">${esc(f.page)}</span></td>
              <td><strong>${esc(f.label)}</strong><br><code>${esc(f.key)}</code></td>
              <td><small>${eff.visible ? "Visible" : "Hidden"} · ${eff.required ? "Required" : "Optional"} · ${eff.editable ? "Editable" : "Read-Only"}</small></td>
              <td><input type="checkbox" class="fc-vis" ${rule.visible !== false ? "checked" : ""} ${!canEditPerms ? "disabled" : ""} /></td>
              <td><input type="checkbox" class="fc-req" ${rule.required ? "checked" : ""} ${!canEditPerms ? "disabled" : ""} /></td>
              <td><input type="checkbox" class="fc-edit" ${rule.editable !== false ? "checked" : ""} ${!canEditPerms ? "disabled" : ""} /></td>
              <td>${canEditPerms ? `<button class="btn btn-primary btn-sm btn-save-fieldcfg" data-fkey="${esc(f.key)}" data-docid="${esc(docId)}" data-stype="${esc(scopeType)}" data-tid="${esc(targetId)}">Save</button>` : "—"}</td>
            </tr>`;
          }).join("")}
        </tbody>
      </table>
    </div>
  `;
}

export function bindFieldConfigHandlers(container, state, db, toast, openModal, rerenderFn) {
  container.querySelector("#fcScopeType")?.addEventListener("change", (e) => {
    state.fieldCfgScopeType = e.target.value;
    state.fieldCfgTargetId = "";
    rerenderFn();
  });
  container.querySelector("#fcTargetId")?.addEventListener("change", (e) => {
    state.fieldCfgTargetId = e.target.value;
    rerenderFn();
  });
  container.querySelectorAll(".btn-save-fieldcfg").forEach((btn) => {
    btn.addEventListener("click", () => {
      const fkey = btn.dataset.fkey;
      const docId = btn.dataset.docid;
      const targetType = btn.dataset.stype;
      const targetId = btn.dataset.tid;
      const row = btn.closest("tr");
      const visible = row.querySelector(".fc-vis").checked;
      const required = row.querySelector(".fc-req").checked;
      const editable = row.querySelector(".fc-edit").checked;
      const existingFields = state.uiFieldConfigs?.[docId]?.fields || {};
      openAuditConfirmModal({
        openModal,
        title: `Save UI Field Config — ${fkey}`,
        summaryHtml: `Updates <code>${esc(docId)}</code> &rarr; <strong>${esc(fkey)}</strong> (${visible ? "Visible" : "Hidden"}, ${required ? "Required" : "Optional"}, ${editable ? "Editable" : "Read-Only"}).`,
        defaultReason: `Configured UI field ${fkey} for ${docId}`,
        confirmLabel: "Apply Field Rule",
        toast,
        onConfirm: async (reason) => {
          await setDoc(doc(db, "ui_field_configs", docId), {
            targetType,
            targetId,
            fields: { ...existingFields, [fkey]: { visible, required, editable } },
            updatedAt: serverTimestamp(),
            updatedBy: state.actorName
          });
          await writeAuditLog(db, {
            actorUid: state.user.uid, actorName: state.actorName, targetType: "UI_FIELD_CONFIG", targetId: `${docId}:${fkey}`, action: "FIELD_CONFIG_UPDATED", newValue: { visible, required, editable }, reason, category: "PERMISSION"
          });
          toast(`Saved UI rule for ${fkey}.`);
        }
      });
    });
  });
}

/* ==================== NON-DESTRUCTIVE LEAD MIGRATION PREVIEW ==================== */
export function openLeadMigrationPreviewModal(leads, openModal) {
  const preview = buildLeadMigrationPreview(leads);
  openModal(
    "Lead Status Migration Preview & Dry-Run Analyzer (Read-Only)",
    `
    <div class="info-banner" style="margin-top:0;">
      <strong>Zero Production Mutation Guarantee:</strong> This dry-run analyzer inspects live leads in memory without modifying or deleting any Firestore document. Disbursed amounts (<code>disbursedAmount</code>) remain intact independently of lead status.
    </div>
    <div class="kpi-grid" style="margin-top:14px;">
      <div class="kpi-card"><div class="kpi-label">Total Inspected</div><div class="kpi-val">${preview.totalLeads}</div></div>
      <div class="kpi-card"><div class="kpi-label">Already 4-Status</div><div class="kpi-val">${preview.alreadyStandardized}</div></div>
      <div class="kpi-card"><div class="kpi-label">Legacy Records</div><div class="kpi-val" style="color:var(--brand-orange);">${preview.pendingMappingCount}</div></div>
    </div>
    <div class="grid-2" style="gap:10px;margin-bottom:14px;font-size:13px;">
      ${FLMS_CONFIG.pipelineStages.map((st) => `<div style="padding:10px;border:1px solid var(--border);border-radius:10px;"><strong>${esc(formatLeadStatusLabel(st))} (<code>${st}</code>)</strong>: ${preview.countsByNormalized[st] || 0} leads</div>`).join("")}
    </div>
    <div class="table-wrap" style="max-height:260px;overflow-y:auto;">
      <table>
        <thead><tr><th>Lead #</th><th>Customer</th><th>Legacy Status</th><th>Mapped Normalized Status</th><th>Disbursed Field Safe</th></tr></thead>
        <tbody>
          ${
            preview.legacyItems
              .map(
                (i) => `
            <tr>
              <td><strong>${esc(i.leadNumber)}</strong></td>
              <td>${esc(i.customerName)}</td>
              <td><span class="badge INFO">${esc(i.rawStatus)}</span></td>
              <td><span class="badge ${esc(i.mappedStatus)}">${esc(formatLeadStatusLabel(i.mappedStatus))}</span></td>
              <td>${i.preservesDisbursedAmount ? "Financial fields preserved" : "N/A"}</td>
            </tr>`
              )
              .join("") || `<tr><td colspan="5"><div class="empty-state">All leads already use the standardized 4 statuses (OPEN, PENDING, APPROVED, REJECTED).</div></td></tr>`
          }
        </tbody>
      </table>
    </div>
    `
  );
}
