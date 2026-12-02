# FLMS Security Architecture & Rules Guide

## 1. Zero-Trust Threat Model
1. **No Unauthenticated Read/Write Access:** Every collection in `/firestore.rules` and every file path in `/storage.rules` enforces `request.auth != null`.
2. **Active User Enforcement (`isActiveUser()`):** Employees marked `INACTIVE` or `ARCHIVED`, or with `archived == true`, fail `isActiveUser()` checks at the database layer even if their Firebase Auth token has not yet expired.
3. **Zero Password Leakage:** No passwords, hashes, salts, PINs, or unauthenticated Login ID -> email lookup tables are ever stored in Firestore.
4. **Branch Isolation:** Branch Managers (`BM`) and CPAs (`CPA`) can read/update leads, tasks, attendance, site visits, and KYC documents strictly within their assigned `branchId`; only `COO`, `CEO`, and `ADMIN` hold cross-branch global scope.
5. **Privilege Escalation Prevention:** Field staff (`RM` / `LO`) cannot modify `role`, `status`, `archived`, `branchId`, `userId`, or `employeeId` on `/users/{uid}`. Only `ADMIN` can mutate role permissions, branch permissions, user overrides, and global feature kill-switches.
6. **Immutable Audit & History Logs:** `/admin_audit_logs` and `/leads/{id}/history` enforce append-only creation and block client-side `update` / `delete` tampering.
7. **Storage Ownership & Size/Type Limits (`/storage.rules`):** Lead KYC/photo files under `leads/{leadId}/{ownerId}/{fileName}` allow uploads only by the active lead owner or authorized branch/global manager/admin, restricted to `<= 15 MB` and `image/*` or `application/pdf`.
8. **XSS-Safe Web Rendering:** All user-supplied values interpolated into HTML templates in `/shared/` and `/admin/assets/` pass through `esc(...)` HTML entity escaping.

## 2. Automated Firestore Security Test Verification
Run against the local Firebase Emulator (`16/16` assertions):
```bash
firebase emulators:exec --only firestore --project demo-flms-audit \
  "NODE_PATH=/usr/local/lib/node_modules node --test firestore.test.cjs"
```
Tests verify unauthenticated rejection, RM self-profile protection, role escalation denial, cross-branch manager isolation, `ADMIN` full config authority, `ARCHIVED` user denial, `/login_ids` privacy, `/branch_permissions`, and `/master_options`.
