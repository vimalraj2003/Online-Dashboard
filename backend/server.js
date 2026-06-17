import express from 'express';
import cors from 'cors';
import 'dotenv/config';

const app = express();
app.use(cors());
app.use(express.json());

const {
  SHOPIFY_STORE_DOMAIN,
  SHOPIFY_ACCESS_TOKEN,
  SHOPIFY_API_VERSION = '2024-04',
  DASHBOARD_API_KEY,
  PORT = 3000
} = process.env;

if (!SHOPIFY_STORE_DOMAIN || !SHOPIFY_ACCESS_TOKEN) {
  console.warn(
    'WARNING: SHOPIFY_STORE_DOMAIN or SHOPIFY_ACCESS_TOKEN not set. ' +
    'Set them in your .env (local) or Railway environment variables before /api/orders will work.'
  );
}

// ---- tiny in-memory cache so a 60s auto-refresh doesn't hammer Shopify ----
const cache = new Map(); // range -> { data, expiresAt }
const CACHE_TTL_MS = 25_000;

// ---- optional shared-secret check (NOT real security, just keeps the URL from being scraped if guessed) ----
function requireApiKey(req, res, next) {
  if (!DASHBOARD_API_KEY) return next();
  const key = req.header('x-dashboard-key');
  if (key !== DASHBOARD_API_KEY) {
    return res.status(401).json({ error: 'Invalid or missing dashboard key' });
  }
  next();
}

app.get('/api/health', (req, res) => {
  res.json({
    status: 'ok',
    store: SHOPIFY_STORE_DOMAIN || null,
    configured: !!(SHOPIFY_STORE_DOMAIN && SHOPIFY_ACCESS_TOKEN)
  });
});

// IST is UTC+5:30 — day boundaries follow Chennai time, not server/UTC time
const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

function rangeToDates(range) {
  const now = new Date();
  const istNow = new Date(now.getTime() + IST_OFFSET_MS);
  const istMidnightAsUtcFields = new Date(Date.UTC(
    istNow.getUTCFullYear(), istNow.getUTCMonth(), istNow.getUTCDate()
  ));
  const startOfTodayUTC = new Date(istMidnightAsUtcFields.getTime() - IST_OFFSET_MS);

  let createdAtMin = startOfTodayUTC;
  let createdAtMax = now;

  switch (range) {
    case 'today':
      break;
    case 'yesterday':
      createdAtMin = new Date(startOfTodayUTC.getTime() - 24 * 60 * 60 * 1000);
      createdAtMax = startOfTodayUTC;
      break;
    case '7days':
      createdAtMin = new Date(startOfTodayUTC.getTime() - 7 * 24 * 60 * 60 * 1000);
      break;
    case '30days':
      createdAtMin = new Date(startOfTodayUTC.getTime() - 30 * 24 * 60 * 60 * 1000);
      break;
    case 'all':
      createdAtMin = null;
      break;
    default:
      break; // falls back to "today" bounds set above
  }
  return { createdAtMin, createdAtMax };
}

function parseLinkHeader(linkHeader) {
  if (!linkHeader) return {};
  const links = {};
  linkHeader.split(',').forEach(part => {
    const match = part.match(/<([^>]+)>;\s*rel="([^"]+)"/);
    if (match) links[match[2]] = match[1];
  });
  return links;
}

