# FLMS Admin Control Panel Developer & Operator Guide

## 1. Purpose & Isolation
The **FLMS Admin Control Panel** (`/admin/`) is an independent web application dedicated to corporate governance, employee lifecycle management, branch/product configuration, permission orchestration, and compliance auditing. It uses its own HTML shell, navigation rail, and access gate (`BM`, `CPA`, `COO`, `CEO`, `ADMIN`).

## 2. Entrypoint & Modules
- `/admin/index.html`: Shell layout, header actions, 5-min session badge, and modal root.
- `/admin/assets/admin-app.js`: Bootstraps Firebase Auth + custom Firestore DB, listens to `/users/{uid}`, `/permission_catalog`, `/role_permissions`, `/branch_permissions`, `/user_permissions`, enforces portal eligibility & 5-minute idle timeout, and mounts active navigation tabs.
- `/admin/assets/admin-modules.js`:
  - **Dashboard:** Portfolio metrics, stage funnel breakdown, active/pending counts.
  - **Employees:** Search/filter roster, edit role/branch/target/designation, toggle `ACTIVE`/`INACTIVE`, soft-archive (`ARCHIVED` + `archived: true`), inspect effective permissions, or delete records cleanly (Admin).
  - **Invites:** Pre-authorize corporate emails (`inv_<email>`) with role, designation, and branch; revoke or inspect invites.
  - **Leads & KYC:** Branch/Global lead table, inline status transitions, lead reassignment, KYC document review with **Rejection Reason modal** (populated dynamically from `REJECTION_REASON` master options), PAN unmasking gated by `kyc.pan_unmask`, and audit-logged CSV export.
  - **Audit Logs:** Chronological `/admin_audit_logs` inspection feed.
- `/admin/assets/admin-config-modules.js`:
  - **Branches & Areas:** Create, edit, toggle active, or archive branches and territory areas with PIN codes.
  - **Loan Catalog:** Create, edit, toggle active, or archive loan types/categories/products/purposes.
  - **DSA Partners:** Manage DSA codes, linked branches, commission percentages, and archive states.
  - **Master Options (`master_options`):** Dynamically configure 8 enterprise dropdown categories (`LOAN_CATEGORY`, `LOAN_PURPOSE`, `DESIGNATION`, `AREA_ZONE`, `DOCUMENT_TYPE`, `REJECTION_REASON`, `LEAD_STATUS_CONFIG`, `NOTIFICATION_OPTION`).
  - **Permissions Matrix:** Global kill-switches (`/permission_catalog`), Role matrix (`/role_permissions`), Branch overrides (`/branch_permissions`), and User overrides (`/user_permissions`).

## 3. Audit Trail Policy
All administrative mutations (employee changes, invites, role/branch/user permission edits, catalog toggles, archiving, KYC decisions, CSV exports) write immutable entries to `/admin_audit_logs` via `writeAudit(...)`.
