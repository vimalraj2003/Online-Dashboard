# Shrus Eternity — Shopify Live Order Dashboard (Backend)

A small Express server that holds your Shopify Admin API token securely and
exposes a simple `/api/orders` endpoint the dashboard frontend polls. The
token never reaches the browser — this is the same Railway-backend +
GitHub-Pages-frontend pattern as WMS Pro v2.0.

## What it does

- Pulls live orders from `shruseternity-2.myshopify.com` via Shopify's Admin
  REST API, paginating automatically.
- Buckets every order by **fulfillment status** (unfulfilled / partial /
  fulfilled) and **payment status** (paid / pending / refunded), using
  Shopify's native values — no custom tagging needed.
- Computes totals: order count, revenue, per-status counts.
- Caches results for 25 seconds so a 60-second auto-refresh on the dashboard
  doesn't hammer Shopify's rate limit.
- Date ranges are calculated in **IST**, not server time, so "Today" matches
  your Chennai business day.

## 1. Local test (optional)

```bash
npm install
cp .env.example .env
# edit .env with your real store domain + access token
npm start
```

Visit `http://localhost:3000/api/health` — should show `"configured": true`.

## 2. Deploy to Railway

1. Push this `backend` folder to a GitHub repo (or a `backend/` subfolder of
   an existing one — same as your WMS Pro repo structure).
2. In Railway: **New Project → Deploy from GitHub repo** → select it.
3. Once deployed, go to the service's **Variables** tab and add:
   - `SHOPIFY_STORE_DOMAIN` = `shruseternity-2.myshopify.com`
   - `SHOPIFY_ACCESS_TOKEN` = your Admin API access token (starts `shpat_…`)
   - `SHOPIFY_API_VERSION` = `2024-04` (or leave unset, that's the default)
   - `DASHBOARD_API_KEY` = (optional) any random string — see note below
4. Railway will redeploy automatically. Grab the public URL it gives you
   (something like `https://shrus-shopify-dashboard-production.up.railway.app`)
   — you'll paste this into the frontend's config.
5. Confirm it's live: open `https://<your-railway-url>/api/health` in a
   browser. You should see `{"status":"ok","store":"shruseternity-2.myshopify.com","configured":true}`.

## About the access token

Your Shopify custom app needs **read access to Orders** (and Customers, since
we pull the customer name) under Admin API scopes. If the token you have
doesn't have those scopes, you'll get a 401/403 in the server logs — go back
to Shopify Admin → Settings → Apps and sales channels → Develop apps → your
app → Configuration, and grant `read_orders` and `read_customers`, then
reinstall the app to get a fresh token.

## About `DASHBOARD_API_KEY`

This is a small speed bump, not real protection — anything in the frontend's
HTML/JS is visible to anyone who views page source, so don't treat it as a
secret. It just stops a search engine or random bot from finding your
Railway URL and pulling order data without it. If you'd rather lock this down
properly later (e.g. real auth, IP allowlist), that's a separate step — happy
to add it whenever you want.

## API reference

`GET /api/health` → `{ status, store, configured }`

`GET /api/orders?range=today|yesterday|7days|30days|all`
(send header `x-dashboard-key: <value>` if `DASHBOARD_API_KEY` is set)

```json
{
  "range": "today",
  "store": "shruseternity-2.myshopify.com",
  "fetchedAt": "2026-06-17T09:15:00.000Z",
  "truncated": false,
  "summary": {
    "total": 84,
    "unfulfilled": 30,
    "partial": 6,
    "fulfilled": 48,
    "paid": 70,
    "pending": 9,
    "refunded": 5,
    "totalRevenue": 184320.5,
    "currency": "INR"
  },
  "orders": [
    {
      "id": 123456789,
      "orderNumber": "#1042",
      "createdAt": "2026-06-17T08:50:11.000Z",
      "customerName": "Priya R",
      "financialStatus": "paid",
      "fulfillmentStatus": "unfulfilled",
      "totalPrice": "2450.00",
      "currency": "INR",
      "itemCount": 2,
      "channel": "web",
      "tags": "",
      "cancelled": false
    }
  ]
}
```

`"all"` is capped at 5,000 orders (20 pages of 250) to stay within Shopify's
rate limit and avoid a slow first load — `truncated: true` in the response
means there were more orders than that.
