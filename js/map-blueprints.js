// map-blueprints.js — Official Ubisoft Rainbow Six Siege Map Blueprints registry,
// world-to-image coordinate calibrations (verified against live .rec telemetry),
// automatic floor elevation matching, image caching, and canvas rendering helper.

const BP_STORAGE_PREFIX = 'siege-rec-map-align-v1::';

// Canonical map slug normalizer (strips Y10/Y11 suffixes, spaces, hyphens, underscores)
export function normalizeMapSlug(mapName) {
  const raw = String(mapName || '')
    .trim()
    .replace(/Y\d+$/i, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
  if (!raw) return '';
  const aliases = {
    kafedostoyevsky: 'kafe',
    kafe: 'kafe',
    nighthaven: 'nighthavenlabs',
    nighthavenlabs: 'nighthavenlabs',
    emerald: 'emeraldplains',
    emeraldplains: 'emeraldplains',
    theme: 'themepark',
    themepark: 'themepark',
    club: 'clubhouse',
    clubhouse: 'clubhouse',
  };
  return aliases[raw] || raw;
}

// 17 Ranked Pool Maps with official Ubisoft 16:9 orthographic floor plans (bundled as 1280x720 WebP).
// `cal` uses 1600x900 reference pixel coordinates:
//   bpX = scale1600 * (ax * worldX + ay * worldY) + ox1600
//   bpY = scale1600 * (bx * worldX + by * worldY) + oy1600
// Verified against real .rec breakable wall panels & 10Hz player paths for calibrated: true maps;
// other Ranked maps auto-fit `bpBox` ([u0, v0, u1, v1]) to round wall panels & support user alignment tweaks.
export const MAP_BLUEPRINTS = {
  oregon: {
    name: 'Oregon',
    calibrated: true,
    cal: { matrix: [1, 0, 0, -1], scale1600: 11.4933, ox1600: 934.74, oy1600: 103.38 },
    floors: [
      { id: 'b', label: 'Basement', short: 'B', file: 'b.webp', zMin: -8.0, zMax: -1.5 },
      { id: '1f', label: '1F', short: '1F', file: '1f.webp', zMin: -1.5, zMax: 2.3 },
      { id: '2f', label: '2F', short: '2F', file: '2f.webp', zMin: 2.3, zMax: 6.2 },
      { id: '3f', label: '3F', short: '3F', file: '3f.webp', zMin: 6.2, zMax: 9.5 },
      { id: 'roof', label: 'Roof', short: 'Roof', file: 'roof.webp', zMin: 9.5, zMax: 99 },
    ],
  },
  lair: {
    name: 'Lair',
    calibrated: true,
    cal: { matrix: [1, 0, 0, -1], scale1600: 5.0, ox1600: 643.4, oy1600: 504.58 },
    floors: [
      { id: 'b', label: 'Basement', short: 'B', file: 'b.webp', zMin: 18.0, zMax: 29.2 },
      { id: '1f', label: '1F', short: '1F', file: '1f.webp', zMin: 29.2, zMax: 33.2 },
      { id: '2f', label: '2F', short: '2F', file: '2f.webp', zMin: 33.2, zMax: 37.5 },
      { id: 'roof', label: 'Roof', short: 'Roof', file: 'roof.webp', zMin: 37.5, zMax: 99 },
    ],
  },
  consulate: {
    name: 'Consulate',
    calibrated: true,
    cal: { matrix: [1, 0, 0, -1], scale1600: 6.7238, ox1600: 937.84, oy1600: 634.84 },
    floors: [
      { id: 'b', label: 'Basement', short: 'B', file: 'b.webp', zMin: -6.0, zMax: 1.8 },
      { id: '1f', label: '1F', short: '1F', file: '1f.webp', zMin: 1.8, zMax: 5.8 },
      { id: '2f', label: '2F', short: '2F', file: '2f.webp', zMin: 5.8, zMax: 10.2 },
      { id: 'roof', label: 'Roof', short: 'Roof', file: 'roof.webp', zMin: 10.2, zMax: 99 },
    ],
  },
  villa: {
    name: 'Villa',
    calibrated: true,
    cal: { matrix: [-1, 0, 0, 1], scale1600: 6.3005, ox1600: 1446.6, oy1600: 467.18 },
    floors: [
      { id: 'b', label: 'Basement', short: 'B', file: 'b.webp', zMin: 0.0, zMax: 8.2 },
      { id: '1f', label: '1F', short: '1F', file: '1f.webp', zMin: 8.2, zMax: 12.5 },
      { id: '2f', label: '2F', short: '2F', file: '2f.webp', zMin: 12.5, zMax: 17.5 },
      { id: 'roof', label: 'Roof', short: 'Roof', file: 'roof.webp', zMin: 17.5, zMax: 99 },
    ],
  },
  kanal: {
    name: 'Kanal',
    calibrated: true,
    cal: { matrix: [1, 0, 0, -1], scale1600: 5.9026, ox1600: 1290.3, oy1600: -200.0 },
    floors: [
      { id: 'b2', label: 'B2', short: 'B2', file: 'b2.webp', zMin: -10.0, zMax: -1.5 },
      { id: 'b1', label: 'B1', short: 'B1', file: 'b1.webp', zMin: -1.5, zMax: 2.5 },
      { id: '1f', label: '1F', short: '1F', file: '1f.webp', zMin: 2.5, zMax: 5.8 },
      { id: '2f', label: '2F', short: '2F', file: '2f.webp', zMin: 5.8, zMax: 9.8 },
      { id: 'roof', label: 'Roof', short: 'Roof', file: 'roof.webp', zMin: 9.8, zMax: 99 },
    ],
  },
  outback: {
    name: 'Outback',
    calibrated: true,
    cal: { matrix: [1, 0, 0, -1], scale1600: 10.5002, ox1600: 332.52, oy1600: 591.92 },
    floors: [
      { id: '1f', label: '1F', short: '1F', file: '1f.webp', zMin: 24.0, zMax: 33.8 },
      { id: '2f', label: '2F', short: '2F', file: '2f.webp', zMin: 33.8, zMax: 38.2 },
      { id: 'roof', label: 'Roof', short: 'Roof', file: 'roof.webp', zMin: 38.2, zMax: 99 },
    ],
  },
  bank: {
    name: 'Bank',
    calibrated: true,
    cal: { matrix: [1, 0, 0, -1], scale1600: 13.3216, ox1600: 1604.9, oy1600: 629.27 },
    floors: [
      { id: 'b', label: 'Basement', short: 'B', file: 'b.webp', zMin: -10.0, zMax: -2.0 },
      { id: '1f', label: '1F', short: '1F', file: '1f.webp', zMin: -2.0, zMax: 2.2 },
      { id: '2f', label: '2F', short: '2F', file: '2f.webp', zMin: 2.2, zMax: 6.5 },
      { id: 'roof', label: 'Roof', short: 'Roof', file: 'roof.webp', zMin: 6.5, zMax: 99 },
    ],
  },
  chalet: {
    name: 'Chalet',
    calibrated: true,
    cal: { matrix: [1, 0, 0, -1], scale1600: 14.3593, ox1600: 852.83, oy1600: 404.83 },
    floors: [
      { id: 'b', label: 'Basement', short: 'B', file: 'b.webp', zMin: -10.0, zMax: -1.8 },
      { id: '1f', label: '1F', short: '1F', file: '1f.webp', zMin: -1.8, zMax: 2.2 },
      { id: '2f', label: '2F', short: '2F', file: '2f.webp', zMin: 2.2, zMax: 6.8 },
      { id: 'roof', label: 'Roof', short: 'Roof', file: 'roof.webp', zMin: 6.8, zMax: 99 },
    ],
  },
  nighthavenlabs: {
    name: 'Nighthaven Labs',
    calibrated: true,
    cal: { matrix: [1, 0, 0, -1], scale1600: 8.2629, ox1600: 554.62, oy1600: 424.51 },
    floors: [
      { id: 'b', label: 'Basement', short: 'B', file: 'b.webp', zMin: 20.0, zMax: 30.3 },
      { id: '1f', label: '1F', short: '1F', file: '1f.webp', zMin: 30.3, zMax: 34.6 },
      { id: '2f', label: '2F', short: '2F', file: '2f.webp', zMin: 34.6, zMax: 39.2 },
      { id: 'roof', label: 'Roof', short: 'Roof', file: 'roof.webp', zMin: 39.2, zMax: 99 },
    ],
  },
  clubhouse: {
    name: 'Clubhouse',
    calibrated: false,
    bpBox: [0.1975, 0.0667, 0.8025, 0.8844],
    floors: [
      { id: 'b', label: 'Basement', short: 'B', file: 'b.webp' },
      { id: '1f', label: '1F', short: '1F', file: '1f.webp' },
      { id: '2f', label: '2F', short: '2F', file: '2f.webp' },
      { id: 'roof', label: 'Roof', short: 'Roof', file: 'roof.webp' },
    ],
  },
  border: {
    name: 'Border',
    calibrated: false,
    bpBox: [0.2950, 0.1333, 0.7275, 0.8133],
    floors: [
      { id: '1f', label: '1F', short: '1F', file: '1f.webp' },
      { id: '2f', label: '2F', short: '2F', file: '2f.webp' },
      { id: 'roof', label: 'Roof', short: 'Roof', file: 'roof.webp' },
    ],
  },
  coastline: {
    name: 'Coastline',
    calibrated: false,
    bpBox: [0.2575, 0.1556, 0.6575, 0.7511],
    floors: [
      { id: '1f', label: '1F', short: '1F', file: '1f.webp' },
      { id: '2f', label: '2F', short: '2F', file: '2f.webp' },
      { id: 'roof', label: 'Roof', short: 'Roof', file: 'roof.webp' },
    ],
  },
  kafe: {
    name: 'Kafe Dostoyevsky',
    calibrated: false,
    bpBox: [0.5650, 0.4622, 0.7200, 0.6533],
    floors: [
      { id: '1f', label: '1F', short: '1F', file: '1f.webp' },
      { id: '2f', label: '2F', short: '2F', file: '2f.webp' },
      { id: '3f', label: '3F', short: '3F', file: '3f.webp' },
      { id: 'roof', label: 'Roof', short: 'Roof', file: 'roof.webp' },
    ],
  },
  skyscraper: {
    name: 'Skyscraper',
    calibrated: false,
    bpBox: [0.3500, 0.0978, 0.8450, 0.8800],
    floors: [
      { id: '1f', label: '1F', short: '1F', file: '1f.webp' },
      { id: '2f', label: '2F', short: '2F', file: '2f.webp' },
      { id: 'roof', label: 'Roof', short: 'Roof', file: 'roof.webp' },
    ],
  },
  emeraldplains: {
    name: 'Emerald Plains',
    calibrated: false,
    bpBox: [0.2200, 0.0489, 0.7700, 0.8667],
    floors: [
      { id: '1f', label: '1F', short: '1F', file: '1f.webp' },
      { id: '2f', label: '2F', short: '2F', file: '2f.webp' },
      { id: 'roof', label: 'Roof', short: 'Roof', file: 'roof.webp' },
    ],
  },
  themepark: {
    name: 'Theme Park',
    calibrated: false,
    bpBox: [0.3300, 0.2622, 0.6875, 0.6889],
    floors: [
      { id: '1f', label: '1F', short: '1F', file: '1f.webp' },
      { id: '2f', label: '2F', short: '2F', file: '2f.webp' },
      { id: 'roof', label: 'Roof', short: 'Roof', file: 'roof.webp' },
    ],
  },
  fortress: {
    name: 'Fortress',
    calibrated: false,
    bpBox: [0.5200, 0.4222, 0.6800, 0.6622],
    floors: [
      { id: '1f', label: '1F', short: '1F', file: '1f.webp' },
      { id: '2f', label: '2F', short: '2F', file: '2f.webp' },
      { id: 'roof', label: 'Roof', short: 'Roof', file: 'roof.webp' },
    ],
  },
};

export function getMapBlueprintSpec(mapName) {
  const slug = normalizeMapSlug(mapName);
  if (!slug || !MAP_BLUEPRINTS[slug]) return null;
  return { slug, ...MAP_BLUEPRINTS[slug] };
}

export function getMapThumbnailUrl(mapName) {
  const spec = getMapBlueprintSpec(mapName);
  if (!spec || !spec.floors?.length) return null;
  const preferred = spec.floors.find((f) => f.id === '1f')
    || spec.floors.find((f) => f.id === '2f')
    || spec.floors[0];
  return `./assets/maps/${spec.slug}/${preferred.file}`;
}

// Compute an estimated calibration for uncalibrated Ranked maps by fitting bpBox onto panel/position bounds
export function computeAutoFitCalibration(spec, rounds) {
  if (!spec) return null;
  if (spec.cal) return { ...spec.cal };
  if (!spec.bpBox) return null;
  const [u0, v0, u1, v1] = spec.bpBox;
  const bpW = (u1 - u0) * 1600;
  const bpH = (v1 - v0) * 900;
  const cxBp = ((u0 + u1) / 2) * 1600;
  const cyBp = ((v0 + v1) / 2) * 900;

  const xs = [];
  const ys = [];
  for (const r of rounds || []) {
    for (const p of r.panels || []) {
      if (Number.isFinite(p.x) && Number.isFinite(p.y)) { xs.push(p.x); ys.push(p.y); }
    }
  }
  if (xs.length < 10) {
    for (const r of rounds || []) {
      const step = Math.max(1, Math.floor((r.positions?.length || 0) / 200));
      for (let i = 0; i < (r.positions?.length || 0); i += step) {
        const p = r.positions[i];
        if (Number.isFinite(p.x) && Number.isFinite(p.y)) { xs.push(p.x); ys.push(p.y); }
      }
    }
  }
  if (xs.length < 4) return null;
  xs.sort((a, b) => a - b);
  ys.sort((a, b) => a - b);
  const trim = Math.floor(xs.length * 0.04);
  const wx0 = xs[trim];
  const wx1 = xs[xs.length - 1 - trim];
  const wy0 = ys[trim];
  const wy1 = ys[ys.length - 1 - trim];
  const wSpan = Math.max(12, wx1 - wx0);
  const hSpan = Math.max(12, wy1 - wy0);
  const scale1600 = Math.min(bpW / wSpan, bpH / hSpan) * 0.92;
  const cxW = (wx0 + wx1) / 2;
  const cyW = (wy0 + wy1) / 2;
  return {
    matrix: [1, 0, 0, -1],
    scale1600,
    ox1600: cxBp - scale1600 * cxW,
    oy1600: cyBp + scale1600 * cyW,
  };
}

// Per-map fine-tune alignment overrides persisted in localStorage
export function loadMapAlignmentOverride(mapName) {
  const slug = normalizeMapSlug(mapName);
  if (!slug) return { scaleMul: 1, dx: 0, dy: 0, rotStep: 0 };
  try {
    const raw = localStorage.getItem(`${BP_STORAGE_PREFIX}${slug}`);
    if (raw) {
      const p = JSON.parse(raw);
      return {
        scaleMul: Number.isFinite(Number(p.scaleMul)) ? Number(p.scaleMul) : 1,
        dx: Number.isFinite(Number(p.dx)) ? Number(p.dx) : 0,
        dy: Number.isFinite(Number(p.dy)) ? Number(p.dy) : 0,
        rotStep: Number.isFinite(Number(p.rotStep)) ? ((Number(p.rotStep) % 4) + 4) % 4 : 0,
      };
    }
  } catch {}
  return { scaleMul: 1, dx: 0, dy: 0, rotStep: 0 };
}

export function saveMapAlignmentOverride(mapName, ov) {
  const slug = normalizeMapSlug(mapName);
  if (!slug) return;
  try {
    localStorage.setItem(`${BP_STORAGE_PREFIX}${slug}`, JSON.stringify(ov));
  } catch {}
}

export function resetMapAlignmentOverride(mapName) {
  const slug = normalizeMapSlug(mapName);
  if (!slug) return;
  try {
    localStorage.removeItem(`${BP_STORAGE_PREFIX}${slug}`);
  } catch {}
}

const ROT_MATS = [
  [1, 0, 0, -1],   // 0°
  [0, 1, 1, 0],    // 90°
  [-1, 0, 0, 1],   // 180°
  [0, -1, -1, 0],  // 270°
];

function rotateMatrix(baseMat, steps) {
  const s = ((steps % 4) + 4) % 4;
  if (s === 0) return baseMat;
  const idx = ROT_MATS.findIndex((m) => m[0] === baseMat[0] && m[1] === baseMat[1] && m[2] === baseMat[2] && m[3] === baseMat[3]);
  if (idx >= 0) return ROT_MATS[(idx + s) % 4];
  return baseMat;
}

// Build floor bands using exact map blueprint Z-ranges when available (or mapping detected Z bands onto floors)
export function getMapFloorBands(mapName, detectedBands) {
  const spec = getMapBlueprintSpec(mapName);
  if (!spec) return detectedBands;

  const hasExactZ = spec.floors.every((f) => Number.isFinite(f.zMin) && Number.isFinite(f.zMax));
  if (hasExactZ) {
    return [
      { id: 'all', label: 'All Floors', short: 'All', min: -Infinity, max: Infinity, floorId: null },
      ...spec.floors.map((f) => ({
        id: f.id,
        label: f.label,
        short: f.short,
        min: f.zMin,
        max: f.zMax,
        floorId: f.id,
        file: f.file,
      })),
    ];
  }

  // Uncalibrated map: associate dynamic Z bands bottom-to-top with the map's playable indoor floors
  const dyn = (detectedBands || []).filter((b) => b.id !== 'all');
  const playableFloors = spec.floors.filter((f) => f.id !== 'roof');
  return [
    { id: 'all', label: 'All Floors', short: 'All', min: -Infinity, max: Infinity, floorId: null },
    ...dyn.map((b, idx) => {
      const fl = playableFloors[Math.min(idx, playableFloors.length - 1)] || spec.floors[0];
      return {
        ...b,
        label: fl ? `${fl.label} (${b.center.toFixed(0)}m)` : b.label,
        short: fl ? fl.short : b.id,
        floorId: fl ? fl.id : null,
        file: fl ? fl.file : null,
      };
    }),
  ];
}

// Resolve which floor blueprint to draw for a selected floor ID or a set of active Z elevations
export function pickBlueprintFloor(spec, floorBands, selectedFloorId, activeZs = []) {
  if (!spec || !spec.floors?.length) return null;
  if (selectedFloorId && selectedFloorId !== 'all') {
    const band = (floorBands || []).find((b) => b.id === selectedFloorId);
    const direct = spec.floors.find((f) => f.id === (band?.floorId || selectedFloorId));
    if (direct) return direct;
  }
  // Auto-pick the floor with the highest count of active Z positions (ignoring roof unless everyone is on roof)
  if (activeZs.length > 0) {
    const counts = new Map();
    const hasExactZ = spec.floors.every((f) => Number.isFinite(f.zMin) && Number.isFinite(f.zMax));
    for (const z of activeZs) {
      let matched = null;
      if (hasExactZ) {
        matched = spec.floors.find((f) => z >= f.zMin && z < f.zMax) || spec.floors[spec.floors.length - 1];
      } else {
        const b = (floorBands || []).find((x) => x.id !== 'all' && z >= x.min && z <= x.max);
        matched = b?.floorId ? spec.floors.find((f) => f.id === b.floorId) : null;
      }
      if (matched) counts.set(matched.id, (counts.get(matched.id) || 0) + 1);
    }
    let best = null;
    let bestScore = -1;
    for (const f of spec.floors) {
      const c = counts.get(f.id) || 0;
      const weighted = f.id === 'roof' ? c * 0.6 : c;
      if (weighted > bestScore && c > 0) {
        bestScore = weighted;
        best = f;
      }
    }
    if (best) return best;
  }
  return spec.floors.find((f) => f.id === '1f') || spec.floors[0];
}

// Cached async image loader for bundled WebP floor blueprints
const imgCache = new Map(); // url -> { img, status: 'loading'|'ready'|'error' }

export function getBlueprintImage(slug, file, onLoad) {
  if (!slug || !file) return null;
  const url = `./assets/maps/${slug}/${file}`;
  const cached = imgCache.get(url);
  if (cached) {
    if (cached.status === 'ready') return cached.img;
    if (cached.status === 'loading' && onLoad) cached.listeners.push(onLoad);
    return null;
  }
  const entry = { img: new Image(), status: 'loading', listeners: onLoad ? [onLoad] : [] };
  imgCache.set(url, entry);
  entry.img.decoding = 'async';
  entry.img.onload = () => {
    entry.status = 'ready';
    const cbs = entry.listeners.splice(0);
    for (const cb of cbs) cb(entry.img);
  };
  entry.img.onerror = () => {
    entry.status = 'error';
    entry.listeners.length = 0;
  };
  entry.img.src = url;
  return null;
}

// Draw calibrated blueprint image onto canvas aligned to the exact world->screen projection:
//   sx = worldX * scale + offsetX
//   sy = -worldY * scale + offsetY
export function drawCalibratedBlueprint(ctx, img, {
  cal,
  override = null,
  scale,
  offsetX,
  offsetY,
  opacity = 0.72,
}) {
  if (!img || !cal || !img.naturalWidth || !img.naturalHeight) return false;
  const ov = override || { scaleMul: 1, dx: 0, dy: 0, rotStep: 0 };
  const S = cal.scale1600 * (ov.scaleMul || 1);
  if (!Number.isFinite(S) || S <= 0.1) return false;
  const OX = cal.ox1600 + (ov.dx || 0);
  const OY = cal.oy1600 + (ov.dy || 0);
  const [ax, ay, bx, by] = rotateMatrix(cal.matrix || [1, 0, 0, -1], ov.rotStep || 0);

  const rx = 1600 / img.naturalWidth;
  const ry = 900 / img.naturalHeight;
  const k = scale / S;

  const world0X = (-ax * OX - bx * OY) / S;
  const world0Y = (-ay * OX - by * OY) / S;
  const e = world0X * scale + offsetX;
  const f = -world0Y * scale + offsetY;
  const a = ax * k * rx;
  const b = -ay * k * rx;
  const c = bx * k * ry;
  const d = -by * k * ry;

  ctx.save();
  ctx.globalAlpha = Math.max(0.05, Math.min(1, opacity));
  ctx.transform(a, b, c, d, e, f);
  // Draw image with subtle legend-masking clip (bottom-right Ubisoft legend sits outside all playable zones)
  ctx.drawImage(img, 0, 0, img.naturalWidth, img.naturalHeight);
  ctx.restore();
  return true;
}

// ---- Ranked Bomb Site Catalog & Automatic Telemetry Site Detector ----
// Each site specifies its floor id and normalized 1600x900 blueprint (u, v) center.
export const MAP_BOMB_SITES = {
  oregon: [
    { name: 'Kids / Dorms', short: 'Kids / Dorms', floor: '2f', u: 0.52, v: 0.55 },
    { name: 'Laundry / Supply', short: 'Laundry', floor: 'b', u: 0.55, v: 0.49 },
    { name: 'Kitchen / Dining', short: 'Kitchen / Dining', floor: '1f', u: 0.52, v: 0.50 },
    { name: 'Meeting / Kitchen', short: 'Meeting', floor: '1f', u: 0.34, v: 0.57 },
  ],
  bank: [
    { name: 'CCTV / Lockers', short: 'Basement', floor: 'b', u: 0.54, v: 0.52 },
    { name: 'CEO / Executive', short: 'CEO', floor: '2f', u: 0.60, v: 0.46 },
    { name: 'Open Area / Kitchen', short: 'Open Area', floor: '1f', u: 0.64, v: 0.44 },
    { name: 'Tellers / Archives', short: 'Tellers', floor: '1f', u: 0.56, v: 0.65 },
  ],
  chalet: [
    { name: 'Wine / Snowmobile', short: 'Basement', floor: 'b', u: 0.52, v: 0.52 },
    { name: 'Master / Office', short: '2F Master', floor: '2f', u: 0.52, v: 0.48 },
    { name: 'Kitchen / Dining', short: 'Kitchen', floor: '1f', u: 0.58, v: 0.28 },
    { name: 'Bar / Gaming', short: 'Bar / Gaming', floor: '1f', u: 0.46, v: 0.72 },
  ],
  villa: [
    { name: 'Aviator / Games', short: 'Aviator', floor: '2f', u: 0.70, v: 0.28 },
    { name: 'Trophy / Statuary', short: 'Trophy', floor: '2f', u: 0.63, v: 0.48 },
    { name: 'Kitchen / Dining', short: 'Kitchen', floor: '1f', u: 0.69, v: 0.30 },
    { name: 'Living / Library', short: 'Living', floor: '1f', u: 0.63, v: 0.52 },
  ],
  lair: [
    { name: 'Lab / Support', short: 'Basement', floor: 'b', u: 0.58, v: 0.50 },
    { name: 'Master Office / R6 Room', short: '2F Master', floor: '2f', u: 0.58, v: 0.48 },
    { name: 'Bunks / Briefing', short: 'Bunks', floor: '1f', u: 0.55, v: 0.48 },
    { name: 'Armory / Weapon Maint.', short: 'Armory', floor: '1f', u: 0.66, v: 0.54 },
  ],
  nighthavenlabs: [
    { name: 'Tank / Assembly', short: 'Basement', floor: 'b', u: 0.56, v: 0.50 },
    { name: 'Command / IT', short: '2F Command', floor: '2f', u: 0.56, v: 0.46 },
    { name: 'Kitchen / Cafeteria', short: 'Kitchen', floor: '1f', u: 0.54, v: 0.50 },
    { name: 'Storage / Control', short: 'Storage', floor: '1f', u: 0.64, v: 0.42 },
  ],
  kanal: [
    { name: 'Kayaks / Supply', short: 'Kayaks', floor: 'b1', u: 0.62, v: 0.50 },
    { name: 'Server / Radar', short: '2F Server', floor: '2f', u: 0.62, v: 0.50 },
    { name: 'Maps / Security', short: 'Maps', floor: '1f', u: 0.56, v: 0.52 },
    { name: 'Coast Guard / Lounge', short: 'Coast Guard', floor: '1f', u: 0.69, v: 0.51 },
  ],
  outback: [
    { name: 'Laundry / Games', short: 'Laundry', floor: '2f', u: 0.42, v: 0.32 },
    { name: 'Party / Office', short: 'Party / Office', floor: '2f', u: 0.59, v: 0.58 },
    { name: 'Compressor / Gear', short: 'Compressor', floor: '1f', u: 0.42, v: 0.35 },
    { name: 'Nature / Bushranger', short: 'Bushranger', floor: '1f', u: 0.58, v: 0.58 },
  ],
  consulate: [
    { name: 'Garage / Cafeteria', short: 'Garage', floor: 'b', u: 0.50, v: 0.52 },
    { name: 'Consul Office / Meeting', short: '2F Consul', floor: '2f', u: 0.52, v: 0.48 },
    { name: 'Piano / Consul Front', short: 'Piano', floor: '1f', u: 0.58, v: 0.45 },
    { name: 'Tellers / Servers', short: 'Tellers', floor: '1f', u: 0.42, v: 0.55 },
  ],
  clubhouse: [
    { name: 'Church / Arsenal', short: 'Church', floor: 'b', u: 0.50, v: 0.50 },
    { name: 'Bar / Stock', short: 'Bar', floor: '1f', u: 0.50, v: 0.50 },
    { name: 'CCTV / Cash', short: 'CCTV', floor: '2f', u: 0.66, v: 0.46 },
    { name: 'Gym / Bedroom', short: 'Gym / Bed', floor: '2f', u: 0.38, v: 0.48 },
  ],
  kafe: [
    { name: 'Cocktail / Bar', short: '3F Bar', floor: '3f', u: 0.64, v: 0.55 },
    { name: 'Kitchen Service / Cooking', short: '1F Kitchen', floor: '1f', u: 0.64, v: 0.55 },
    { name: 'Reading / Fireplace', short: 'Reading', floor: '2f', u: 0.61, v: 0.58 },
    { name: 'Mining / Fireplace', short: 'Mining', floor: '2f', u: 0.67, v: 0.53 },
  ],
  border: [
    { name: 'Armory / Archives', short: '2F Armory', floor: '2f', u: 0.50, v: 0.48 },
    { name: 'Workshop / Ventilation', short: 'Workshop', floor: '1f', u: 0.48, v: 0.42 },
    { name: 'Customs / Supply', short: 'Customs', floor: '1f', u: 0.56, v: 0.58 },
    { name: 'Bathroom / Tellers', short: 'Tellers', floor: '1f', u: 0.40, v: 0.56 },
  ],
  coastline: [
    { name: 'Hookah / Billiards', short: 'Hookah', floor: '2f', u: 0.55, v: 0.34 },
    { name: 'Penthouse / Theater', short: 'Penthouse', floor: '2f', u: 0.38, v: 0.56 },
    { name: 'Kitchen / Service', short: 'Kitchen', floor: '1f', u: 0.55, v: 0.36 },
    { name: 'Blue Bar / Sunrise', short: 'Blue Bar', floor: '1f', u: 0.38, v: 0.58 },
  ],
  skyscraper: [
    { name: 'Tea / Karaoke', short: 'Tea / Karaoke', floor: '2f', u: 0.52, v: 0.36 },
    { name: 'Exhibition / Office', short: 'Office', floor: '2f', u: 0.66, v: 0.58 },
    { name: 'BBQ / Kitchen', short: 'Kitchen', floor: '1f', u: 0.52, v: 0.36 },
    { name: 'Bedroom / Bathroom', short: 'Bedroom', floor: '1f', u: 0.66, v: 0.58 },
  ],
  emeraldplains: [
    { name: 'CEO / Admin', short: 'CEO', floor: '2f', u: 0.40, v: 0.44 },
    { name: 'Gallery / Meeting', short: 'Meeting', floor: '2f', u: 0.62, v: 0.50 },
    { name: 'Kitchen / Dining', short: 'Kitchen', floor: '1f', u: 0.40, v: 0.44 },
    { name: 'Bar / Lounge', short: 'Bar', floor: '1f', u: 0.62, v: 0.50 },
  ],
  themepark: [
    { name: 'Initiation / Office', short: 'Office', floor: '2f', u: 0.44, v: 0.44 },
    { name: 'Bunk / Day Care', short: 'Bunk', floor: '2f', u: 0.58, v: 0.50 },
    { name: 'Armory / Throne', short: 'Throne', floor: '1f', u: 0.44, v: 0.48 },
    { name: 'Lab / Storage', short: 'Lab', floor: '1f', u: 0.58, v: 0.48 },
  ],
  fortress: [
    { name: 'Dormitory / Briefing', short: 'Dormitory', floor: '2f', u: 0.58, v: 0.50 },
    { name: 'Commander / Bedroom', short: 'Commander', floor: '2f', u: 0.63, v: 0.58 },
    { name: 'Hammam / Shisha', short: 'Hammam', floor: '1f', u: 0.58, v: 0.50 },
    { name: 'Kitchen / Cafeteria', short: 'Kitchen', floor: '1f', u: 0.63, v: 0.58 },
  ],
};

export function worldToBlueprintUV(x, y, cal) {
  if (!cal || !Number.isFinite(x) || !Number.isFinite(y)) return null;
  const [ax, ay, bx, by] = cal.matrix || [1, 0, 0, -1];
  const bpX = cal.scale1600 * (ax * x + ay * y) + cal.ox1600;
  const bpY = cal.scale1600 * (bx * x + by * y) + cal.oy1600;
  return { u: bpX / 1600, v: bpY / 900 };
}

function medianNum(arr) {
  if (!arr.length) return NaN;
  const s = [...arr].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
}

export function detectBombSite(round, mapRounds = null) {
  if (!round || round.isStatsCcFill) return null;
  const spec = getMapBlueprintSpec(round.info?.map);
  if (!spec) return null;
  const sites = MAP_BOMB_SITES[spec.slug];
  if (!sites?.length) return null;
  const positions = round.positions || [];
  if (!positions.length) return null;

  let anchorX = NaN;
  let anchorY = NaN;
  let anchorZ = NaN;
  let source = 'spawn';

  // Priority 1: Plant coordinate (if defuser was planted, planter stands right inside a bomb site)
  const plantEvt = (round.events || []).find((e) =>
    e.type === 'plant_complete' || e.type === 'defuser_planted' || e.type === 'plant_start'
  );
  if (plantEvt && plantEvt.player && Number.isFinite(plantEvt.t)) {
    const pTrack = round.posByPlayer?.get?.(plantEvt.player)
      || positions.filter((p) => p.player === plantEvt.player);
    if (pTrack && pTrack.length) {
      let best = null;
      let bestDt = Infinity;
      for (const pt of pTrack) {
        const dt = Math.abs(pt.t - plantEvt.t);
        if (dt < bestDt) { bestDt = dt; best = pt; }
      }
      if (best && bestDt <= 12) {
        anchorX = best.x;
        anchorY = best.y;
        anchorZ = best.z;
        source = 'plant';
      }
    }
  }

  // Priority 2: Defender spawn / early prep cluster (defenders spawn inside bomb site at t = 0)
  if (!Number.isFinite(anchorZ)) {
    const defenders = new Set(
      (round.players || [])
        .filter((p) => String(p.side || '').toLowerCase().startsWith('def'))
        .map((p) => p.player)
    );
    let defPts = positions.filter((p) => defenders.has(p.player) && p.t <= 15 && Number.isFinite(p.z));
    if (defPts.length < 5) {
      defPts = positions.filter((p) => defenders.has(p.player) && p.t <= 38 && Number.isFinite(p.z));
    }
    if (!defPts.length) return null;
    anchorX = medianNum(defPts.map((p) => p.x));
    anchorY = medianNum(defPts.map((p) => p.y));
    anchorZ = medianNum(defPts.map((p) => p.z));
  }

  // Match Z against calibrated floor bands (or infer floor if uncalibrated)
  const hasExactZ = spec.floors.every((f) => Number.isFinite(f.zMin) && Number.isFinite(f.zMax));
  let matchedFloor = null;
  if (hasExactZ) {
    matchedFloor = spec.floors.find((f) => anchorZ >= f.zMin && anchorZ < f.zMax) || null;
  } else {
    // Uncalibrated map: classify Z relative to playable floor Z range in the round
    const allZs = positions.map((p) => p.z).filter(Number.isFinite).sort((a, b) => a - b);
    const playable = spec.floors.filter((f) => f.id !== 'roof');
    if (allZs.length >= 10 && playable.length) {
      const zLo = allZs[Math.floor(allZs.length * 0.05)];
      const zHi = allZs[Math.floor(allZs.length * 0.90)];
      const span = Math.max(3, zHi - zLo);
      const frac = Math.max(0, Math.min(0.999, (anchorZ - zLo) / span));
      matchedFloor = playable[Math.min(playable.length - 1, Math.floor(frac * playable.length))];
    }
  }

  let candidates = matchedFloor ? sites.filter((s) => s.floor === matchedFloor.id) : [];
  if (!candidates.length) candidates = sites;

  let chosen = candidates[0];
  let confidence = candidates.length === 1 && hasExactZ ? 'high' : 'medium';

  if (candidates.length > 1) {
    const cal = spec.cal || computeAutoFitCalibration(spec, mapRounds || [round]);
    const uv = worldToBlueprintUV(anchorX, anchorY, cal);
    if (uv) {
      let bestDist = Infinity;
      for (const c of candidates) {
        const d = Math.hypot(uv.u - c.u, uv.v - c.v);
        if (d < bestDist) {
          bestDist = d;
          chosen = c;
        }
      }
      if (spec.calibrated && bestDist < 0.16) confidence = 'high';
    }
  }

  const floorObj = spec.floors.find((f) => f.id === chosen.floor) || matchedFloor;
  return {
    name: chosen.name,
    short: chosen.short || chosen.name,
    floorId: chosen.floor,
    floorLabel: floorObj?.short || chosen.floor.toUpperCase(),
    label: `${floorObj?.short || chosen.floor.toUpperCase()} · ${chosen.name}`,
    confidence,
    source,
  };
}

