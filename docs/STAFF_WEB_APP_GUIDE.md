# FLMS Staff & Corporate Web Application Guide

## 1. Entrypoints & Deployment Mirrors
The Staff & Corporate Web Application loads cleanly from three synchronized entrypoints sharing `/shared/`:
- **Root GitHub Pages (`/index.html`):** Loads `./shared/flms-theme.css` and `./shared/flms-staff-app.js`, links `./admin/` for eligible portals.
- **Firebase Hosting (`/public/index.html`):** Loads `../shared/flms-theme.css` and `../shared/flms-staff-app.js`, links `../admin/`.
- **Docs Mirror (`/docs/index.html`):** Mirrors `public/index.html` for `/docs` static previews.

## 2. Core Modules (`/shared/flms-staff-app.js`)
- **Responsive Shell:** Collapsible navigation sidebar on desktop/tablet + bottom mobile adaptation, header dark-mode toggle, live session idle timer badge, and instant account profile access.
- **Enterprise Authentication:**
  - Supports **FLMS Login ID / Work Email + Password** with show/hide eye toggle.
  - Supports **Forgot Password** Firebase reset link dialog.
  - Supports **Verify & Sign in with Google** and automatic first-time modal to bind a permanent FLMS Login ID + password on the same UID.
- **Dashboard:** KPI cards, SLA overdue alerts banner, 6-stage lead funnel breakdown, recent leads table.
- **Leads & Pipeline:** Instant search + 6-stage pipeline filters (`Open`, `New`, `Document Pending`, `Approved`, `Rejected`, `Interested`).
- **Dynamic New Lead Form:** Reads live `branches`, `areas`, `loan_catalog`, `dsa_partners`, and `master_options` (excluding archived items). Supports camera-capture / photo attachment of live business & customer photos with SHA-256 verification and optional KYC consent & document metadata.
- **Lead Detail & KYC Review:** Stage status transitions, follow-up task scheduling, communication logging, PAN masking/unmasking governed by `kyc.pan_unmask`, and KYC verification / **Rejection Reason modal** (never uses `window.prompt()`).
- **EMI / FOIR / Eligibility Calculator:** Computes standard amortizing EMI, FOIR %, and max permissible loan amount, and can attach estimates directly onto any active lead (`/leads/{id}` + history entry).
- **Attendance & Field Site Visits:** Browser Geolocation (`navigator.geolocation`) GPS check-in/check-out records to `/attendance` and geo-tagged customer visits to `/site_visits`.
- **Alerts & Profile:** Live `/alerts` feed with read receipts plus profile management, Login ID display, password update dialog, and WebAuthn readiness status.
