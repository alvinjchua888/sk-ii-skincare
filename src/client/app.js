// SK-II Flagship Storefront, Payment Gateway & Inventory Management Client

import {
  auth,
  db,
  initFirebase,
  OperationType,
  handleFirestoreError,
  normalizeLocalhostUrl,
  isEmbeddedPreview,
  signInWithGoogle,
  signOut,
  onAuthStateChanged,
  getAuthHeader,
  collection,
  query,
  where,
  onSnapshot,
} from './firebase.js';

const PHP_RATE = 58;
const FREE_GIFT_THRESHOLD_USD = 200;

const RITUAL_STEPS = [
  {
    title: 'Pat PITERA™ Facial Treatment Essence',
    copy: 'Pour 2–3 shakes into your palms and press gently across face and neck morning and evening until absorbed. Prepares skin to drink in every step that follows.',
  },
  {
    title: 'Illuminate with Targeted Serum',
    copy: 'Smooth 1–2 droppers of GenOptics InfinitAura Serum or Facial Treatment Serum upward over cheeks and forehead to visibly brighten tone and refine texture.',
  },
  {
    title: 'Seal & Plump with SKINPOWER or LXP',
    copy: 'Warm a pearl-sized amount of SKINPOWER Re-New Cream or LXP Ultimate Revival Cream between fingertips and press gently to seal in crystal-clear hydration.',
  },
];

const state = {
  products: [],
  category: 'all',
  sort: 'featured',
  search: '',
  currency: 'USD',
  bag: [],
  user: null, // { uid, email, displayName, role }
  myOrders: [],
  quickView: { productId: null, variantIdx: 0 },
  advisor: { goal: 'clarity', skinType: 'balanced', experience: 'first' },
  paymentGateway: 'sandbox-card', // 'sandbox-card' | 'sandbox-gcash' | 'sandbox-maya'
  adminTab: 'inventory', // 'inventory' | 'orders' | 'logs'
  adminData: null,
};

let unsubProducts = null;
let unsubOrders = null;

// Normalize 127.0.0.1 -> localhost on load
normalizeLocalhostUrl();

function formatPrice(usdAmount) {
  const num = Number(usdAmount || 0);
  if (state.currency === 'PHP') {
    return `₱${Math.round(num * PHP_RATE).toLocaleString('en-US')}`;
  }
  return `$${num.toLocaleString('en-US', { minimumFractionDigits: num % 1 ? 2 : 0, maximumFractionDigits: 2 })}`;
}

function renderStars(rating) {
  const full = Math.round(Number(rating || 5));
  return '★'.repeat(full) + '☆'.repeat(Math.max(0, 5 - full));
}

