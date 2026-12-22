const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const admin = require('firebase-admin');
const { getFirestore } = require('firebase-admin/firestore');
const { INITIAL_PRODUCTS } = require('./src/server/seedData');

const PORT = Number(process.env.PORT) || 8080;
const HOST = process.env.K_SERVICE ? '0.0.0.0' : '127.0.0.1';
const PUBLIC_DIR = path.join(__dirname, 'public');
const PRIMARY_ADMIN_EMAIL = (process.env.ADMIN_EMAIL || 'alvinjchua@gmail.com').toLowerCase();

// Load Firebase project/database config from local file (gitignored) or environment variables
const configPath = path.join(__dirname, 'firebase-applet-config.json');
const fileConfig = fs.existsSync(configPath)
  ? JSON.parse(fs.readFileSync(configPath, 'utf8'))
  : {};
const firebaseConfig = {
  apiKey: process.env.FIREBASE_API_KEY || fileConfig.apiKey || '',
  appId: process.env.FIREBASE_APP_ID || fileConfig.appId || '',
  authDomain: process.env.FIREBASE_AUTH_DOMAIN || fileConfig.authDomain || '',
  messagingSenderId: process.env.FIREBASE_MESSAGING_SENDER_ID || fileConfig.messagingSenderId || '',
  projectId: process.env.FIREBASE_PROJECT_ID || fileConfig.projectId || '',
  storageBucket: process.env.FIREBASE_STORAGE_BUCKET || fileConfig.storageBucket || '',
  firestoreDatabaseId: process.env.FIREBASE_DATABASE_ID || fileConfig.firestoreDatabaseId || 'sk-ii-skincare-db',
};

const adminApp = admin.apps.length
  ? admin.apps[0]
  : admin.initializeApp({ projectId: firebaseConfig.projectId });

const adminAuth = admin.auth(adminApp);
const db = getFirestore(adminApp, firebaseConfig.firestoreDatabaseId);

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
};

// ==================== HELPERS ====================

function sendJson(res, status, payload) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(payload));
}

function readJsonBody(req, maxBytes = 256 * 1024) {
  return new Promise((resolve, reject) => {
    let raw = '';
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(Object.assign(new Error('Request body too large'), { status: 413 }));
        req.destroy();
        return;
      }
      raw += chunk.toString('utf8');
    });
    req.on('end', () => {
      if (!raw.trim()) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(Object.assign(new Error('Invalid JSON payload'), { status: 400 }));
      }
    });
    req.on('error', reject);
  });
}

async function verifyCaller(req) {
  const header = req.headers.authorization || '';
  if (!header.startsWith('Bearer ')) {
    throw Object.assign(new Error('Authentication required. Please sign in with Google.'), { status: 401 });
  }
  const token = header.slice(7).trim();
  if (!token) {
    throw Object.assign(new Error('Missing authentication token.'), { status: 401 });
  }
  try {
    return await adminAuth.verifyIdToken(token);
  } catch {
    throw Object.assign(new Error('Invalid or expired session. Please sign in again.'), { status: 401 });
  }
}

async function ensureUserProfile(decoded) {
  const userRef = db.collection('users').doc(decoded.uid);
  const snap = await userRef.get();
  const email = (decoded.email || '').toLowerCase();
  const emailVerified = decoded.email_verified === true;
  const isPrimaryAdmin = email === PRIMARY_ADMIN_EMAIL && emailVerified;
  const now = new Date().toISOString();

  const existing = snap.exists ? snap.data() : {};
  const profile = {
    uid: decoded.uid,
    email,
    displayName: decoded.name || existing.displayName || email.split('@')[0] || 'Boutique Guest',
    role: isPrimaryAdmin ? 'admin' : 'customer',
    updatedAt: now,
  };
  await userRef.set(profile, { merge: true });
  return profile;
}

