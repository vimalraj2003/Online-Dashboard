# Shrus Eternity — Live Shopify Order Dashboard

Two pieces, same pattern as WMS Pro v2.0:

```
backend/    → Node/Express, deploy to Railway. Holds the Shopify token, exposes /api/orders.
frontend/   → single index.html, deploy to GitHub Pages. Polls the backend, renders the dashboard.
```

## Setup order

1. **Deploy `backend/` to Railway first.** Follow `backend/README.md`. Set
   `SHOPIFY_STORE_DOMAIN` and `SHOPIFY_ACCESS_TOKEN` as Railway environment
   variables (never commit them). Note the public URL Railway gives you.

2. **Edit `frontend/index.html`.** Find the `CONFIG` block near the bottom
   of the `<script>` tag and set `backendUrl` to the Railway URL from step 1.

3. **Push `frontend/index.html` to GitHub Pages** — same as your existing
   `orders-dashboard` repo. A new repo (e.g. `shopify-live-dashboard`) with
   GitHub Pages enabled on `main` works fine for one file.

4. Open the GitHub Pages URL — it should show today's live orders within a
   few seconds, refreshing every 60 seconds.

## What it shows

Fulfillment status (unfulfilled / partial / fulfilled) and payment status
(paid / pending / refunded) straight from Shopify — no order tagging needed.
Date range tabs (Today / Yesterday / 7 days / 30 days / All) follow IST
business days. Search and filter the order table without affecting the
summary numbers above it, same behavior as your other dashboards.

## What's next

This is scoped to `shruseternity-2` only, as agreed. Once that's running
the way you want, adding Ikeym, Maya, and Majorrangas is mostly repeating
step 1 for each store and adding an entry to the `stores` array in `CONFIG`
— happy to wire up a brand switcher tab (like the sidebar in your
multi-brand orders dashboard) once there's more than one store live.
