# FLMS Multi-Layer RBAC & Dynamic Permission System

## 1. Corporate Role Hierarchy
| Role | Title | Scope | Portal Eligible |
| :--- | :--- | :--- | :--- |
| `RM` | Relationship Manager | Own leads & assigned branch | No |
| `LO` | Loan Officer | Own leads & assigned branch | No |
| `CPA` | Credit Processing Assistant | Assigned branch | Yes (restricted export/reassign) |
| `BM` | Branch Manager | Assigned branch | Yes |
| `COO` | Chief Operating Officer | All branches (Global) | Yes |
| `CEO` | Chief Executive Officer | All branches (Global) | Yes |
| `ADMIN` | System Administrator | All branches & security config | Yes (Full override) |

## 2. Effective Permission Resolution Precedence
Implemented identically in:
- **Admin & Staff Web:** `/admin/assets/permissions.js` -> `resolveEffectivePermissions(...)`
- **Android:** `/app/src/main/java/com/example/data/model/FlmsModels.kt` -> `PermissionResolver.resolve(...)`

Resolution order for every permission key (`leads.create`, `leads.edit`, `leads.reassign`, `kyc.upload`, `kyc.review`, `kyc.pan_unmask`, `attendance.checkin`, `calculators.use`, `reports.export`):

1. **System Administrator (`ADMIN`) Bypass:** Always evaluates to `true`.
2. **Global Feature Kill-Switch (`/permission_catalog/{permKey}`):** If `featureEnabled === false`, resolves to `false` for all non-Admin roles regardless of lower overrides.
3. **Individual User Override (`/user_permissions/{uid}`):** Explicit `ALLOW` / `DENY` overrides branch and role settings for that employee.
4. **Branch-Level Override (`/branch_permissions/{branchId}`):** Explicit `ALLOW` / `DENY` applies across all staff in that branch unless overridden per user.
5. **Role-Level Default (`/role_permissions/{roleId}`):** Default policy configured for the employee's corporate role.
6. **Hardcoded Safe Fallback:** Baseline permission rule when no explicit record exists.

## 3. Client & Server Alignment
- **UI Enforcement:** Web and Android conditionally disable or hide restricted entry points (e.g., PAN unmasking, KYC review, CSV export, Calculator, Attendance, Admin Portal).
- **Server-Side Enforcement:** `/firestore.rules` enforces ownership, active account status (`status == 'ACTIVE'` and `archived != true`), branch boundaries (`resource.data.branchId == myBranchId()`), and Admin-only config writes so UI checks can never be bypassed.
