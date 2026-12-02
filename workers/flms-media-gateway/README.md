# FLMS Cloudflare Worker Secure Media Gateway

Secure Cloudflare Worker gateway providing authenticated private R2 photo storage, durable object quota coordination, and 30-day rejected lead media retention for FLMS.

## 1. Wrangler Command Reference & Definitions

- **`wrangler dev`**: Local development server and local emulator testing.
- **`wrangler deploy`**: Remote deployment of the default environment (restricted development fallback).
- **`wrangler deploy --env staging`**: Remote staging deployment (`flms-media-gateway-staging`).
- **`wrangler deploy --env production`**: Remote production deployment (restricted to separate secure release pipeline).

---

## 2. Guarded npm Scripts (`package.json`)

- `npm run dev`: Runs `wrangler dev` for local development.
- `npm run deploy:staging`: Validates staging environment pre-flight (checking non-placeholder Firebase project ID, Firestore database ID, exact `flms-private-media-staging` R2 bucket, Durable Object binding `QUOTA_COORDINATOR`, and staging worker name) then executes `wrangler deploy --env staging`.
- `npm run deploy:production`: Disabled on development workstations. Production deployment requires separate authorized release pipeline and distinct Cloudflare production credentials.

---

## 3. Windows PowerShell Staging Deployment Instructions

```powershell
# 1. Install dependencies
npm install

# 2. Authenticate with Cloudflare staging credentials
npx wrangler login

# 3. Create staging R2 bucket
npx wrangler r2 bucket create flms-private-media-staging --env staging

# 4. Configure actual non-placeholder staging Firebase Project ID and Database ID in:
#    workers/flms-media-gateway/wrangler.toml under [env.staging.vars]

# 5. Run test suite
npm test

# 6. Execute guarded remote staging deployment
npm run deploy:staging
```
