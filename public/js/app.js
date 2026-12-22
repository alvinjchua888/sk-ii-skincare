// Interactive Storefront Controller for SK-II Flagship Experience

import { PRODUCTS, RITUAL_STEPS, PHP_RATE } from './data.js';

const BAG_STORAGE_KEY = 'skii_flagship_bag_v1';
const FREE_GIFT_THRESHOLD_USD = 200;

const state = {
  category: 'all',
  sort: 'featured',
  search: '',
  currency: 'USD', // 'USD' | 'PHP'
  bag: loadBag(),
  quickView: { productId: null, variantIdx: 0 },
  advisor: { goal: 'clarity', skinType: 'balanced', experience: 'first' },
};

function loadBag() {
  try {
    const raw = localStorage.getItem(BAG_STORAGE_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

function saveBag() {
  try {
    localStorage.setItem(BAG_STORAGE_KEY, JSON.stringify(state.bag));
  } catch {
    // ignore storage limits
  }
}

function formatPrice(usdAmount) {
  if (state.currency === 'PHP') {
    return `₱${Math.round(usdAmount * PHP_RATE).toLocaleString('en-US')}`;
  }
  return `$${usdAmount.toLocaleString('en-US')}`;
}

function renderStars(rating) {
  const full = Math.round(rating);
  return '★'.repeat(full) + '☆'.repeat(Math.max(0, 5 - full));
}

// ==================== TOAST ====================

let toastTimer = null;
function showToast(msg) {
  const toast = document.getElementById('toast');
  toast.textContent = msg;
  toast.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.add('hidden'), 2800);
}

// ==================== CATALOG RENDERING ====================

function getFilteredProducts() {
  let list = PRODUCTS.slice();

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
    list.sort((a, b) => a.variants[0].price - b.variants[0].price);
  } else if (state.sort === 'price-desc') {
    list.sort((a, b) => b.variants[0].price - a.variants[0].price);
  }

  return list;
}

function renderCatalog() {
  const grid = document.getElementById('product-grid');
  const meta = document.getElementById('results-meta');
  const items = getFilteredProducts();

  meta.textContent =
    items.length === 1
      ? 'Showing 1 curated icon'
      : `Showing ${items.length} curated skincare icons`;

  if (items.length === 0) {
    grid.innerHTML = `
      <div style="grid-column: 1 / -1; text-align: center; padding: 48px 16px; color: var(--ink-muted);">
        No products matched "${state.search}". Try clearing your search or selecting All Icons.
      </div>`;
    return;
  }

  grid.innerHTML = items
    .map((p) => {
      const baseVar = p.variants[0];
      const sizeLabel =
        p.variants.length > 1 ? `${p.variants.length} sizes` : baseVar.size;
      const tagClass = p.badgeTone === 'gold' ? 'card-tag tag-gold' : 'card-tag';
      return `
        <article class="product-card" data-product-id="${p.id}">
          <div class="card-media" data-action="quickview" data-id="${p.id}">
            <img src="${p.image}" alt="${p.name}" loading="lazy" />
            <span class="${tagClass}">${p.badge}</span>
            <button type="button" class="card-quickview" data-action="quickview" data-id="${p.id}">
              Quick View
            </button>
          </div>
          <div class="card-body">
            <p class="card-collection">${p.collection}</p>
            <h3 class="card-title" data-action="quickview" data-id="${p.id}">${p.name}</h3>
            <p class="card-subtitle">${p.subtitle}</p>
            <div class="card-rating">
              <span class="card-stars" aria-hidden="true">${renderStars(p.rating)}</span>
              <strong>${p.rating.toFixed(1)}</strong> (${p.reviews.toLocaleString()})
            </div>
            <div class="card-price-row">
              <span class="card-price">${formatPrice(baseVar.price)}</span>
              <span class="card-size-hint">${sizeLabel}</span>
            </div>
            <button type="button" class="btn btn-outline-dark btn-sm btn-full" data-action="add" data-id="${p.id}">
              Add to Bag
            </button>
          </div>
        </article>`;
    })
    .join('');

  // Keep inline LXP price synced with currency
  const lxp = PRODUCTS.find((p) => p.id === 'lxp-cream');
  if (lxp) {
    document.getElementById('lxp-price-inline').textContent = formatPrice(lxp.variants[1].price);
  }
}

// ==================== QUICK-VIEW MODAL ====================

function openQuickView(productId) {
  const product = PRODUCTS.find((p) => p.id === productId);
  if (!product) return;
  state.quickView = { productId, variantIdx: 0 };
  renderQuickView();
  document.getElementById('quickview-modal').classList.remove('hidden');
}

function closeQuickView() {
  document.getElementById('quickview-modal').classList.add('hidden');
}

function renderQuickView() {
  const product = PRODUCTS.find((p) => p.id === state.quickView.productId);
  if (!product) return;
  const variant = product.variants[state.quickView.variantIdx] || product.variants[0];

  const img = document.getElementById('qv-img');
  img.src = product.image;
  img.alt = product.name;

  document.getElementById('qv-badge').textContent = `${product.collection} • ${product.badge}`;
  document.getElementById('qv-title').textContent = product.name;
  document.getElementById('qv-subtitle').textContent = product.subtitle;
  document.getElementById('qv-rating').innerHTML = `<span class="card-stars">${renderStars(
    product.rating
  )}</span> <strong>${product.rating.toFixed(1)}</strong> · ${product.reviews.toLocaleString()} verified reviews`;
  document.getElementById('qv-price').textContent = formatPrice(variant.price);
  document.getElementById('qv-desc').textContent = product.description;

  const sizesEl = document.getElementById('qv-size-options');
  sizesEl.innerHTML = product.variants
    .map(
      (v, idx) => `
      <button type="button" class="size-btn ${idx === state.quickView.variantIdx ? 'active' : ''}" data-variant-idx="${idx}">
        ${v.size} — ${formatPrice(v.price)}
      </button>`
    )
    .join('');

  document.getElementById('qv-highlights').innerHTML = product.highlights
    .map((h) => `<span>✦ ${h}</span>`)
    .join('');
}

// ==================== MAGIC SKIN ADVISOR ====================

function computeAdvisorRitual() {
  const { goal, skinType, experience } = state.advisor;

  const byId = (id) => PRODUCTS.find((p) => p.id === id);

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

  return { headline, summary, picks };
}

function renderAdvisor() {
  const { headline, summary, picks } = computeAdvisorRitual();
  document.getElementById('advisor-headline').textContent = headline;
  document.getElementById('advisor-summary').textContent = summary;

  let totalUsd = 0;
  document.getElementById('advisor-products').innerHTML = picks
    .map(({ step, product, variantIdx }) => {
      const v = product.variants[variantIdx] || product.variants[0];
      totalUsd += v.price;
      return `
        <div class="advisor-prod-row">
          <img src="${product.image}" alt="${product.name}" />
          <div class="advisor-prod-info">
            <div class="advisor-prod-step">${step} · ${v.size}</div>
            <div class="advisor-prod-name">${product.name}</div>
          </div>
          <span class="advisor-prod-price">${formatPrice(v.price)}</span>
        </div>`;
    })
    .join('');

  document.getElementById('advisor-total-price').textContent = formatPrice(totalUsd);
}

// ==================== SHOPPING BAG ====================

function addToBag(productId, variantIdx = 0, silent = false) {
  const product = PRODUCTS.find((p) => p.id === productId);
  if (!product) return;
  const variant = product.variants[variantIdx] || product.variants[0];
  const key = `${product.id}::${variant.size}`;

  const existing = state.bag.find((item) => item.key === key);
  if (existing) {
    existing.qty += 1;
  } else {
    state.bag.push({
      key,
      productId: product.id,
      name: product.name,
      size: variant.size,
      priceUsd: variant.price,
      image: product.image,
      qty: 1,
    });
  }

  saveBag();
  renderBag();
  if (!silent) {
    showToast(`Added ${product.name} (${variant.size}) to your bag`);
  }
}

function updateBagQty(key, delta) {
  const item = state.bag.find((i) => i.key === key);
  if (!item) return;
  item.qty += delta;
  if (item.qty <= 0) {
    state.bag = state.bag.filter((i) => i.key !== key);
  }
  saveBag();
  renderBag();
}

function removeFromBag(key) {
  state.bag = state.bag.filter((i) => i.key !== key);
  saveBag();
  renderBag();
}

function renderBag() {
  const count = state.bag.reduce((sum, item) => sum + item.qty, 0);
  const subtotalUsd = state.bag.reduce((sum, item) => sum + item.priceUsd * item.qty, 0);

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
        <img src="${item.image}" alt="${item.name}" />
        <div class="bag-item-body">
          <div class="bag-item-title">${item.name}</div>
          <div class="bag-item-meta">${item.size} · ${formatPrice(item.priceUsd)}</div>
          <div class="bag-item-controls">
            <div class="qty-box">
              <button type="button" class="qty-btn" data-bag-dec="${item.key}" aria-label="Decrease quantity">−</button>
              <span class="qty-val">${item.qty}</span>
              <button type="button" class="qty-btn" data-bag-inc="${item.key}" aria-label="Increase quantity">+</button>
            </div>
            <button type="button" class="remove-btn" data-bag-remove="${item.key}">Remove</button>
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

// Navigation & footer filter shortcuts
document.querySelectorAll('[data-filter]').forEach((el) => {
  el.addEventListener('click', () => {
    setCategory(el.dataset.filter);
  });
});

// Filter tabs
document.getElementById('filter-tabs').addEventListener('click', (e) => {
  const btn = e.target.closest('.filter-tab');
  if (!btn) return;
  setCategory(btn.dataset.category);
});

// Sort dropdown
document.getElementById('sort-select').addEventListener('change', (e) => {
  state.sort = e.target.value;
  renderCatalog();
});

// Search toggle & input
const searchDrawer = document.getElementById('search-drawer');
const searchInput = document.getElementById('search-input');

document.getElementById('btn-search-toggle').addEventListener('click', () => {
  searchDrawer.classList.toggle('hidden');
  if (!searchDrawer.classList.contains('hidden')) {
    searchInput.focus();
  }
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

// Currency switch (USD / PHP)
document.getElementById('btn-currency').addEventListener('click', (e) => {
  state.currency = state.currency === 'USD' ? 'PHP' : 'USD';
  e.currentTarget.textContent = state.currency === 'USD' ? 'USD $' : 'PHP ₱';
  renderCatalog();
  renderAdvisor();
  renderBag();
  if (!document.getElementById('quickview-modal').classList.contains('hidden')) {
    renderQuickView();
  }
  showToast(`Prices updated to ${state.currency}`);
});

// Hero & LXP CTA buttons
document.getElementById('btn-hero-shop').addEventListener('click', () => openQuickView('fte'));
document.getElementById('btn-lxp-quickview').addEventListener('click', () => openQuickView('lxp-cream'));
document.getElementById('btn-lxp-add').addEventListener('click', () => {
  addToBag('lxp-cream', 1);
  openBag();
});

// Product grid actions (Quick View / Add to Bag)
document.getElementById('product-grid').addEventListener('click', (e) => {
  const actionEl = e.target.closest('[data-action]');
  if (!actionEl) return;
  const { action, id } = actionEl.dataset;
  if (action === 'quickview') openQuickView(id);
  else if (action === 'add') addToBag(id, 0);
});

// Quick View modal interactions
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

// Ritual 3-step tabs
document.querySelectorAll('.ritual-tab').forEach((tab) => {
  tab.addEventListener('click', () => {
    const idx = Number(tab.dataset.step);
    document.querySelectorAll('.ritual-tab').forEach((t) => t.classList.toggle('active', t === tab));
    document.getElementById('ritual-step-title').textContent = RITUAL_STEPS[idx].title;
    document.getElementById('ritual-step-copy').textContent = RITUAL_STEPS[idx].copy;
  });
});

// Magic Skin Advisor choices
document.getElementById('advisor-questions').addEventListener('click', (e) => {
  const btn = e.target.closest('.choice-btn');
  if (!btn) return;
  const row = btn.closest('.choice-row');
  const q = row.dataset.question;
  state.advisor[q] = btn.dataset.value;
  row.querySelectorAll('.choice-btn').forEach((b) => b.classList.toggle('active', b === btn));
  renderAdvisor();
});

document.getElementById('btn-add-ritual').addEventListener('click', () => {
  const { picks } = computeAdvisorRitual();
  for (const pick of picks) {
    addToBag(pick.product.id, pick.variantIdx, true);
  }
  showToast('Your personalized 3-step SK-II ritual has been added to bag');
  openBag();
});

// Shopping Bag Drawer interactions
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

// Checkout confirmation
document.getElementById('btn-checkout').addEventListener('click', () => {
  const count = state.bag.reduce((sum, i) => sum + i.qty, 0);
  const subtotalUsd = state.bag.reduce((sum, i) => sum + i.priceUsd * i.qty, 0);
  const wrapped = document.getElementById('giftwrap-checkbox').checked;
  const wrapNote = wrapped ? ' with signature crimson lacquer gift wrapping' : '';
  document.getElementById('checkout-summary').textContent = `Your reservation of ${count} SK-II ${
    count === 1 ? 'creation' : 'creations'
  } (${formatPrice(subtotalUsd)})${wrapNote} has been confirmed, complete with 2 deluxe PITERA™ samples.`;

  state.bag = [];
  saveBag();
  renderBag();
  closeBag();
  document.getElementById('checkout-modal').classList.remove('hidden');
});

function closeCheckout() {
  document.getElementById('checkout-modal').classList.add('hidden');
}

document.getElementById('btn-close-checkout').addEventListener('click', closeCheckout);
document.getElementById('btn-continue-browsing').addEventListener('click', closeCheckout);

// Newsletter signup
document.getElementById('newsletter-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const input = document.getElementById('newsletter-email');
  input.value = '';
  showToast('Welcome to the SK-II Crystal Club — boutique invitations await');
});

// Escape key closes overlays
window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    closeQuickView();
    closeBag();
    closeCheckout();
  }
});

// Initial render
renderCatalog();
renderAdvisor();
renderBag();