async function requireAdmin(req) {
  const decoded = await verifyCaller(req);
  const profile = await ensureUserProfile(decoded);
  if (profile.role !== 'admin') {
    throw Object.assign(new Error('Store Administrator access required.'), { status: 403 });
  }
  return profile;
}

let seedPromise = null;
async function ensureCatalogSeeded() {
  if (seedPromise) return seedPromise;
  seedPromise = (async () => {
    const existing = await db.collection('products').limit(1).get();
    if (!existing.empty) return;
    const now = new Date().toISOString();
    const batch = db.batch();
    for (const p of INITIAL_PRODUCTS) {
      batch.set(db.collection('products').doc(p.id), { ...p, updatedAt: now });
      for (const v of p.variants) {
        const logRef = db.collection('inventory_logs').doc();
        batch.set(logRef, {
          productId: p.id,
          productName: p.name,
          sku: v.sku,
          size: v.size,
          type: 'seed',
          delta: v.stock,
          previousStock: 0,
          newStock: v.stock,
          reason: 'Initial boutique vault stock',
          actorEmail: PRIMARY_ADMIN_EMAIL,
          createdAt: now,
        });
      }
    }
    await batch.commit();
  })().catch((err) => {
    seedPromise = null;
    throw err;
  });
  return seedPromise;
}

// ==================== PAYMENT GATEWAY VALIDATION ====================

function isValidLuhn(digits) {
  let sum = 0;
  let alt = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let n = Number(digits[i]);
    if (alt) {
      n *= 2;
      if (n > 9) n -= 9;
    }
    sum += n;
    alt = !alt;
  }
  return sum % 10 === 0;
}

function detectCardBrand(digits) {
  if (/^4/.test(digits)) return 'Visa';
  if (/^(5[1-5]|2[2-7])/.test(digits)) return 'Mastercard';
  if (/^3[47]/.test(digits)) return 'Amex';
  if (/^35/.test(digits)) return 'JCB';
  return 'Card';
}