async function fetchAllOrders({ createdAtMin, createdAtMax, maxPages }) {
  if (!SHOPIFY_STORE_DOMAIN || !SHOPIFY_ACCESS_TOKEN) {
    throw new Error('Shopify credentials not configured on server');
  }

  const fields = [
    'id', 'name', 'created_at', 'financial_status', 'fulfillment_status',
    'total_price', 'currency', 'customer', 'line_items', 'source_name',
    'tags', 'cancelled_at'
  ].join(',');

  let url = `https://${SHOPIFY_STORE_DOMAIN}/admin/api/${SHOPIFY_API_VERSION}/orders.json` +
    `?status=any&limit=250&fields=${fields}`;
  if (createdAtMin) url += `&created_at_min=${createdAtMin.toISOString()}`;
  if (createdAtMax) url += `&created_at_max=${createdAtMax.toISOString()}`;

  let allOrders = [];
  let pageCount = 0;

  while (url && pageCount < maxPages) {
    const resp = await fetch(url, {
      headers: {
        'X-Shopify-Access-Token': SHOPIFY_ACCESS_TOKEN,
        'Content-Type': 'application/json'
      }
    });

    if (resp.status === 429) {
      const retryAfter = parseFloat(resp.headers.get('Retry-After') || '1');
      await new Promise(r => setTimeout(r, retryAfter * 1000));
      continue; // retry the same url
    }

    if (!resp.ok) {
      const text = await resp.text();
      throw new Error(`Shopify API error ${resp.status}: ${text.slice(0, 300)}`);
    }

    const json = await resp.json();
    allOrders = allOrders.concat(json.orders || []);
    pageCount += 1;

    const links = parseLinkHeader(resp.headers.get('Link'));
    url = links.next || null;

    if (url) await new Promise(r => setTimeout(r, 350)); // gentle pacing under Shopify's rate limit
  }

  return { orders: allOrders, truncated: !!url };
}

function summarize(orders) {
  const summary = {
    total: orders.length,
    unfulfilled: 0,
    partial: 0,
    fulfilled: 0,
    paid: 0,
    pending: 0,
    refunded: 0,
    totalRevenue: 0,
    currency: orders[0]?.currency || 'INR'
  };

  for (const o of orders) {
    if (o.fulfillment_status === 'fulfilled') summary.fulfilled++;
    else if (o.fulfillment_status === 'partial') summary.partial++;
    else summary.unfulfilled++; // null / restocked

    if (o.financial_status === 'paid') summary.paid++;
    else if (o.financial_status === 'refunded' || o.financial_status === 'partially_refunded') summary.refunded++;
    else summary.pending++; // pending, authorized, partially_paid, voided

    summary.totalRevenue += parseFloat(o.total_price || 0);
  }

  summary.totalRevenue = Math.round(summary.totalRevenue * 100) / 100;
  return summary;
}

function shapeOrder(o) {
  const customerName = o.customer
    ? `${o.customer.first_name || ''} ${o.customer.last_name || ''}`.trim()
    : '';
  return {
    id: o.id,
    orderNumber: o.name,
    createdAt: o.created_at,
    customerName: customerName || 'Guest',
    financialStatus: o.financial_status,
    fulfillmentStatus: o.fulfillment_status || 'unfulfilled',
    totalPrice: o.total_price,
    currency: o.currency,
    itemCount: (o.line_items || []).reduce((sum, li) => sum + (li.quantity || 0), 0),
    channel: o.source_name || 'unknown',
    tags: o.tags || '',
    cancelled: !!o.cancelled_at
  };
}

app.get('/api/orders', requireApiKey, async (req, res) => {
  const range = ['today', 'yesterday', '7days', '30days', 'all'].includes(req.query.range)
    ? req.query.range
    : 'today';

  const cached = cache.get(range);
  if (cached && cached.expiresAt > Date.now()) {
    return res.json(cached.data);
  }

  try {
    const { createdAtMin, createdAtMax } = rangeToDates(range);
    const maxPages = range === 'all' ? 20 : 12; // 250/page -> up to 5000 orders for "all"
    const { orders, truncated } = await fetchAllOrders({ createdAtMin, createdAtMax, maxPages });

    const summary = summarize(orders);
    const shaped = orders
      .map(shapeOrder)
      .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));

    const payload = {
      range,
      store: SHOPIFY_STORE_DOMAIN,
      fetchedAt: new Date().toISOString(),
      truncated,
      summary,
      orders: shaped
    };

    cache.set(range, { data: payload, expiresAt: Date.now() + CACHE_TTL_MS });
    res.json(payload);
  } catch (err) {
    console.error(err);
    res.status(502).json({ error: err.message });
  }
});

app.listen(PORT, () => {
  console.log(`Shrus Eternity dashboard backend running on port ${PORT}`);
  console.log(`Store configured: ${SHOPIFY_STORE_DOMAIN || '(not set)'}`);
});
