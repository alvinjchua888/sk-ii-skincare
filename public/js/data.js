// Curated SK-II Flagship Product Catalog & Ritual Data

export const PHP_RATE = 58; // Display conversion rate for PHP toggle

export const PRODUCTS = [
  {
    id: 'fte',
    name: 'PITERA™ Facial Treatment Essence',
    collection: 'PITERA™ Essentials',
    category: 'pitera',
    subtitle: 'Iconic Anti-Aging Miracle Water',
    badge: 'Top Seller',
    rating: 4.8,
    reviews: 7204,
    image: '/images/product-essence.jpg',
    description:
      'SK-II’s signature bestseller for over 40 years. Formulated with over 90% PITERA™, this lightweight essence absorbs ten surface layers deep to refine texture, elevate radiance, and visibly soften fine lines.',
    highlights: [
      'Over 90% naturally derived PITERA™ bio-ingredient',
      'Rich in 50+ micronutrients matching skin’s Natural Moisturizing Factors',
      'Unchanged iconic formula crafted exclusively in Shiga, Japan',
    ],
    variants: [
      { size: '75 mL', price: 99 },
      { size: '160 mL', price: 185 },
      { size: '230 mL', price: 245 },
    ],
  },
  {
    id: 'skinpower-cream',
    name: 'SKINPOWER Re-New Cream',
    collection: 'SKINPOWER',
    category: 'skinpower',
    subtitle: 'Velvety Anti-Aging Plumping Moisturizer',
    badge: 'Bestseller',
    rating: 4.7,
    reviews: 5990,
    image: '/images/product-cream.jpg',
    description:
      'A rich yet breathable daily moisturizer combining PITERA™ with Kinren and White Peony extracts to replenish bounce, strengthen the moisture barrier, and defend against daily environmental stressors.',
    highlights: [
      'Visibly plumps and firms fatigued skin contours',
      'Locks in 24-hour cushioned hydration without heaviness',
      'Pairs seamlessly over Facial Treatment Essence',
    ],
    variants: [
      { size: '50 g', price: 170 },
      { size: '80 g', price: 240 },
    ],
  },
  {
    id: 'genoptics-serum',
    name: 'GenOptics InfinitAura Serum',
    collection: 'GenOptics',
    category: 'genoptics',
    subtitle: '#1 Brightening & Aura-Boosting Serum',
    badge: '#1 Brightening',
    rating: 4.8,
    reviews: 443,
    image: '/images/product-serum.jpg',
    description:
      'SK-II’s premier illuminating serum powered by PITERA™ and Aura-Bright Complex to diminish the appearance of dullness, uneven tone, and dark spots for lit-from-within clarity.',
    highlights: [
      'Targets dullness, yellow undertones, and visible dark spots',
      'Silky pearlescent drop melts rapidly into skin',
      'Clinically inspired luminance for bare-skin confidence',
    ],
    variants: [
      { size: '30 mL', price: 169 },
      { size: '50 mL', price: 249 },
    ],
  },
  {
    id: 'intro-kit',
    name: 'PITERA™ First Experience Kit',
    collection: 'Gift Sets',
    category: 'sets',
    subtitle: '4-Piece Iconic Crystal Clear Intro Set',
    badge: 'Value Set',
    rating: 4.7,
    reviews: 7136,
    image: '/images/product-kit.jpg',
    description:
      'The ideal introduction to SK-II’s transformative Japanese ritual. Includes Facial Treatment Essence (75 mL), Facial Treatment Clear Lotion, SKINPOWER Re-New Cream, and a moisture-drenched Facial Treatment Mask.',
    highlights: [
      'Four iconic pieces curated in a keepsake red lacquer presentation',
      '$147 total value offered at an introductory privilege',
      'Perfect for first-time explorers or luxury travel',
    ],
    variants: [{ size: '4-Piece Kit', price: 99 }],
  },
  {
    id: 'ft-serum',
    name: 'Facial Treatment Serum',
    collection: 'PITERA™ Essentials',
    category: 'pitera',
    subtitle: 'Concentrated PITERA™ & Boosting Oil Pearls',
    badge: 'New',
    rating: 4.9,
    reviews: 195,
    image: '/images/product-essence.jpg',
    description:
      'A next-generation concentrated treatment uniting pure PITERA™ with suspended Boosting Oil Pearls to lock in supple firmness, glass-skin plumpness, and lasting radiance.',
    highlights: [
      'Dual-phase PITERA™ + botanical oil pearl infusion',
      'Reinforces lipid barrier for immediate luminous glow',
      'Refines pores and smooths dry fine lines',
    ],
    variants: [
      { size: '30 mL', price: 139 },
      { size: '50 mL', price: 198 },
    ],
  },
  {
    id: 'skinpower-eye',
    name: 'SKINPOWER Eye + Line Filler Cream',
    collection: 'SKINPOWER',
    category: 'skinpower',
    subtitle: 'Targeted Youthful Eye Contour Care',
    badge: 'Fan Favorite',
    rating: 4.6,
    reviews: 1995,
    image: '/images/product-cream.jpg',
    description:
      'Cushioning eye cream engineered to energize tired under-eyes, soften fine expression lines, and visibly brighten delicate contours around the eyes.',
    highlights: [
      'Concentrated PITERA™ + Peony Eye Complex',
      'Ultra-gentle silky glide ideal under morning concealer',
      'Leaves eye area rested, lifted, and supple',
    ],
    variants: [{ size: '15 g', price: 145 }],
  },
  {
    id: 'ft-mask',
    name: 'PITERA™ Facial Treatment Mask',
    collection: 'PITERA™ Essentials',
    category: 'sets',
    subtitle: 'Intensive Moisture-Drenched Sheet Mask',
    badge: 'Spa Ritual',
    rating: 4.6,
    reviews: 2188,
    image: '/images/product-kit.jpg',
    description:
      'Each plush cotton sheet mask is saturated with a generous surge of PITERA™ to visibly revitalize parched, dull skin in just 10 minutes before special occasions.',
    highlights: [
      'Instant surge of crystal-clear hydration and glow',
      'Sculpted soft cotton sheet hugs facial contours',
      'Beloved backstage secret before red-carpet events',
    ],
    variants: [
      { size: '1 Sheet', price: 30 },
      { size: '6 Sheets', price: 105 },
      { size: '10 Sheets', price: 145 },
    ],
  },
  {
    id: 'lxp-cream',
    name: 'LXP Ultimate Revival Cream',
    collection: 'LXP Haute Luxury',
    category: 'lxp',
    subtitle: 'Highest Concentration PITERA™ & Golden Silk',
    badge: 'Haute Luxury',
    badgeTone: 'gold',
    rating: 4.9,
    reviews: 312,
    image: '/images/product-lxp.jpg',
    description:
      'The pinnacle of SK-II Japanese craftsmanship. Infused with SK-II’s highest-ever concentration of PITERA™ alongside Hydrolyzed Golden Silk to deliver sublime firmness, sculptural density, and regal radiance.',
    highlights: [
      'Highest concentration of PITERA™ in the SK-II portfolio',
      'Inspired by the Japanese art of Kintsugi',
      'Enveloping cashmere-balm texture crafted in Shiga, Japan',
    ],
    variants: [
      { size: '30 g', price: 295 },
      { size: '50 g', price: 440 },
    ],
  },
];

export const RITUAL_STEPS = [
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