function authorizeSandboxPayment(paymentInput) {
  const gateway = String(paymentInput?.gateway || '');
  const now = new Date().toISOString();
  const txId = `PAY-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;

  if (gateway === 'sandbox-card') {
    const digits = String(paymentInput.cardNumber || '').replace(/\D/g, '');
    const expiry = String(paymentInput.expiry || '').trim();
    const cvv = String(paymentInput.cvv || '').replace(/\D/g, '');
    const holder = String(paymentInput.cardHolder || '').trim();

    if (holder.length < 2) {
      throw Object.assign(new Error('Please enter the cardholder name.'), { status: 400 });
    }
    if (digits.length < 13 || digits.length > 19 || !isValidLuhn(digits)) {
      throw Object.assign(new Error('Card number failed validation. Try the Sandbox Test Card.'), { status: 400 });
    }
    const expMatch = /^(\d{2})\s*\/\s*(\d{2})$/.exec(expiry);
    if (!expMatch) {
      throw Object.assign(new Error('Expiry date must be in MM/YY format.'), { status: 400 });
    }
    const month = Number(expMatch[1]);
    const year = 2000 + Number(expMatch[2]);
    const nowDate = new Date();
    const expDate = new Date(year, month, 0, 23, 59, 59);
    if (month < 1 || month > 12 || expDate < nowDate) {
      throw Object.assign(new Error('Card appears to be expired.'), { status: 400 });
    }
    if (cvv.length < 3 || cvv.length > 4) {
      throw Object.assign(new Error('Please enter a valid 3 or 4 digit security code.'), { status: 400 });
    }

    const brand = detectCardBrand(digits);
    const last4 = digits.slice(-4);
    return {
      gateway: 'sandbox-card',
      status: 'paid',
      transactionId: txId,
      methodLabel: `${brand} •••• ${last4}`,
      last4,
      authorizedAt: now,
    };
  }

  if (gateway === 'sandbox-gcash' || gateway === 'sandbox-maya') {
    const mobile = String(paymentInput.walletMobile || '').replace(/\D/g, '');
    if (!/^(09\d{9}|639\d{9})$/.test(mobile)) {
      throw Object.assign(
        new Error('Enter a valid 11-digit Philippine mobile number (e.g. 09171234567).'),
        { status: 400 }
      );
    }
    const label = gateway === 'sandbox-gcash' ? 'GCash' : 'Maya';
    const last4 = mobile.slice(-4);
    return {
      gateway,
      status: 'paid',
      transactionId: txId,
      methodLabel: `${label} (•••• ${last4})`,
      last4,
      authorizedAt: now,
    };
  }

  throw Object.assign(new Error('Unsupported payment method selected.'), { status: 400 });
}

// ==================== API ROUTER ====================

async function handleApi(req, res, urlPath) {
  try {
    // Runtime public client config (avoids baking API keys into committed JS bundles)
    if (req.method === 'GET' && urlPath === '/api/firebase-config') {
      return sendJson(res, 200, firebaseConfig);
    }

    // Public catalog read (auto-seeds on first hit)
    if (req.method === 'GET' && urlPath === '/api/products') {
      await ensureCatalogSeeded();
      const snap = await db.collection('products').get();
      const products = snap.docs.map((d) => d.data());
      return sendJson(res, 200, { products });
    }

    // Auth profile sync
    if (req.method === 'POST' && urlPath === '/api/auth/sync') {
      const decoded = await verifyCaller(req);
      const profile = await ensureUserProfile(decoded);
      return sendJson(res, 200, { user: profile });
    }

    // Customer Checkout & Atomic Inventory Deduction
    if (req.method === 'POST' && urlPath === '/api/checkout') {
      const decoded = await verifyCaller(req);
      const profile = await ensureUserProfile(decoded);
      const body = await readJsonBody(req);

      const cartItems = Array.isArray(body.items) ? body.items : [];
      if (cartItems.length === 0 || cartItems.length > 30) {
        return sendJson(res, 400, { error: 'Your shopping bag is empty.' });
      }

      const shipping = body.shippingAddress || {};
      const cleanShipping = {
        fullName: String(shipping.fullName || profile.displayName || '').trim().slice(0, 120),
        phone: String(shipping.phone || '').trim().slice(0, 32),
        street: String(shipping.street || '').trim().slice(0, 180),
        city: String(shipping.city || '').trim().slice(0, 80),
        country: String(shipping.country || 'Philippines').trim().slice(0, 80),
      };
      if (!cleanShipping.fullName || !cleanShipping.street || !cleanShipping.city) {
        return sendJson(res, 400, { error: 'Please complete your delivery name, street address, and city.' });
      }

      // Authorize payment gateway payload before touching inventory
      const paymentReceipt = authorizeSandboxPayment(body.payment);
      const currency = body.currency === 'PHP' ? 'PHP' : 'USD';
      const giftWrap = Boolean(body.giftWrap);

      await ensureCatalogSeeded();

      const now = new Date().toISOString();
      const orderNumber = `SK2-${new Date().getFullYear()}-${Math.floor(10000 + Math.random() * 90000)}`;
      const orderRef = db.collection('orders').doc();

      const createdOrder = await db.runTransaction(async (tx) => {
        // Group unique product IDs
        const productIds = [...new Set(cartItems.map((i) => String(i.productId || '')))];
        const productRefs = productIds.map((id) => db.collection('products').doc(id));
        const productSnaps = await Promise.all(productRefs.map((ref) => tx.get(ref)));

        const productMap = new Map();
        for (let i = 0; i < productIds.length; i++) {
          if (!productSnaps[i].exists) {
            throw Object.assign(new Error(`Product "${productIds[i]}" is no longer available.`), { status: 404 });
          }
          productMap.set(productIds[i], {
            ref: productRefs[i],
            data: JSON.parse(JSON.stringify(productSnaps[i].data())),
          });
        }

        const verifiedItems = [];
        const pendingLogs = [];
        let subtotalUsd = 0;

        for (const reqItem of cartItems) {
          const qty = Math.floor(Number(reqItem.qty) || 0);
          if (qty < 1 || qty > 50) {
            throw Object.assign(new Error('Invalid item quantity.'), { status: 400 });
          }
          const entry = productMap.get(String(reqItem.productId));
          const variant = (entry.data.variants || []).find((v) => v.sku === reqItem.sku || v.size === reqItem.size);
          if (!variant) {
            throw Object.assign(new Error(`Selected size for ${entry.data.name} was not found.`), { status: 404 });
          }
          if (variant.stock < qty) {
            throw Object.assign(
              new Error(
                variant.stock === 0
                  ? `${entry.data.name} (${variant.size}) is currently out of stock.`
                  : `Only ${variant.stock} left of ${entry.data.name} (${variant.size}).`
              ),
              { status: 409 }
            );
          }

          const prevStock = variant.stock;
          variant.stock -= qty;
          const lineTotalUsd = Number(variant.priceUsd) * qty;
          subtotalUsd += lineTotalUsd;

          verifiedItems.push({
            productId: entry.data.id,
            sku: variant.sku,
            name: entry.data.name,
            size: variant.size,
            qty,
            unitPriceUsd: Number(variant.priceUsd),
            lineTotalUsd,
            image: entry.data.image,
          });

          pendingLogs.push({
            productId: entry.data.id,
            productName: entry.data.name,
            sku: variant.sku,
            size: variant.size,
            type: 'sale',
            delta: -qty,
            previousStock: prevStock,
            newStock: variant.stock,
            reason: `Order ${orderNumber} (${paymentReceipt.methodLabel})`,
            actorEmail: profile.email,
            createdAt: now,
          });
        }

        // Write decremented product stock
        for (const entry of productMap.values()) {
          entry.data.updatedAt = now;
          tx.set(entry.ref, entry.data);
        }

        const orderDoc = {
          id: orderRef.id,
          orderNumber,
          ownerId: profile.uid,
          customerEmail: profile.email,
          customerName: cleanShipping.fullName,
          shippingAddress: cleanShipping,
          items: verifiedItems,
          currency,
          subtotalUsd,
          giftWrap,
          payment: paymentReceipt,
          fulfillmentStatus: 'processing',
          createdAt: now,
          updatedAt: now,
        };
        tx.set(orderRef, orderDoc);

        for (const logEntry of pendingLogs) {
          tx.set(db.collection('inventory_logs').doc(), logEntry);
        }

        return orderDoc;
      });

      return sendJson(res, 201, { order: createdOrder });
    }

    // ==================== ADMIN ENDPOINTS ====================

    if (req.method === 'GET' && urlPath === '/api/admin/overview') {
      await requireAdmin(req);
      await ensureCatalogSeeded();

      const [productsSnap, ordersSnap, logsSnap] = await Promise.all([
        db.collection('products').get(),
        db.collection('orders').orderBy('createdAt', 'desc').limit(100).get(),
        db.collection('inventory_logs').orderBy('createdAt', 'desc').limit(80).get(),
      ]);

      const products = productsSnap.docs.map((d) => d.data());
      const orders = ordersSnap.docs.map((d) => d.data());
      const logs = logsSnap.docs.map((d) => ({ id: d.id, ...d.data() }));

      let totalUnits = 0;
      let lowStockCount = 0;
      let outOfStockCount = 0;
      for (const p of products) {
        for (const v of p.variants || []) {
          totalUnits += Number(v.stock || 0);
          if (v.stock === 0) outOfStockCount += 1;
          else if (v.stock <= (v.lowStockThreshold ?? 4)) lowStockCount += 1;
        }
      }

      const paidRevenueUsd = orders
        .filter((o) => o.payment?.status === 'paid')
        .reduce((sum, o) => sum + Number(o.subtotalUsd || 0), 0);

      return sendJson(res, 200, {
        kpis: {
          paidRevenueUsd,
          totalOrders: orders.length,
          totalUnits,
          lowStockCount,
          outOfStockCount,
        },
        products,
        orders,
        logs,
      });
    }

    // Admin: Adjust stock / restock / price / low-stock threshold
    if (req.method === 'POST' && urlPath === '/api/admin/inventory/adjust') {
      const adminUser = await requireAdmin(req);
      const body = await readJsonBody(req);

      const productId = String(body.productId || '');
      const sku = String(body.sku || '');
      if (!productId || !sku) {
        return sendJson(res, 400, { error: 'productId and sku are required.' });
      }

      const now = new Date().toISOString();
      const updatedProduct = await db.runTransaction(async (tx) => {
        const ref = db.collection('products').doc(productId);
        const snap = await tx.get(ref);
        if (!snap.exists) {
          throw Object.assign(new Error('Product not found.'), { status: 404 });
        }
        const data = JSON.parse(JSON.stringify(snap.data()));
        const variant = (data.variants || []).find((v) => v.sku === sku);
        if (!variant) {
          throw Object.assign(new Error('SKU variant not found.'), { status: 404 });
        }

        const prevStock = Number(variant.stock || 0);
        let newStock = prevStock;

        if (typeof body.delta === 'number' && Number.isFinite(body.delta)) {
          newStock = Math.max(0, Math.min(9999, prevStock + Math.round(body.delta)));
        } else if (typeof body.stock === 'number' && Number.isFinite(body.stock)) {
          newStock = Math.max(0, Math.min(9999, Math.round(body.stock)));
        }

        if (typeof body.priceUsd === 'number' && Number.isFinite(body.priceUsd) && body.priceUsd > 0) {
          variant.priceUsd = Math.round(body.priceUsd * 100) / 100;
        }
        if (
          typeof body.lowStockThreshold === 'number' &&
          Number.isFinite(body.lowStockThreshold) &&
          body.lowStockThreshold >= 0
        ) {
          variant.lowStockThreshold = Math.round(body.lowStockThreshold);
        }

        variant.stock = newStock;
        data.updatedAt = now;
        tx.set(ref, data);

        const actualDelta = newStock - prevStock;
        if (actualDelta !== 0 || body.reason) {
          tx.set(db.collection('inventory_logs').doc(), {
            productId: data.id,
            productName: data.name,
            sku: variant.sku,
            size: variant.size,
            type: actualDelta > 0 ? 'restock' : 'adjustment',
            delta: actualDelta,
            previousStock: prevStock,
            newStock,
            reason: String(body.reason || (actualDelta > 0 ? 'Boutique restock' : 'Inventory update')).slice(0, 200),
            actorEmail: adminUser.email,
            createdAt: now,
          });
        }
        return data;
      });

      return sendJson(res, 200, { product: updatedProduct });
    }

    // Admin: Add a new product to live catalog
    if (req.method === 'POST' && urlPath === '/api/admin/products') {
      const adminUser = await requireAdmin(req);
      const body = await readJsonBody(req);

      const name = String(body.name || '').trim().slice(0, 140);
      const subtitle = String(body.subtitle || 'Limited Japanese Edition').trim().slice(0, 180);
      const category = ['pitera', 'skinpower', 'genoptics', 'sets', 'lxp'].includes(body.category)
        ? body.category
        : 'pitera';
      const collectionMap = {
        pitera: 'PITERA™ Essentials',
        skinpower: 'SKINPOWER',
        genoptics: 'GenOptics',
        sets: 'Gift Sets',
        lxp: 'LXP Haute Luxury',
      };
      const imageMap = {
        pitera: '/images/product-essence.jpg',
        skinpower: '/images/product-cream.jpg',
        genoptics: '/images/product-serum.jpg',
        sets: '/images/product-kit.jpg',
        lxp: '/images/product-lxp.jpg',
      };
      const size = String(body.size || '50 mL').trim().slice(0, 40);
      const priceUsd = Math.max(1, Number(body.priceUsd) || 120);
      const stock = Math.max(0, Math.min(9999, Math.round(Number(body.stock) || 10)));

      if (name.length < 3) {
        return sendJson(res, 400, { error: 'Product name must be at least 3 characters.' });
      }

      const baseSlug = name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '')
        .slice(0, 40);
      const id = `${baseSlug || 'creation'}-${Date.now().toString(36).slice(-4)}`;
      const skuPrefix = `SK2-${id.slice(0, 5).toUpperCase()}`;
      const sku = `${skuPrefix}-01`;
      const now = new Date().toISOString();

      const productDoc = {
        id,
        skuPrefix,
        name,
        collection: collectionMap[category],
        category,
        subtitle,
        badge: 'Boutique Exclusive',
        badgeTone: category === 'lxp' ? 'gold' : 'crimson',
        rating: 5.0,
        reviews: 1,
        image: imageMap[category],
        description: String(
          body.description ||
            `${name} crafted with SK-II’s signature PITERA™ bio-ingredient for radiant, crystal-clear skin.`
        ).slice(0, 800),
        highlights: [
          'Powered by SK-II’s signature PITERA™ bio-ingredient',
          'Exclusively formulated in Shiga, Japan',
          'Boutique-tracked inventory',
        ],
        active: true,
        variants: [{ sku, size, priceUsd, stock, lowStockThreshold: 4 }],
        updatedAt: now,
      };

      const batch = db.batch();
      batch.set(db.collection('products').doc(id), productDoc);
      batch.set(db.collection('inventory_logs').doc(), {
        productId: id,
        productName: name,
        sku,
        size,
        type: 'restock',
        delta: stock,
        previousStock: 0,
        newStock: stock,
        reason: 'New boutique product created',
        actorEmail: adminUser.email,
        createdAt: now,
      });
      await batch.commit();

      return sendJson(res, 201, { product: productDoc });
    }

    // Admin: Update order fulfillment status
    const statusMatch = /^\/api\/admin\/orders\/([a-zA-Z0-9_-]+)\/status$/.exec(urlPath);
    if (req.method === 'PATCH' && statusMatch) {
      await requireAdmin(req);
      const orderId = statusMatch[1];
      const body = await readJsonBody(req);
      const nextStatus = String(body.fulfillmentStatus || '');
      if (!['processing', 'shipped', 'delivered'].includes(nextStatus)) {
        return sendJson(res, 400, { error: 'Invalid fulfillment status.' });
      }
      const ref = db.collection('orders').doc(orderId);
      const snap = await ref.get();
      if (!snap.exists) return sendJson(res, 404, { error: 'Order not found.' });
      if (snap.data().fulfillmentStatus === 'refunded') {
        return sendJson(res, 409, { error: 'Cannot change status of a refunded order.' });
      }
      const now = new Date().toISOString();
      await ref.update({ fulfillmentStatus: nextStatus, updatedAt: now });
      return sendJson(res, 200, { orderId, fulfillmentStatus: nextStatus });
    }

    // Admin: Refund order & atomically restock inventory
    const refundMatch = /^\/api\/admin\/orders\/([a-zA-Z0-9_-]+)\/refund$/.exec(urlPath);
    if (req.method === 'POST' && refundMatch) {
      const adminUser = await requireAdmin(req);
      const orderId = refundMatch[1];
      const now = new Date().toISOString();

      const updatedOrder = await db.runTransaction(async (tx) => {
        const orderRef = db.collection('orders').doc(orderId);
        const orderSnap = await tx.get(orderRef);
        if (!orderSnap.exists) {
          throw Object.assign(new Error('Order not found.'), { status: 404 });
        }
        const order = JSON.parse(JSON.stringify(orderSnap.data()));
        if (order.payment?.status === 'refunded') {
          throw Object.assign(new Error('This order has already been refunded.'), { status: 409 });
        }

        const productIds = [...new Set((order.items || []).map((i) => i.productId))];
        const productRefs = productIds.map((id) => db.collection('products').doc(id));
        const productSnaps = await Promise.all(productRefs.map((r) => tx.get(r)));
        const map = new Map();
        for (let i = 0; i < productIds.length; i++) {
          if (productSnaps[i].exists) {
            map.set(productIds[i], {
              ref: productRefs[i],
              data: JSON.parse(JSON.stringify(productSnaps[i].data())),
            });
          }
        }

        for (const item of order.items || []) {
          const entry = map.get(item.productId);
          if (!entry) continue;
          const variant = (entry.data.variants || []).find((v) => v.sku === item.sku);
          if (!variant) continue;
          const prev = Number(variant.stock || 0);
          variant.stock = prev + Number(item.qty || 0);
          entry.data.updatedAt = now;
          tx.set(db.collection('inventory_logs').doc(), {
            productId: item.productId,
            productName: item.name,
            sku: item.sku,
            size: item.size,
            type: 'refund',
            delta: Number(item.qty || 0),
            previousStock: prev,
            newStock: variant.stock,
            reason: `Refund & restock for ${order.orderNumber}`,
            actorEmail: adminUser.email,
            createdAt: now,
          });
        }

        for (const entry of map.values()) {
          tx.set(entry.ref, entry.data);
        }

        order.payment.status = 'refunded';
        order.payment.refundedAt = now;
        order.fulfillmentStatus = 'refunded';
        order.updatedAt = now;
        tx.set(orderRef, order);
        return order;
      });

      return sendJson(res, 200, { order: updatedOrder });
    }

    return sendJson(res, 404, { error: 'API route not found.' });
  } catch (err) {
    const status = err.status || 500;
    if (status >= 500) console.error('API Error:', err);
    return sendJson(res, status, { error: err.message || 'Internal server error.' });
  }
}

// ==================== HTTP SERVER ====================

const server = http.createServer((req, res) => {
  const urlPath = (req.url || '/').split('?')[0];

  if (urlPath === '/healthz') {
    return sendJson(res, 200, { ok: true });
  }

  if (urlPath.startsWith('/api/')) {
    return void handleApi(req, res, urlPath);
  }

  if (urlPath === '/favicon.ico') {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="10" fill="#c8002e"/><text x="32" y="40" text-anchor="middle" fill="#ffffff" font-family="Georgia,serif" font-size="22" font-weight="700" letter-spacing="1">SK-II</text></svg>`;
    res.writeHead(200, { 'Content-Type': 'image/svg+xml', 'Cache-Control': 'public, max-age=86400' });
    res.end(svg);
    return;
  }

  const relativePath = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
  const resolvedPath = path.resolve(PUBLIC_DIR, relativePath);

  if (!resolvedPath.startsWith(PUBLIC_DIR + path.sep) && resolvedPath !== PUBLIC_DIR) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Forbidden');
    return;
  }

  fs.stat(resolvedPath, (statErr, stats) => {
    if (statErr || !stats.isFile()) {
      const fallback = path.join(PUBLIC_DIR, 'index.html');
      fs.readFile(fallback, (fallbackErr, data) => {
        if (fallbackErr) {
          res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('Not Found');
          return;
        }
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' });
        res.end(data);
      });
      return;
    }

    const ext = path.extname(resolvedPath).toLowerCase();
    const contentType = MIME_TYPES[ext] || 'application/octet-stream';
    const cacheControl = ['.html', '.css', '.js'].includes(ext) ? 'no-cache' : 'public, max-age=86400';

    res.writeHead(200, {
      'Content-Type': contentType,
      'Cache-Control': cacheControl,
    });
    fs.createReadStream(resolvedPath).pipe(res);
  });
});

server.listen(PORT, HOST, () => {
  console.log(`SK-II Flagship listening at http://localhost:${PORT}`);
});
