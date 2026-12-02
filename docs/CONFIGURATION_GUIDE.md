# FLMS Dynamic Configuration & Admin Governance Guide

## 1. Zero-Hardcode Enterprise Controls
All operational lists, lending parameters, and role rules are governed dynamically in Firestore so Admins can update business policies without shipping new Android APKs or redeploying Web code:

- **Branches (`/branches`) & Areas (`/areas`):** Add cities, codes, PIN zones, toggle `active`, or soft-archive discontinued locations (`archived: true`).
- **Loan Catalog (`/loan_catalog`):** Configure Secured/Unsecured `productType`, `productCategory`, `product`, `productCode`, `purpose`, and `subPurpose`.
- **DSA Partners (`/dsa_partners`):** Configure partner codes, mobile contacts, branch assignments, and default commission rates (`commissionRatePercent`).
- **Master Options (`/master_options`):** Manage dynamic options across 8 categories:
  1. `LOAN_CATEGORY`
  2. `LOAN_PURPOSE`
  3. `DESIGNATION`
  4. `AREA_ZONE`
  5. `DOCUMENT_TYPE`
  6. `REJECTION_REASON` (dynamically populates KYC & Lead rejection modals in Web & Admin)
  7. `LEAD_STATUS_CONFIG`
  8. `NOTIFICATION_OPTION`

## 2. Permission Matrix Layers
Configured from **Admin Panel > Permissions**:
- **Global Feature Kill-Switches (`/permission_catalog`):** Instantly turn off capabilities (`leads.create`, `kyc.review`, `attendance.checkin`, `calculators.use`, `reports.export`, etc.) across all non-Admin users.
- **Role Matrix (`/role_permissions/{roleId}`):** Default `ALLOW`/`DENY` matrix per corporate role.
- **Branch Overrides (`/branch_permissions/{branchId}`):** Branch-specific exception policies overriding role defaults.
- **User Overrides (`/user_permissions/{uid}`):** Individual employee exceptions overriding both branch and role defaults.

## 3. Synchronization Guarantee
Because Android (`SnapshotListener`) and Staff Web (`onSnapshot`) subscribe directly to these collections in database `ai-studio-android-flms-46aafe4a-4512-4aa5-a783-eaff5742c270`, configuration edits take effect immediately for active sessions.
