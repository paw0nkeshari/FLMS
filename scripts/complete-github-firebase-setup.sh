#!/usr/bin/env bash
set -euo pipefail

PROJECT_ID="gen-lang-client-0724026716"
REPO_URL="https://github.com/paw0nkeshari/FLMS_Web_App.git"
PAGES_DOMAIN="paw0nkeshari.github.io"

echo "=== FLMS GitHub & Firebase Final Setup ==="
echo "Project ID : ${PROJECT_ID}"
echo "Repository : ${REPO_URL}"
echo ""

echo "[1/3] Pushing committed repository to GitHub (branch: main)..."
git remote get-url origin >/dev/null 2>&1 || git remote add origin "${REPO_URL}"
git push -u origin main

echo ""
echo "[2/3] Deploying Firebase Storage Rules..."
firebase login --no-localhost || true
firebase use "${PROJECT_ID}"
firebase deploy --only storage --project "${PROJECT_ID}"

echo ""
echo "[3/3] Manual Console Verification Required:"
echo "  - GitHub Pages Source: https://github.com/paw0nkeshari/FLMS_Web_App/settings/pages -> Source: GitHub Actions"
echo "  - Firebase Authorized Domains: https://console.firebase.google.com/project/${PROJECT_ID}/authentication/settings -> Add '${PAGES_DOMAIN}'"
echo ""
echo "Live URLs once GitHub Actions finishes:"
echo "  - Staff Web App : https://${PAGES_DOMAIN}/FLMS_Web_App/"
echo "  - Admin Panel   : https://${PAGES_DOMAIN}/FLMS_Web_App/admin/"
