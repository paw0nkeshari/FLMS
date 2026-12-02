# FLMS Restricted Rejected-Lead Media Retention & Cleanup CLI

Scheduled, operator-authenticated Node.js utility (`Node >= 22`) implementing the 30-day automatic media retention policy for rejected FLMS leads without Cloud Functions or Firebase Blaze upgrades.

## Security Boundaries

1. **Human Operator Authentication Required:** Verifies human Google ADC identity (`gcloud auth application-default login --client-id-file=...`) against `/admins` (`OWNER`/`ADMIN` active profile) in named Firestore database `ai-studio-android-flms-46aafe4a-4512-4aa5-a783-eaff5742c270`. Service accounts are rejected.
2. **Zero Storage Secrets in Mobile/Web/Git:** External S3-compatible bucket credentials (Cloudflare R2, AWS S3, or Backblaze B2) live exclusively on the Admin Workstation outside the repository (`C:\FLMS-Secrets\flms-media-cleanup-storage.json`), restricted to `DeleteObject` + `HeadObject` on the `leads/` prefix only.
3. **Default Safety Modes:**
   - `--dry-run` is the default mode (0 storage deletions, 0 metadata updates marking deleted).
   - `system_settings/media_retention.enabled` defaults to `false` until explicitly enabled in Admin Control Panel by Owner/Admin.
   - KYC documents (`PAN_CARD`, `AADHAAR_FRONT`, `AADHAAR_BACK`, `ADDRESS_PROOF`) are excluded by default unless the Compliance Officer explicitly unlocks KYC retention.
   - Approved, Pending, Open leads, Employee profile photos (`users/...`), appealed leads, and Legal Hold leads are never deleted.
   - Lead documents and audit histories are always preserved.

## External Storage Workstation Config (Outside Git)

Store `C:\FLMS-Secrets\flms-media-cleanup-storage.json` with restrictive Windows ACLs (`icacls`):

```json
{
  "provider": "CLOUDFLARE_R2",
  "endpoint": "https://<account-id>.r2.cloudflarestorage.com",
  "region": "auto",
  "bucket": "flms-private-media",
  "accessKeyId": "<PREFIX_SCOPED_KEY_ID>",
  "secretAccessKey": "<PREFIX_SCOPED_SECRET>"
}
```

Protect ACLs on Windows:
```powershell
icacls "C:\FLMS-Secrets\flms-media-cleanup-storage.json" /inheritance:r
icacls "C:\FLMS-Secrets\flms-media-cleanup-storage.json" /grant:r "$($env:USERNAME):(R)"
```

## Commands

```bash
# 1. Inspect pending deletion queue (read-only)
node src/index.js --status

# 2. Safe dry-run (default)
node src/index.js --dry-run

# 3. View recent cleanup run reports
node src/index.js --report

# 4. Execute live cleanup (requires Owner/Admin confirmation & enabled policy)
node src/index.js --execute

# 5. Isolated emulator verification (never touches production)
FLMS_OPERATOR_EMAIL=owner@flms.test node src/index.js --dry-run --emulator
```

## Windows Task Scheduler

Register daily dry-run verification first:
```powershell
.\scripts\register-scheduled-task.ps1
```
Only pass `-ExecuteMode` after Owner approval and Admin Control Panel policy activation.
