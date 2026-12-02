# Firebase Firestore Database Schema & Storage Layout

- **Firebase Project:** `gen-lang-client-0724026716`
- **Firestore Database ID:** `ai-studio-android-flms-46aafe4a-4512-4aa5-a783-eaff5742c270`

## 1. Top-Level Collections

### `/users/{uid}`
Employee profiles synchronized across Android, Staff Web, and Admin Panel.
- `userId` (`string`): Firebase Auth UID
- `employeeId` (`string`): Corporate staff code (e.g., `EMP-0142`)
- `loginId` (`string`): Permanent lowercase FLMS Login ID (`[a-z0-9._-]{4,32}`)
- `authLinkedPassword` (`boolean`): Whether `EmailAuthProvider` is linked on the same UID
- `name`, `email`, `mobile`, `designation`, `reportsTo` (`string`)
- `role` (`string`): One of `RM`, `LO`, `BM`, `CPA`, `COO`, `CEO`, `ADMIN`
- `status` (`string`): `ACTIVE`, `INACTIVE`, or `ARCHIVED`
- `archived` (`boolean`): Soft-archive flag excluded from active dropdowns/lists
- `branchId`, `branchName` (`string`)
- `monthlyTarget` (`number`)
- `lastLoginAt`, `passwordUpdatedAt`, `createdAt`, `updatedAt` (`timestamp`)
> **Security Invariant:** Zero plaintext passwords, password hashes, or PINs are ever stored in `/users/{uid}` or any Firestore document.

### `/login_ids/{loginId}`
Unique FLMS Login ID ownership registry linking permanent human-readable Login IDs to Firebase UIDs.
- `loginId` (`string`)
- `uid` (`string`)
- `createdAt`, `updatedAt` (`timestamp`)
- **Rules:** Authenticated read for own `uid` or Admin/Manager; never readable by unauthenticated requests so Login IDs cannot be enumerated publicly.

### `/invites/{inviteId}` (`inv_<normalized_email>`)
Admin-issued employee pre-authorization invites.
- `email`, `name`, `role`, `designation`, `branchId`, `branchName`, `status` (`PENDING` | `ACCEPTED` | `REVOKED`), `archived` (`boolean`).

### `/leads/{leadId}`
Master loan origination records.
- Core identity: `leadNumber`, `ownerId`, `ownerName`, `branchId`, `branchName`, `area`, `dsaId`
- Customer & KYC metadata: `customerName`, `mobile`, `panNumber`, `entityType`, `incorporationDate`, `premisesType`, `businessLocation`, `addressLine`, `pinCode`, `city`, `state`, `district`, `latitude`, `longitude`, `gpsAccuracyMeters`, `gpsCapturedAt`
- Product & financials: `productType`, `productCategory`, `product`, `productCode`, `purpose`, `subPurpose`, `loanAmount`, `sanctionedAmount`, `disbursedAmount`, `disbursedAt`, `dsaCommissionPercent`, `dsaCommissionAmount`, `dsaPayoutStatus`
- Calculator attachment: `attachedEmiAmount`, `attachedInterestRate`, `attachedTenureMonths`, `attachedFoirPercent`
- Lifecycle: `status` (`NEW`, `CONTACTED`, `INTERESTED`, `DOCUMENTS`, `UNDERWRITING`, `APPROVED`, `DISBURSED`, `REJECTED`), `nextFollowUpAt`, `nextFollowUpLabel`, `nextFollowUpType`, `lastRemark`, `kycConsentGiven`, `kycConsentAt`, `createdAt`, `updatedAt`

#### Subcollections under `/leads/{leadId}`
- `/history/{historyId}`: Immutable timeline entries (`STATUS_CHANGE`, `COMMUNICATION`, `DISBURSEMENT`, `CALCULATOR`, `ASSIGNMENT`, `KYC_REVIEW`).
- `/documents/{docId}`: Document metadata (`LIVE_PROFILE_PHOTO`, `LIVE_BUSINESS_PHOTO`, `PAN_CARD`, `AADHAAR_FRONT`, `AADHAAR_BACK`, `ADDRESS_PROOF`), `storagePath`, `verificationStatus` (`PENDING`, `VERIFIED`, `REJECTED`), `rejectionReason`, `reviewedBy`.

### `/tasks/{taskId}`
Field officer follow-up tasks tied to `ownerId`, `leadId`, `taskType` (`CALL`, `VISIT`, `KYC`, `WHATSAPP`), `dueAt`, `completed`.

### `/attendance/{attendanceId}`
Daily shift GPS check-in & check-out logs (`userId`, `dateKey`, `checkInAt`, `checkInLat`, `checkInLng`, `checkInLabel`, `checkOutAt`, `checkOutLat`, `checkOutLng`, `checkOutLabel`, `status`).

### `/site_visits/{visitId}`
Geo-tagged customer site visit logs linked to `leadId` and `userId`.

### `/alerts/{alertId}`
System, follow-up reminder, and KYC decision notifications scoped to `recipientId`.

### Configuration & Governance Collections
- `/branches/{branchId}`: `name`, `code`, `city`, `state`, `active`, `archived`
- `/areas/{areaId}`: `branchId`, `name`, `pinCode`, `active`, `archived`
- `/loan_catalog/{itemId}`: `productType`, `productCategory`, `product`, `productCode`, `purpose`, `subPurpose`, `active`, `archived`
- `/dsa_partners/{dsaId}`: `dsaCode`, `name`, `mobile`, `branchId`, `branchName`, `commissionRatePercent`, `active`, `archived`
- `/master_options/{optionId}`: Dynamic configurable dropdowns (`category`, `label`, `code`, `sortOrder`, `active`, `archived`, `metadata`) across `LOAN_CATEGORY`, `LOAN_PURPOSE`, `DESIGNATION`, `AREA_ZONE`, `DOCUMENT_TYPE`, `REJECTION_REASON`, `LEAD_STATUS_CONFIG`, `NOTIFICATION_OPTION`.
- `/permission_catalog/{permKey}`: Global feature kill-switches (`featureEnabled`, `description`, `defaultEffect`).
- `/role_permissions/{roleId}`: Role-level defaults (`permissions: { [permKey]: { effect, actions } }`).
- `/branch_permissions/{branchId}`: Branch-level overrides (`permissions: { [permKey]: { effect, actions } }`).
- `/user_permissions/{uid}`: Individual employee overrides (`overrides: { [permKey]: { effect, actions } }`).
- `/admin_audit_logs/{logId}`: Immutable enterprise audit stream (`actorId`, `actorName`, `action`, `targetType`, `targetId`, `summary`, `createdAt`).

## 2. Firebase Storage Path Schema
```text
leads/{leadId}/{ownerId}/{fileName}
```
Enforced by `/storage.rules` so only the lead owner or branch/global manager/admin may read or upload evidence files, bounded to 15 MB and validated MIME types (`image/*`, `application/pdf`).
