# Crystal Cloud — File Storage with Pay-as-You-Use Subscription

A full-stack file storage app with user auth, Stripe Checkout, and offline support.

## Quick Deploy (Free with Render.com)

### 1. Push to GitHub
```bash
git init
git add .
git commit -m "Initial commit"
git remote add origin https://github.com/YOUR_USERNAME/crystal-cloud.git
git push -u origin main
```

### 2. Create Render Web Service
- Go to https://render.com (free account)
- Click "New +" → "Web Service"
- Connect GitHub repo (crystal-cloud)
- Settings:
  - **Name**: crystal-cloud
  - **Environment**: Node
  - **Build Command**: `cd backend && npm ci`
  - **Start Command**: `cd backend && npm start`
  - **Instance Type**: Free (0.5 CPU, 512 MB RAM)

### 3. Add Environment Variables
In Render dashboard, go to service → Environment:
```
JWT_SECRET=your-secret-key-here-make-it-long-and-random
PRICE_PER_GB=0.25
STRIPE_SECRET_KEY=sk_test_... (get from Stripe Dashboard)
STRIPE_WEBHOOK_SECRET=whsec_... (optional, add after webhook setup)
SUCCESS_URL=https://YOUR_SERVICE_NAME.onrender.com/subscription-success.html?session_id={CHECKOUT_SESSION_ID}
CANCEL_URL=https://YOUR_SERVICE_NAME.onrender.com/subscription.html
```

Replace `YOUR_SERVICE_NAME` with the name Render gives you (e.g., `crystal-cloud-abc123`).

### 4. Deploy
- Render auto-deploys when you push to GitHub.
- Your site is live at: `https://YOUR_SERVICE_NAME.onrender.com`

### 5. (Optional) Setup Stripe Webhooks
- Stripe Dashboard → Developers → Webhooks → Add endpoint
- Endpoint URL: `https://YOUR_SERVICE_NAME.onrender.com/api/stripe/webhook`
- Events: `checkout.session.completed`
- Copy signing secret → set as `STRIPE_WEBHOOK_SECRET` in Render env.

### 6. Test
```bash
TOKEN=$(curl -s -X POST https://YOUR_SERVICE_NAME.onrender.com/api/login \
  -H "Content-Type: application/json" \
  -d '{"email":"test@example.com","password":"password123"}' | jq -r .token)

curl -H "Authorization: Bearer $TOKEN" https://YOUR_SERVICE_NAME.onrender.com/api/files
```

## Local Development

```bash
# Terminal 1: Backend
cd backend
npm install
npm start
# Server at http://localhost:3000

# Terminal 2: Open browser
open http://localhost:3000
```

## Offline Mode
- If backend is down or network unavailable, signup/login falls back to local storage.
- Marked as "Offline mode" — upload/export/subscription disabled.

## Storage Limitations (Free Tier)
- Render free tier ephemeral filesystem: files disappear on redeploy.
- **To keep uploads:** Upgrade to paid tier or integrate S3/Cloudinary (see below).

### S3 Integration (Future)
```bash
# Install AWS SDK (not yet integrated)
npm install aws-sdk
```

## Database
- Uses SQLite (backend/crystal.db) — file-based.
- For production: migrate to managed Postgres (Render offers free $5 monthly credit for DB).

---

**Free tier limits:**
- Pauses after 15 min inactivity (restarts when accessed).
- ~512 MB RAM, 1 GB disk.
- Sufficient for demo/testing; upgrade for production.