function formatDate(iso) {
  if (!iso) return '—';
  try {
    return new Date(iso).toLocaleString(undefined, {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function stockBadge(variant) {
  const stock = Number(variant?.stock ?? 0);
  const thresh = Number(variant?.lowStockThreshold ?? 4);
  if (stock <= 0) return { label: 'Out of Stock', cls: 'stock-out' };
  if (stock <= thresh) return { label: `Only ${stock} left`, cls: 'stock-low' };
  return { label: `In Stock (${stock})`, cls: 'stock-ok' };
}

// ==================== TOAST ====================

let toastTimer = null;
function showToast(msg) {
  const toast = document.getElementById('toast');
  toast.textContent = msg;
  toast.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.add('hidden'), 3000);
}

// ==================== API HELPER ====================

async function apiRequest(url, options = {}) {
  const headers = { 'Content-Type': 'application/json', ...(options.headers || {}) };
  if (options.auth) {
    Object.assign(headers, await getAuthHeader());
  }
  const res = await fetch(url, {
    method: options.method || 'GET',
    headers,
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data;
}

// ==================== AUTH & REALTIME SYNC ====================

function showEmbeddedAuthFallback(containerEl, message) {
  const { standaloneUrl } = normalizeLocalhostUrl();
  containerEl.innerHTML = `
    <div class="auth-fallback-box">
      <p>${escapeHtml(message)}</p>
      <a class="btn btn-crimson btn-sm" href="${escapeHtml(standaloneUrl.toString())}" target="_blank" rel="noopener noreferrer">
        Open in Browser to Sign In
      </a>
    </div>`;
  containerEl.classList.remove('hidden');
  containerEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
}

async function promptGoogleSignIn(fallbackEl = null) {
  if (isEmbeddedPreview() && fallbackEl) {
    showEmbeddedAuthFallback(
      fallbackEl,
      'Sign-in popups are restricted in embedded previews. Open the boutique in a browser tab to sign in with Google.'
    );
  }
  try {
    const firebaseUser = await signInWithGoogle();
    if (!firebaseUser) return null;
    const synced = await apiRequest('/api/auth/sync', { method: 'POST', auth: true });
    state.user = synced.user;
    renderAuthHeader();
    showToast(`Signed in as ${state.user.displayName}`);
    return state.user;
  } catch (err) {
    const code = err?.code || '';
    if (
      fallbackEl &&
      ['auth/popup-blocked', 'auth/popup-closed-by-user', 'auth/cancelled-popup-request', 'auth/unauthorized-domain'].includes(code)
    ) {
      showEmbeddedAuthFallback(
        fallbackEl,
        'Google Sign-In could not complete in this window. Open the storefront directly in a browser tab to sign in.'
      );
    } else {
      showToast(err?.message || 'Sign-in cancelled');
    }
    return null;
  }
}

function renderAuthHeader() {
  const btnAccount = document.getElementById('btn-account');
  const btnInventory = document.getElementById('btn-open-inventory');
  const btnMyOrders = document.getElementById('btn-open-orders');
  const btnSignOut = document.getElementById('btn-sign-out');

  if (state.user) {
    const firstName = (state.user.displayName || 'Guest').split(' ')[0];
    btnAccount.textContent = state.user.role === 'admin' ? `${firstName} · Admin` : firstName;
    btnAccount.classList.add('signed-in');
    btnMyOrders.classList.remove('hidden');
    btnSignOut.classList.remove('hidden');
    btnInventory.classList.toggle('is-admin', state.user.role === 'admin');
  } else {
    btnAccount.textContent = 'Sign In';
    btnAccount.classList.remove('signed-in');
    btnMyOrders.classList.add('hidden');
    btnSignOut.classList.add('hidden');
    btnInventory.classList.remove('is-admin');
  }
}

async function initProductsStream() {
  // Ensure catalog is seeded via server first
  try {
    const { products } = await apiRequest('/api/products');
    if (Array.isArray(products) && products.length > 0) {
      state.products = sortProductsBase(products);
      renderCatalog();
      renderAdvisor();
    }
  } catch (err) {
    console.error('Initial catalog hydration warning:', err);
  }

  // Subscribe to real-time stock updates from Firestore
  unsubProducts?.();
  unsubProducts = onSnapshot(
    collection(db, 'products'),
    (snap) => {
      if (snap.empty) return;
      state.products = sortProductsBase(snap.docs.map((d) => d.data()));
      renderCatalog();
      renderAdvisor();
      if (!document.getElementById('quickview-modal').classList.contains('hidden')) {
        renderQuickView();
      }
    },
    (err) => {
      if (String(err?.message || '').includes('Missing or insufficient permissions')) {
        handleFirestoreError(err, OperationType.LIST, 'products');
      } else {
        console.warn('Products realtime listener warning:', err);
      }
    }
  );
}

function sortProductsBase(list) {
  const order = ['fte', 'skinpower-cream', 'genoptics-serum', 'intro-kit', 'ft-serum', 'skinpower-eye', 'ft-mask', 'lxp-cream'];
  return list
    .filter((p) => p.active !== false)
    .sort((a, b) => {
      const ia = order.indexOf(a.id);
      const ib = order.indexOf(b.id);
      if (ia !== -1 && ib !== -1) return ia - ib;
      if (ia !== -1) return -1;
      if (ib !== -1) return 1;
      return String(a.name).localeCompare(String(b.name));
    });
}

function attachAuthListener() {
  onAuthStateChanged(auth, async (firebaseUser) => {
    unsubOrders?.();
    unsubOrders = null;

    if (!firebaseUser) {
      state.user = null;
      state.myOrders = [];
      renderAuthHeader();
      return;
    }

    try {
      const synced = await apiRequest('/api/auth/sync', { method: 'POST', auth: true });
      state.user = synced.user;
      renderAuthHeader();

      // Attach owner-scoped orders listener ONLY after auth resolves
      const q = query(collection(db, 'orders'), where('ownerId', '==', firebaseUser.uid));
      unsubOrders = onSnapshot(
        q,
        (snap) => {
          state.myOrders = snap.docs
            .map((d) => d.data())
            .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
          if (!document.getElementById('orders-modal').classList.contains('hidden')) {
            renderMyOrders();
          }
        },
        (err) => {
          if (String(err?.message || '').includes('Missing or insufficient permissions')) {
            handleFirestoreError(err, OperationType.LIST, 'orders');
          }
        }
      );
    } catch (err) {
      console.error('Auth sync error:', err);
    }
  });
}

// ==================== CATALOG RENDERING ====================

function getFilteredProducts() {
  let list = state.products.slice();

  if (state.category !== 'all') {
    list = list.filter((p) => p.category === state.category);
  }

  if (state.search.trim()) {
    const q = state.search.trim().toLowerCase();
    list = list.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        p.subtitle.toLowerCase().includes(q) ||
        p.collection.toLowerCase().includes(q) ||
        p.description.toLowerCase().includes(q)
    );
  }

  if (state.sort === 'rating') {
    list.sort((a, b) => b.rating - a.rating || b.reviews - a.reviews);
  } else if (state.sort === 'price-asc') {
    list.sort((a, b) => a.variants[0].priceUsd - b.variants[0].priceUsd);
  } else if (state.sort === 'price-desc') {
    list.sort((a, b) => b.variants[0].priceUsd - a.variants[0].priceUsd);
  }

  return list;
}

function renderCatalog() {
  const grid = document.getElementById('product-grid');
  const meta = document.getElementById('results-meta');
  const items = getFilteredProducts();

  meta.textContent =
    items.length === 1
      ? 'Showing 1 curated icon with live vault availability'
      : `Showing ${items.length} curated skincare icons with live vault availability`;

  if (items.length === 0) {
    grid.innerHTML = `
      <div style="grid-column: 1 / -1; text-align: center; padding: 48px 16px; color: var(--ink-muted);">
        No products matched "${escapeHtml(state.search)}". Try clearing your search or selecting All Icons.
      </div>`;
    return;
  }

  grid.innerHTML = items
    .map((p) => {
      const baseVar = p.variants[0];
      const totalStock = (p.variants || []).reduce((s, v) => s + Number(v.stock || 0), 0);
      const stockInfo = stockBadge(baseVar);
      const sizeLabel = p.variants.length > 1 ? `${p.variants.length} sizes` : baseVar.size;
      const tagClass = p.badgeTone === 'gold' ? 'card-tag tag-gold' : 'card-tag';
      const disabled = baseVar.stock <= 0;

      return `
        <article class="product-card" data-product-id="${escapeHtml(p.id)}">
          <div class="card-media" data-action="quickview" data-id="${escapeHtml(p.id)}">
            <img src="${escapeHtml(p.image)}" alt="${escapeHtml(p.name)}" loading="lazy" />
            <span class="${tagClass}">${escapeHtml(p.badge)}</span>
            <span class="card-stock-pill ${stockInfo.cls}">
              ${totalStock === 0 ? 'Out of Stock' : stockInfo.label}
            </span>
            <button type="button" class="card-quickview" data-action="quickview" data-id="${escapeHtml(p.id)}">
              Quick View
            </button>
          </div>
          <div class="card-body">
            <p class="card-collection">${escapeHtml(p.collection)}</p>
            <h3 class="card-title" data-action="quickview" data-id="${escapeHtml(p.id)}">${escapeHtml(p.name)}</h3>
            <p class="card-subtitle">${escapeHtml(p.subtitle)}</p>
            <div class="card-rating">
              <span class="card-stars" aria-hidden="true">${renderStars(p.rating)}</span>
              <strong>${Number(p.rating).toFixed(1)}</strong> (${Number(p.reviews).toLocaleString()})
            </div>
            <div class="card-price-row">
              <span class="card-price">${formatPrice(baseVar.priceUsd)}</span>
              <span class="card-size-hint">${escapeHtml(sizeLabel)}</span>
            </div>
            <button
              type="button"
              class="btn btn-outline-dark btn-sm btn-full"
              data-action="add"
              data-id="${escapeHtml(p.id)}"
              ${disabled ? 'disabled' : ''}
            >
              ${disabled ? 'Out of Stock' : 'Add to Bag'}
            </button>
          </div>
        </article>`;
    })
    .join('');

  const lxp = state.products.find((p) => p.id === 'lxp-cream');
  if (lxp && lxp.variants[1]) {
    document.getElementById('lxp-price-inline').textContent = formatPrice(lxp.variants[1].priceUsd);
  }
}

// ==================== QUICK-VIEW MODAL ====================

function openQuickView(productId) {
  const product = state.products.find((p) => p.id === productId);
  if (!product) return;
  state.quickView = { productId, variantIdx: 0 };
  renderQuickView();
  document.getElementById('quickview-modal').classList.remove('hidden');
}

function closeQuickView() {
  document.getElementById('quickview-modal').classList.add('hidden');
}

function renderQuickView() {
  const product = state.products.find((p) => p.id === state.quickView.productId);
  if (!product) return;
  const variant = product.variants[state.quickView.variantIdx] || product.variants[0];
  const stInfo = stockBadge(variant);

  const img = document.getElementById('qv-img');
  img.src = product.image;
  img.alt = product.name;

  document.getElementById('qv-badge').textContent = `${product.collection} • ${product.badge}`;
  document.getElementById('qv-title').textContent = product.name;
  document.getElementById('qv-subtitle').textContent = product.subtitle;
  document.getElementById('qv-rating').innerHTML = `<span class="card-stars">${renderStars(
    product.rating
  )}</span> <strong>${Number(product.rating).toFixed(1)}</strong> · ${Number(
    product.reviews
  ).toLocaleString()} verified reviews · <span class="inline-stock ${stInfo.cls}">${stInfo.label}</span>`;
  document.getElementById('qv-price').textContent = formatPrice(variant.priceUsd);
  document.getElementById('qv-desc').textContent = product.description;

  const sizesEl = document.getElementById('qv-size-options');
  sizesEl.innerHTML = product.variants
    .map(
      (v, idx) => `
      <button type="button" class="size-btn ${idx === state.quickView.variantIdx ? 'active' : ''}" data-variant-idx="${idx}">
        ${escapeHtml(v.size)} — ${formatPrice(v.priceUsd)} (${v.stock > 0 ? `${v.stock} avail.` : 'Sold out'})
      </button>`
    )
    .join('');

  document.getElementById('qv-highlights').innerHTML = (product.highlights || [])
    .map((h) => `<span>✦ ${escapeHtml(h)}</span>`)
    .join('');

  const addBtn = document.getElementById('btn-qv-add');
  addBtn.disabled = variant.stock <= 0;
  addBtn.textContent = variant.stock <= 0 ? 'Currently Out of Stock' : 'Add to Shopping Bag';
}

// ==================== MAGIC SKIN ADVISOR ====================

function computeAdvisorRitual() {
  const { goal, skinType, experience } = state.advisor;
  const byId = (id) => state.products.find((p) => p.id === id) || state.products[0];

  if (!state.products.length) return { headline: 'Loading Ritual...', summary: '', picks: [] };

  let headline = 'The Crystal Clarity Ritual';
  let summary =
    'A balanced three-step Japanese routine centered on pure PITERA™ to elevate hydration and glass-skin translucency.';
  let picks = [
    { step: 'Step 01 · Essence', product: byId('fte'), variantIdx: experience === 'first' ? 0 : 1 },
    { step: 'Step 02 · Serum', product: byId('ft-serum'), variantIdx: 0 },
    { step: 'Step 03 · Seal', product: byId('skinpower-cream'), variantIdx: 0 },
  ];

  if (goal === 'brightening') {
    headline = 'The Aura-Bright Luminance Ritual';
    summary =
      'Targets stubborn dullness and uneven tone by layering PITERA™ Essence with SK-II’s #1 GenOptics brightening serum.';
    picks = [
      { step: 'Step 01 · Essence', product: byId('fte'), variantIdx: experience === 'first' ? 0 : 1 },
      { step: 'Step 02 · Brighten', product: byId('genoptics-serum'), variantIdx: 0 },
      { step: 'Step 03 · Seal', product: byId('skinpower-cream'), variantIdx: 0 },
    ];
  } else if (goal === 'firmness') {
    headline = 'The SKINPOWER Youthful Bounce Ritual';
    summary =
      'Energizes skin’s moisture barrier, softens fine lines, and visibly lifts delicate contours morning and night.';
    picks = [
      { step: 'Step 01 · Essence', product: byId('fte'), variantIdx: 0 },
      { step: 'Step 02 · Eye Care', product: byId('skinpower-eye'), variantIdx: 0 },
      { step: 'Step 03 · Plump', product: byId('skinpower-cream'), variantIdx: skinType === 'dry' ? 1 : 0 },
    ];
  } else if (goal === 'luxury') {
    headline = 'The LXP Haute Revival Ritual';
    summary =
      'Our most opulent Shiga-crafted regimen featuring the highest concentration of PITERA™ and Golden Silk Essence.';
    picks = [
      { step: 'Step 01 · Essence', product: byId('fte'), variantIdx: 2 },
      { step: 'Step 02 · Mask', product: byId('ft-mask'), variantIdx: 1 },
      { step: 'Step 03 · Haute Cream', product: byId('lxp-cream'), variantIdx: 1 },
    ];
  } else if (experience === 'first') {
    headline = 'The First Experience Discovery Ritual';
    summary =
      'Everything you need to begin your journey to Crystal Clear Skin, paired with targeted brightening and eye care.';
    picks = [
      { step: 'Step 01 · Intro Kit', product: byId('intro-kit'), variantIdx: 0 },
      { step: 'Step 02 · Brighten', product: byId('genoptics-serum'), variantIdx: 0 },
      { step: 'Step 03 · Intensive Mask', product: byId('ft-mask'), variantIdx: 0 },
    ];
  }

  return { headline, summary, picks: picks.filter((p) => p.product) };
}

function renderAdvisor() {
  const { headline, summary, picks } = computeAdvisorRitual();
  document.getElementById('advisor-headline').textContent = headline;
  document.getElementById('advisor-summary').textContent = summary;

  let totalUsd = 0;
  document.getElementById('advisor-products').innerHTML = picks
    .map(({ step, product, variantIdx }) => {
      const v = product.variants[variantIdx] || product.variants[0];
      totalUsd += Number(v.priceUsd || 0);
      return `
        <div class="advisor-prod-row">
          <img src="${escapeHtml(product.image)}" alt="${escapeHtml(product.name)}" />
          <div class="advisor-prod-info">
            <div class="advisor-prod-step">${escapeHtml(step)} · ${escapeHtml(v.size)}</div>
            <div class="advisor-prod-name">${escapeHtml(product.name)}</div>
          </div>
          <span class="advisor-prod-price">${formatPrice(v.priceUsd)}</span>
        </div>`;
    })
    .join('');

  document.getElementById('advisor-total-price').textContent = formatPrice(totalUsd);
}

// ==================== SHOPPING BAG ====================

function addToBag(productId, variantIdx = 0, silent = false) {
  const product = state.products.find((p) => p.id === productId);
  if (!product) return;
  const variant = product.variants[variantIdx] || product.variants[0];
  if (!variant || variant.stock <= 0) {
    showToast(`${product.name} (${variant?.size || ''}) is currently out of stock`);
    return;
  }

  const existing = state.bag.find((item) => item.sku === variant.sku);
  if (existing) {
    if (existing.qty >= variant.stock) {
      showToast(`Only ${variant.stock} available in vault for ${product.name} (${variant.size})`);
      return;
    }
    existing.qty += 1;
  } else {
    state.bag.push({
      sku: variant.sku,
      productId: product.id,
      name: product.name,
      size: variant.size,
      priceUsd: Number(variant.priceUsd),
      image: product.image,
      qty: 1,
    });
  }

  renderBag();
  if (!silent) {
    showToast(`Added ${product.name} (${variant.size}) to your bag`);
  }
}

function updateBagQty(sku, delta) {
  const item = state.bag.find((i) => i.sku === sku);
  if (!item) return;
  if (delta > 0) {
    const product = state.products.find((p) => p.id === item.productId);
    const variant = product?.variants?.find((v) => v.sku === sku);
    if (variant && item.qty >= variant.stock) {
      showToast(`Vault limit reached (${variant.stock} available)`);
      return;
    }
  }
  item.qty += delta;
  if (item.qty <= 0) {
    state.bag = state.bag.filter((i) => i.sku !== sku);
  }
  renderBag();
}

function removeFromBag(sku) {
  state.bag = state.bag.filter((i) => i.sku !== sku);
  renderBag();
}

function getBagSubtotalUsd() {
  return state.bag.reduce((sum, item) => sum + item.priceUsd * item.qty, 0);
}

function renderBag() {
  const count = state.bag.reduce((sum, item) => sum + item.qty, 0);
  const subtotalUsd = getBagSubtotalUsd();

  document.getElementById('bag-count').textContent = String(count);
  document.getElementById('bag-subtotal').textContent = formatPrice(subtotalUsd);

  const pct = Math.min(100, (subtotalUsd / FREE_GIFT_THRESHOLD_USD) * 100);
  document.getElementById('gift-progress-fill').style.width = `${pct}%`;

  const giftText = document.getElementById('gift-progress-text');
  if (subtotalUsd >= FREE_GIFT_THRESHOLD_USD) {
    giftText.textContent = '✦ Unlocked: Complimentary Deluxe PITERA™ Travel Trio included!';
  } else {
    const remaining = FREE_GIFT_THRESHOLD_USD - subtotalUsd;
    giftText.textContent = `Add ${formatPrice(remaining)} more to unlock a complimentary PITERA™ Travel Trio.`;
  }

  const container = document.getElementById('bag-items');
  const footer = document.getElementById('bag-footer');

  if (state.bag.length === 0) {
    container.innerHTML = `
      <div class="bag-empty">
        <p>Your shopping bag is currently empty.</p>
        <p style="margin-top:8px;font-size:0.84rem;">Explore our iconic PITERA™ essentials or try the Magic Skin Advisor.</p>
      </div>`;
    footer.classList.add('hidden');
    return;
  }

  footer.classList.remove('hidden');
  container.innerHTML = state.bag
    .map(
      (item) => `
      <div class="bag-item">
        <img src="${escapeHtml(item.image)}" alt="${escapeHtml(item.name)}" />
        <div class="bag-item-body">
          <div class="bag-item-title">${escapeHtml(item.name)}</div>
          <div class="bag-item-meta">${escapeHtml(item.size)} · ${escapeHtml(item.sku)} · ${formatPrice(item.priceUsd)}</div>
          <div class="bag-item-controls">
            <div class="qty-box">
              <button type="button" class="qty-btn" data-bag-dec="${escapeHtml(item.sku)}" aria-label="Decrease quantity">−</button>
              <span class="qty-val">${item.qty}</span>
              <button type="button" class="qty-btn" data-bag-inc="${escapeHtml(item.sku)}" aria-label="Increase quantity">+</button>
            </div>
            <button type="button" class="remove-btn" data-bag-remove="${escapeHtml(item.sku)}">Remove</button>
          </div>
        </div>
      </div>`
    )
    .join('');
}

function openBag() {
  renderBag();
  document.getElementById('bag-drawer').classList.remove('hidden');
}

function closeBag() {
  document.getElementById('bag-drawer').classList.add('hidden');
}

// ==================== PAYMENT GATEWAY MODAL ====================

function showPaymentError(message, focusEl = null) {
  const errEl = document.getElementById('payment-error');
  errEl.textContent = message;
  errEl.classList.remove('hidden');
  errEl.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  if (focusEl && typeof focusEl.focus === 'function') {
    focusEl.focus({ preventScroll: true });
  }
  showToast(message);
}

function openPaymentModal() {
  if (state.bag.length === 0) {
    showToast('Add a skincare creation to your bag first');
    return;
  }
  closeBag();

  const modalEl = document.getElementById('payment-modal');
  const cardEl = modalEl.querySelector('.payment-card');
  const errEl = document.getElementById('payment-error');
  const submitBtn = document.getElementById('btn-pay-submit');
  errEl.classList.add('hidden');
  document.getElementById('payment-auth-fallback').classList.add('hidden');
  submitBtn.disabled = false;

  if (state.user) {
    const nameInput = document.getElementById('ship-name');
    if (!nameInput.value) nameInput.value = state.user.displayName || '';
    const cardHolderInput = document.getElementById('pay-card-holder');
    if (!cardHolderInput.value) cardHolderInput.value = state.user.displayName || '';
  }

  renderPaymentSummary();
  modalEl.classList.remove('hidden');
  if (cardEl) cardEl.scrollTop = 0;
}

function closePaymentModal() {
  document.getElementById('payment-modal').classList.add('hidden');
}

function renderPaymentSummary() {
  const subtotalUsd = getBagSubtotalUsd();
  const giftWrap = document.getElementById('giftwrap-checkbox').checked;
  const listEl = document.getElementById('pay-summary-items');

  listEl.innerHTML = state.bag
    .map(
      (i) => `
      <div class="pay-summary-item">
        <span>${escapeHtml(i.name)} (${escapeHtml(i.size)}) × ${i.qty}</span>
        <strong>${formatPrice(i.priceUsd * i.qty)}</strong>
      </div>`
    )
    .join('');

  document.getElementById('pay-giftwrap-row').classList.toggle('hidden', !giftWrap);
  document.getElementById('pay-summary-total').textContent = formatPrice(subtotalUsd);
  document.getElementById('btn-pay-submit').textContent = state.user
    ? `Authorize & Pay ${formatPrice(subtotalUsd)}`
    : `Sign in with Google & Pay ${formatPrice(subtotalUsd)}`;
}

function selectPaymentGateway(gateway) {
  state.paymentGateway = gateway;
  document.querySelectorAll('.gw-tab').forEach((t) => t.classList.toggle('active', t.dataset.gateway === gateway));
  document.getElementById('gw-card-fields').classList.toggle('hidden', gateway !== 'sandbox-card');
  document.getElementById('gw-wallet-fields').classList.toggle('hidden', gateway === 'sandbox-card');
  const walletLabel = gateway === 'sandbox-gcash' ? 'GCash' : 'Maya';
  document.getElementById('wallet-provider-label').textContent = `${walletLabel} Mobile Number (Philippines)`;
  document.getElementById('payment-error').classList.add('hidden');
}

async function handlePaymentSubmit(e) {
  e.preventDefault();
  const errEl = document.getElementById('payment-error');
  const fallbackEl = document.getElementById('payment-auth-fallback');
  const submitBtn = document.getElementById('btn-pay-submit');
  errEl.classList.add('hidden');
  fallbackEl.classList.add('hidden');

  if (state.bag.length === 0) {
    showPaymentError('Your shopping bag is empty. Please add an item first.');
    return;
  }

  // Ensure Firebase Auth is initialized before checking currentUser
  try {
    await initFirebase();
  } catch (err) {
    showPaymentError(err.message || 'Unable to connect to checkout service. Please refresh and try again.');
    return;
  }

  // Deferred Google Sign-In on first purchase if visitor is not yet signed in
  if (!auth?.currentUser) {
    submitBtn.disabled = true;
    submitBtn.textContent = 'Opening Google Sign-In...';
    const signedIn = await promptGoogleSignIn(fallbackEl);
    submitBtn.disabled = false;
    renderPaymentSummary();
    if (!signedIn) {
      if (fallbackEl.classList.contains('hidden')) {
        showPaymentError('Please sign in with Google to complete your payment.');
      }
      return;
    }
    const nameInput = document.getElementById('ship-name');
    if (!nameInput.value && state.user?.displayName) {
      nameInput.value = state.user.displayName;
    }
    const cardHolderInput = document.getElementById('pay-card-holder');
    if (!cardHolderInput.value && state.user?.displayName) {
      cardHolderInput.value = state.user.displayName;
    }
  }

  const shipNameEl = document.getElementById('ship-name');
  const shipStreetEl = document.getElementById('ship-street');
  const shipCityEl = document.getElementById('ship-city');
  const shipCountryEl = document.getElementById('ship-country');

  const shippingAddress = {
    fullName: shipNameEl.value.trim(),
    phone: document.getElementById('ship-phone').value.trim(),
    street: shipStreetEl.value.trim(),
    city: shipCityEl.value.trim(),
    country: shipCountryEl.value.trim() || 'Philippines',
  };

  if (!shippingAddress.fullName) {
    showPaymentError('Please enter your full name for delivery.', shipNameEl);
    return;
  }
  if (!shippingAddress.street) {
    showPaymentError('Please enter your delivery street address.', shipStreetEl);
    return;
  }
  if (!shippingAddress.city) {
    showPaymentError('Please enter your delivery city.', shipCityEl);
    return;
  }

  let payment;
  if (state.paymentGateway === 'sandbox-card') {
    const holderEl = document.getElementById('pay-card-holder');
    const numEl = document.getElementById('pay-card-number');
    const expEl = document.getElementById('pay-card-expiry');
    const cvvEl = document.getElementById('pay-card-cvv');

    payment = {
      gateway: 'sandbox-card',
      cardHolder: holderEl.value.trim(),
      cardNumber: numEl.value.trim(),
      expiry: expEl.value.trim(),
      cvv: cvvEl.value.trim(),
    };

    if (payment.cardHolder.length < 2) {
      showPaymentError('Please enter the name on the card, or click "Fill Sandbox Test Card".', holderEl);
      return;
    }
    if (payment.cardNumber.replace(/\D/g, '').length < 13) {
      showPaymentError('Please enter a valid card number, or click "Fill Sandbox Test Card".', numEl);
      return;
    }
    if (!/^\d{2}\s*\/\s*\d{2}$/.test(payment.expiry)) {
      showPaymentError('Please enter the expiry date in MM/YY format.', expEl);
      return;
    }
    if (payment.cvv.replace(/\D/g, '').length < 3) {
      showPaymentError('Please enter a valid 3 or 4 digit CVV.', cvvEl);
      return;
    }
  } else {
    const mobileEl = document.getElementById('pay-wallet-mobile');
    const walletName = state.paymentGateway === 'sandbox-gcash' ? 'GCash' : 'Maya';
    payment = {
      gateway: state.paymentGateway,
      walletMobile: mobileEl.value.trim(),
    };
    const digits = payment.walletMobile.replace(/\D/g, '');
    if (!/^(09\d{9}|639\d{9})$/.test(digits)) {
      showPaymentError(`Enter a valid 11-digit ${walletName} mobile number (e.g. 09171234567).`, mobileEl);
      return;
    }
  }

  submitBtn.disabled = true;
  submitBtn.textContent = 'Authorizing Payment & Reserving Stock...';

  try {
    const { order } = await apiRequest('/api/checkout', {
      method: 'POST',
      auth: true,
      body: {
        items: state.bag.map((i) => ({
          productId: i.productId,
          sku: i.sku,
          size: i.size,
          qty: i.qty,
        })),
        shippingAddress,
        payment,
        currency: state.currency,
        giftWrap: document.getElementById('giftwrap-checkbox').checked,
      },
    });

    state.bag = [];
    renderBag();
    closePaymentModal();

    document.getElementById('checkout-order-num').textContent = `Order ${order.orderNumber} · ${order.payment.transactionId}`;
    document.getElementById('checkout-summary').textContent = `Payment authorized via ${order.payment.methodLabel} (${formatPrice(
      order.subtotalUsd
    )}). Your items have been deducted from live boutique inventory and queued for dispatch to ${order.shippingAddress.city}.`;
    document.getElementById('checkout-modal').classList.remove('hidden');
  } catch (err) {
    showPaymentError(err.message || 'Payment authorization failed.');
  } finally {
    submitBtn.disabled = false;
    renderPaymentSummary();
  }
}

// ==================== MY ORDERS MODAL ====================

function openMyOrders() {
  renderMyOrders();
  document.getElementById('orders-modal').classList.remove('hidden');
}

function renderMyOrders() {
  const listEl = document.getElementById('my-orders-list');
  if (!state.myOrders.length) {
    listEl.innerHTML = `<p class="empty-state">No boutique orders recorded yet. Your completed checkouts will appear here in real time.</p>`;
    return;
  }

  listEl.innerHTML = state.myOrders
    .map(
      (o) => `
      <div class="order-card">
        <div class="order-card-head">
          <div>
            <strong>${escapeHtml(o.orderNumber)}</strong>
            <span class="order-meta">${formatDate(o.createdAt)} · ${escapeHtml(o.payment?.methodLabel || '')}</span>
          </div>
          <span class="status-badge status-${escapeHtml(o.fulfillmentStatus)}">${escapeHtml(o.fulfillmentStatus)}</span>
        </div>
        <div class="order-card-items">
          ${(o.items || [])
            .map((it) => `<span>${escapeHtml(it.name)} (${escapeHtml(it.size)}) × ${it.qty}</span>`)
            .join('')}
        </div>
        <div class="order-card-foot">
          <span class="tx-code">Ref: ${escapeHtml(o.payment?.transactionId || '—')}</span>
          <strong>${formatPrice(o.subtotalUsd)}</strong>
        </div>
      </div>`
    )
    .join('');
}

// ==================== INVENTORY & ORDERS ADMIN CONSOLE ====================

async function openInventoryConsole() {
  document.getElementById('inventory-modal').classList.remove('hidden');
  const gateEl = document.getElementById('inventory-auth-gate');
  const bodyEl = document.getElementById('inventory-console-body');
  const fallbackEl = document.getElementById('inventory-auth-fallback');
  fallbackEl.classList.add('hidden');

  if (!auth.currentUser) {
    gateEl.classList.remove('hidden');
    bodyEl.classList.add('hidden');
    document.getElementById('inventory-gate-msg').textContent =
      'Sign in with your Google store administrator account to manage live SKU inventory, pricing, restocks, and payment refunds.';
    return;
  }

  if (state.user?.role !== 'admin') {
    gateEl.classList.remove('hidden');
    bodyEl.classList.add('hidden');
    document.getElementById('inventory-gate-msg').textContent = `Signed in as ${state.user?.email || ''}. Store Administrator privileges are required to modify vault inventory.`;
    return;
  }

  gateEl.classList.add('hidden');
  bodyEl.classList.remove('hidden');
  await refreshAdminOverview();
}

async function refreshAdminOverview() {
  const statusEl = document.getElementById('admin-status-note');
  statusEl.textContent = 'Syncing live vault inventory...';
  try {
    state.adminData = await apiRequest('/api/admin/overview', { auth: true });
    statusEl.textContent = `Live Vault · Updated ${new Date().toLocaleTimeString()}`;
    renderAdminConsole();
  } catch (err) {
    statusEl.textContent = err.message || 'Unable to load inventory overview';
    showToast(err.message || 'Failed to load inventory');
  }
}

function renderAdminConsole() {
  const data = state.adminData;
  if (!data) return;

  // KPIs
  document.getElementById('kpi-revenue').textContent = formatPrice(data.kpis.paidRevenueUsd);
  document.getElementById('kpi-orders').textContent = String(data.kpis.totalOrders);
  document.getElementById('kpi-units').textContent = String(data.kpis.totalUnits);
  document.getElementById('kpi-low').textContent = `${data.kpis.lowStockCount + data.kpis.outOfStockCount}`;

  // Tabs visibility
  document.querySelectorAll('.admin-tab').forEach((t) => t.classList.toggle('active', t.dataset.adminTab === state.adminTab));
  document.getElementById('admin-pane-inventory').classList.toggle('hidden', state.adminTab !== 'inventory');
  document.getElementById('admin-pane-orders').classList.toggle('hidden', state.adminTab !== 'orders');
  document.getElementById('admin-pane-logs').classList.toggle('hidden', state.adminTab !== 'logs');

  // Pane 1: SKU Inventory Table
  const invTbody = document.getElementById('admin-inventory-tbody');
  const rows = [];
  for (const p of sortProductsBase(data.products || [])) {
    for (const v of p.variants || []) {
      const badge = stockBadge(v);
      rows.push(`
        <tr>
          <td>
            <div class="inv-prod-cell">
              <img src="${escapeHtml(p.image)}" alt="${escapeHtml(p.name)}" />
              <div>
                <strong>${escapeHtml(p.name)}</strong>
                <span class="inv-sku">${escapeHtml(v.sku)} · ${escapeHtml(v.size)}</span>
              </div>
            </div>
          </td>
          <td><span class="stock-pill ${badge.cls}">${badge.label}</span></td>
          <td>
            <input type="number" class="inv-input" min="0" max="9999" value="${Number(v.stock)}" data-field="stock" data-pid="${escapeHtml(p.id)}" data-sku="${escapeHtml(v.sku)}" aria-label="Stock for ${escapeHtml(v.sku)}" />
          </td>
          <td>
            <input type="number" class="inv-input inv-input-sm" min="1" step="1" value="${Number(v.priceUsd)}" data-field="priceUsd" data-pid="${escapeHtml(p.id)}" data-sku="${escapeHtml(v.sku)}" aria-label="USD Price for ${escapeHtml(v.sku)}" />
          </td>
          <td>
            <input type="number" class="inv-input inv-input-sm" min="0" max="500" value="${Number(v.lowStockThreshold ?? 4)}" data-field="lowStockThreshold" data-pid="${escapeHtml(p.id)}" data-sku="${escapeHtml(v.sku)}" aria-label="Low stock alert threshold" />
          </td>
          <td>
            <div class="inv-actions">
              <button type="button" class="btn btn-outline-dark btn-xs" data-inv-restock="${escapeHtml(p.id)}::${escapeHtml(v.sku)}">+10</button>
              <button type="button" class="btn btn-crimson btn-xs" data-inv-save="${escapeHtml(p.id)}::${escapeHtml(v.sku)}">Save</button>
            </div>
          </td>
        </tr>`);
    }
  }
  invTbody.innerHTML = rows.join('');

  // Pane 2: Orders & Payments
  const ordersEl = document.getElementById('admin-orders-list');
  if (!data.orders.length) {
    ordersEl.innerHTML = `<p class="empty-state">No customer orders placed yet. Complete a checkout to test live stock deduction and order tracking.</p>`;
  } else {
    ordersEl.innerHTML = data.orders
      .map(
        (o) => `
        <div class="admin-order-row">
          <div class="admin-order-main">
            <div>
              <strong>${escapeHtml(o.orderNumber)}</strong>
              <span class="order-meta">${escapeHtml(o.customerName)} (${escapeHtml(o.customerEmail)}) · ${formatDate(o.createdAt)}</span>
            </div>
            <div class="admin-order-items">
              ${(o.items || []).map((i) => `${escapeHtml(i.sku)} × ${i.qty}`).join(' · ')}
            </div>
            <div class="order-meta">
              Payment: <strong>${escapeHtml(o.payment?.methodLabel || '—')}</strong> · Ref: ${escapeHtml(o.payment?.transactionId || '—')}
            </div>
          </div>
          <div class="admin-order-right">
            <strong class="admin-order-amt">${formatPrice(o.subtotalUsd)}</strong>
            <select class="status-select" data-order-status="${escapeHtml(o.id)}" ${o.fulfillmentStatus === 'refunded' ? 'disabled' : ''}>
              <option value="processing" ${o.fulfillmentStatus === 'processing' ? 'selected' : ''}>Processing</option>
              <option value="shipped" ${o.fulfillmentStatus === 'shipped' ? 'selected' : ''}>Shipped</option>
              <option value="delivered" ${o.fulfillmentStatus === 'delivered' ? 'selected' : ''}>Delivered</option>
              ${o.fulfillmentStatus === 'refunded' ? '<option value="refunded" selected>Refunded</option>' : ''}
            </select>
            ${
              o.payment?.status !== 'refunded'
                ? `<button type="button" class="btn btn-outline-dark btn-xs" data-order-refund="${escapeHtml(o.id)}">Refund &amp; Restock</button>`
                : '<span class="status-badge status-refunded">Refunded</span>'
            }
          </div>
        </div>`
      )
      .join('');
  }

  // Pane 3: Movement Audit Logs
  const logsTbody = document.getElementById('admin-logs-tbody');
  logsTbody.innerHTML = (data.logs || [])
    .map(
      (l) => `
      <tr>
        <td>${formatDate(l.createdAt)}</td>
        <td><span class="log-type log-${escapeHtml(l.type)}">${escapeHtml(l.type)}</span></td>
        <td><strong>${escapeHtml(l.sku)}</strong><br /><span class="inv-sku">${escapeHtml(l.productName || '')}</span></td>
        <td class="${l.delta < 0 ? 'delta-neg' : 'delta-pos'}">${l.delta > 0 ? `+${l.delta}` : l.delta}</td>
        <td>${l.previousStock} → <strong>${l.newStock}</strong></td>
        <td>${escapeHtml(l.reason || '')}<br /><span class="inv-sku">${escapeHtml(l.actorEmail || '')}</span></td>
      </tr>`
    )
    .join('');
}

// ==================== EVENT WIRING ====================

function setCategory(cat) {
  state.category = cat;
  for (const tab of document.querySelectorAll('.filter-tab')) {
    const active = tab.dataset.category === cat;
    tab.classList.toggle('active', active);
    tab.setAttribute('aria-selected', String(active));
  }
  renderCatalog();
}

document.querySelectorAll('[data-filter]').forEach((el) => {
  el.addEventListener('click', () => setCategory(el.dataset.filter));
});

document.getElementById('filter-tabs').addEventListener('click', (e) => {
  const btn = e.target.closest('.filter-tab');
  if (btn) setCategory(btn.dataset.category);
});

document.getElementById('sort-select').addEventListener('change', (e) => {
  state.sort = e.target.value;
  renderCatalog();
});

// Search
const searchDrawer = document.getElementById('search-drawer');
const searchInput = document.getElementById('search-input');
document.getElementById('btn-search-toggle').addEventListener('click', () => {
  searchDrawer.classList.toggle('hidden');
  if (!searchDrawer.classList.contains('hidden')) searchInput.focus();
});
document.getElementById('btn-search-close').addEventListener('click', () => {
  searchDrawer.classList.add('hidden');
  searchInput.value = '';
  state.search = '';
  renderCatalog();
});
searchInput.addEventListener('input', (e) => {
  state.search = e.target.value;
  renderCatalog();
  if (state.search.trim()) {
    document.getElementById('catalog').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
});

// Currency switch
document.getElementById('btn-currency').addEventListener('click', (e) => {
  state.currency = state.currency === 'USD' ? 'PHP' : 'USD';
  e.currentTarget.textContent = state.currency === 'USD' ? 'USD $' : 'PHP ₱';
  renderCatalog();
  renderAdvisor();
  renderBag();
  if (!document.getElementById('quickview-modal').classList.contains('hidden')) renderQuickView();
  if (!document.getElementById('payment-modal').classList.contains('hidden')) renderPaymentSummary();
  if (!document.getElementById('inventory-modal').classList.contains('hidden')) renderAdminConsole();
  showToast(`Prices updated to ${state.currency}`);
});

// Account & Orders & Inventory header buttons
document.getElementById('btn-account').addEventListener('click', async () => {
  if (state.user) {
    openMyOrders();
  } else {
    await promptGoogleSignIn(document.getElementById('header-auth-fallback'));
  }
});

document.getElementById('btn-open-orders').addEventListener('click', openMyOrders);
document.getElementById('btn-open-inventory').addEventListener('click', openInventoryConsole);
document.getElementById('btn-sign-out').addEventListener('click', async () => {
  await signOut(auth);
  document.getElementById('inventory-modal').classList.add('hidden');
  document.getElementById('orders-modal').classList.add('hidden');
  showToast('Signed out');
});

document.getElementById('btn-inventory-signin').addEventListener('click', async () => {
  const u = await promptGoogleSignIn(document.getElementById('inventory-auth-fallback'));
  if (u) await openInventoryConsole();
});

// Hero & LXP CTAs
document.getElementById('btn-hero-shop').addEventListener('click', () => openQuickView('fte'));
document.getElementById('btn-lxp-quickview').addEventListener('click', () => openQuickView('lxp-cream'));
document.getElementById('btn-lxp-add').addEventListener('click', () => {
  addToBag('lxp-cream', 1);
  openBag();
});

// Product grid actions
document.getElementById('product-grid').addEventListener('click', (e) => {
  const actionEl = e.target.closest('[data-action]');
  if (!actionEl) return;
  const { action, id } = actionEl.dataset;
  if (action === 'quickview') openQuickView(id);
  else if (action === 'add') addToBag(id, 0);
});

// Quick View modal
document.getElementById('qv-size-options').addEventListener('click', (e) => {
  const btn = e.target.closest('.size-btn');
  if (!btn) return;
  state.quickView.variantIdx = Number(btn.dataset.variantIdx);
  renderQuickView();
});
document.getElementById('btn-qv-add').addEventListener('click', () => {
  addToBag(state.quickView.productId, state.quickView.variantIdx);
  closeQuickView();
  openBag();
});
document.getElementById('btn-close-qv').addEventListener('click', closeQuickView);
document.getElementById('quickview-modal').addEventListener('click', (e) => {
  if (e.target.id === 'quickview-modal') closeQuickView();
});

// Ritual tabs
document.querySelectorAll('.ritual-tab').forEach((tab) => {
  tab.addEventListener('click', () => {
    const idx = Number(tab.dataset.step);
    document.querySelectorAll('.ritual-tab').forEach((t) => t.classList.toggle('active', t === tab));
    document.getElementById('ritual-step-title').textContent = RITUAL_STEPS[idx].title;
    document.getElementById('ritual-step-copy').textContent = RITUAL_STEPS[idx].copy;
  });
});

// Magic Skin Advisor
document.getElementById('advisor-questions').addEventListener('click', (e) => {
  const btn = e.target.closest('.choice-btn');
  if (!btn) return;
  const row = btn.closest('.choice-row');
  state.advisor[row.dataset.question] = btn.dataset.value;
  row.querySelectorAll('.choice-btn').forEach((b) => b.classList.toggle('active', b === btn));
  renderAdvisor();
});
document.getElementById('btn-add-ritual').addEventListener('click', () => {
  const { picks } = computeAdvisorRitual();
  for (const pick of picks) addToBag(pick.product.id, pick.variantIdx, true);
  showToast('Your personalized 3-step SK-II ritual has been added to bag');
  openBag();
});

// Shopping Bag Drawer
document.getElementById('btn-open-bag').addEventListener('click', openBag);
document.getElementById('btn-close-bag').addEventListener('click', closeBag);
document.getElementById('bag-drawer').addEventListener('click', (e) => {
  if (e.target.id === 'bag-drawer') closeBag();
});
document.getElementById('bag-items').addEventListener('click', (e) => {
  const inc = e.target.closest('[data-bag-inc]');
  const dec = e.target.closest('[data-bag-dec]');
  const rem = e.target.closest('[data-bag-remove]');
  if (inc) updateBagQty(inc.dataset.bagInc, 1);
  else if (dec) updateBagQty(dec.dataset.bagDec, -1);
  else if (rem) removeFromBag(rem.dataset.bagRemove);
});
document.getElementById('btn-checkout').addEventListener('click', openPaymentModal);

// Payment Gateway modal
document.getElementById('btn-close-payment').addEventListener('click', closePaymentModal);
document.getElementById('payment-modal').addEventListener('click', (e) => {
  if (e.target.id === 'payment-modal') closePaymentModal();
});
document.getElementById('gw-tabs').addEventListener('click', (e) => {
  const btn = e.target.closest('.gw-tab');
  if (btn) selectPaymentGateway(btn.dataset.gateway);
});
document.getElementById('btn-fill-test-card').addEventListener('click', () => {
  document.getElementById('pay-card-holder').value = state.user?.displayName || 'Maria Santos';
  document.getElementById('pay-card-number').value = '4242 4242 4242 4242';
  document.getElementById('pay-card-expiry').value = '12/29';
  document.getElementById('pay-card-cvv').value = '888';
  if (!document.getElementById('ship-name').value) {
    document.getElementById('ship-name').value = state.user?.displayName || 'Maria Santos';
  }
  if (!document.getElementById('ship-street').value) {
    document.getElementById('ship-street').value = '88 Ayala Avenue, Makati';
  }
  if (!document.getElementById('ship-city').value) {
    document.getElementById('ship-city').value = 'Metro Manila';
  }
  showToast('Sandbox Visa test card & sample address populated');
});
document.getElementById('pay-card-number').addEventListener('input', (e) => {
  const digits = e.target.value.replace(/\D/g, '').slice(0, 19);
  e.target.value = digits.replace(/(\d{4})(?=\d)/g, '$1 ');
});
document.getElementById('pay-card-expiry').addEventListener('input', (e) => {
  const digits = e.target.value.replace(/\D/g, '').slice(0, 4);
  e.target.value = digits.length > 2 ? `${digits.slice(0, 2)}/${digits.slice(2)}` : digits;
});
document.getElementById('payment-form').addEventListener('submit', handlePaymentSubmit);

// Checkout confirmation & My Orders
document.getElementById('btn-close-checkout').addEventListener('click', () => {
  document.getElementById('checkout-modal').classList.add('hidden');
});
document.getElementById('btn-continue-browsing').addEventListener('click', () => {
  document.getElementById('checkout-modal').classList.add('hidden');
});
document.getElementById('btn-view-my-orders').addEventListener('click', () => {
  document.getElementById('checkout-modal').classList.add('hidden');
  openMyOrders();
});
document.getElementById('btn-close-orders').addEventListener('click', () => {
  document.getElementById('orders-modal').classList.add('hidden');
});

// Inventory Console events
document.getElementById('btn-close-inventory').addEventListener('click', () => {
  document.getElementById('inventory-modal').classList.add('hidden');
});
document.getElementById('btn-refresh-admin').addEventListener('click', refreshAdminOverview);
document.getElementById('admin-tabs').addEventListener('click', (e) => {
  const btn = e.target.closest('.admin-tab');
  if (!btn) return;
  state.adminTab = btn.dataset.adminTab;
  renderAdminConsole();
});

document.getElementById('admin-inventory-tbody').addEventListener('click', async (e) => {
  const restockBtn = e.target.closest('[data-inv-restock]');
  const saveBtn = e.target.closest('[data-inv-save]');

  if (restockBtn) {
    const [productId, sku] = restockBtn.dataset.invRestock.split('::');
    restockBtn.disabled = true;
    try {
      await apiRequest('/api/admin/inventory/adjust', {
        method: 'POST',
        auth: true,
        body: { productId, sku, delta: 10, reason: 'Quick +10 vault restock' },
      });
      showToast(`Restocked +10 units of ${sku}`);
      await refreshAdminOverview();
    } catch (err) {
      showToast(err.message);
    } finally {
      restockBtn.disabled = false;
    }
    return;
  }

  if (saveBtn) {
    const [productId, sku] = saveBtn.dataset.invSave.split('::');
    const row = saveBtn.closest('tr');
    const stock = Number(row.querySelector('[data-field="stock"]').value);
    const priceUsd = Number(row.querySelector('[data-field="priceUsd"]').value);
    const lowStockThreshold = Number(row.querySelector('[data-field="lowStockThreshold"]').value);
    saveBtn.disabled = true;
    try {
      await apiRequest('/api/admin/inventory/adjust', {
        method: 'POST',
        auth: true,
        body: { productId, sku, stock, priceUsd, lowStockThreshold, reason: 'Admin vault adjustment' },
      });
      showToast(`Saved ${sku} (stock: ${stock}, price: $${priceUsd})`);
      await refreshAdminOverview();
    } catch (err) {
      showToast(err.message);
    } finally {
      saveBtn.disabled = false;
    }
  }
});

// Admin: Create new product
document.getElementById('new-product-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const btn = document.getElementById('btn-create-product');
  btn.disabled = true;
  try {
    const body = {
      name: document.getElementById('np-name').value.trim(),
      subtitle: document.getElementById('np-subtitle').value.trim(),
      category: document.getElementById('np-category').value,
      size: document.getElementById('np-size').value.trim(),
      priceUsd: Number(document.getElementById('np-price').value),
      stock: Number(document.getElementById('np-stock').value),
    };
    const { product } = await apiRequest('/api/admin/products', { method: 'POST', auth: true, body });
    e.target.reset();
    showToast(`Added ${product.name} to live catalog`);
    await refreshAdminOverview();
  } catch (err) {
    showToast(err.message);
  } finally {
    btn.disabled = false;
  }
});

// Admin: Order status change & Refund + Restock
document.getElementById('admin-orders-list').addEventListener('change', async (e) => {
  const sel = e.target.closest('[data-order-status]');
  if (!sel) return;
  try {
    await apiRequest(`/api/admin/orders/${sel.dataset.orderStatus}/status`, {
      method: 'PATCH',
      auth: true,
      body: { fulfillmentStatus: sel.value },
    });
    showToast(`Order marked as ${sel.value}`);
    await refreshAdminOverview();
  } catch (err) {
    showToast(err.message);
  }
});

document.getElementById('admin-orders-list').addEventListener('click', async (e) => {
  const btn = e.target.closest('[data-order-refund]');
  if (!btn) return;
  btn.disabled = true;
  try {
    await apiRequest(`/api/admin/orders/${btn.dataset.orderRefund}/refund`, {
      method: 'POST',
      auth: true,
    });
    showToast('Payment refunded and units restored to vault inventory');
    await refreshAdminOverview();
  } catch (err) {
    showToast(err.message);
  } finally {
    btn.disabled = false;
  }
});

// Newsletter
document.getElementById('newsletter-form').addEventListener('submit', (e) => {
  e.preventDefault();
  document.getElementById('newsletter-email').value = '';
  showToast('Welcome to the SK-II Crystal Club — boutique invitations await');
});

window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    closeQuickView();
    closeBag();
    closePaymentModal();
    document.getElementById('checkout-modal').classList.add('hidden');
    document.getElementById('orders-modal').classList.add('hidden');
    document.getElementById('inventory-modal').classList.add('hidden');
  }
});

// Boot
async function boot() {
  renderBag();
  try {
    await initFirebase();
    attachAuthListener();
    await initProductsStream();
  } catch (err) {
    console.error('Storefront boot error:', err);
  }
}

boot();
