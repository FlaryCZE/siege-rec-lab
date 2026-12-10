// operators.js — Bundled Rainbow Six Siege Y11S4 operator SVG icon resolver & canvas image cache.
// Icons sourced from MIT-licensed danielwerg/r6data (72 ops) + stats.cc Y10/Y11 SVGs (7 ops).

export const OPERATOR_SLUGS = new Set([
  'ace', 'alibi', 'amaru', 'aruni', 'ash', 'azami', 'bandit', 'blackbeard',
  'blitz', 'brava', 'buck', 'capitao', 'castle', 'caveira', 'clash', 'deimos',
  'denari', 'doc', 'dokkaebi', 'echo', 'ela', 'fenrir', 'finka', 'flores',
  'frost', 'fuze', 'glaz', 'goyo', 'gridlock', 'grim', 'hibana', 'iana',
  'iq', 'jackal', 'jager', 'kaid', 'kali', 'kapkan', 'lesion', 'lion',
  'maestro', 'maverick', 'melusi', 'mira', 'montagne', 'mozzie', 'mute', 'nokk',
  'nomad', 'noor', 'oryx', 'osa', 'pulse', 'ram', 'rauora', 'recruit',
  'rook', 'sens', 'sentry', 'skopos', 'sledge', 'smoke', 'solid-snake', 'solis',
  'striker', 'tachanka', 'thatcher', 'thermite', 'thorn', 'thunderbird', 'tubarao', 'twitch',
  'valkyrie', 'vigil', 'wamai', 'warden', 'ying', 'zero', 'zofia',
]);

const OPERATOR_ALIASES = {
  solidsnake: 'solid-snake',
  snake: 'solid-snake',
  solid_snake: 'solid-snake',
  'solid snake': 'solid-snake',
  jaeger: 'jager',
  jager: 'jager',
  capitao: 'capitao',
  nokk: 'nokk',
  tubarao: 'tubarao',
  skopos: 'skopos',
  recruitblue: 'recruit',
  recruitred: 'recruit',
  recruitgreen: 'recruit',
  recruitorange: 'recruit',
  recruityellow: 'recruit',
  atkrecruit: 'recruit',
  defrecruit: 'recruit',
  monty: 'montagne',
  chanka: 'tachanka',
  bb: 'blackbeard',
  dokk: 'dokkaebi',
  cav: 'caveira',
  valk: 'valkyrie',
  tbird: 'thunderbird',
  mav: 'maverick',
};

export function normalizeOperatorSlug(opName) {
  if (!opName) return null;
  // Normalize diacritics (NØKK -> nokk, Jäger -> jager, Capitão -> capitao, Tubarão -> tubarao, Skopós -> skopos)
  const raw = String(opName)
    .replace(/ø/gi, 'o')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase();
  if (!raw || raw === 'unknown' || raw === 'none' || raw === 'n/a' || raw === '-') return null;
  if (OPERATOR_SLUGS.has(raw)) return raw;
  const hyphenated = raw.replace(/[\s_]+/g, '-').replace(/[^a-z0-9-]/g, '');
  if (OPERATOR_SLUGS.has(hyphenated)) return hyphenated;
  const compact = raw.replace(/[^a-z0-9]/g, '');
  if (OPERATOR_SLUGS.has(compact)) return compact;
  if (OPERATOR_ALIASES[raw]) return OPERATOR_ALIASES[raw];
  if (OPERATOR_ALIASES[compact]) return OPERATOR_ALIASES[compact];
  if (compact.startsWith('recruit')) return 'recruit';
  return null;
}

export function operatorIconUrl(opName) {
  const slug = normalizeOperatorSlug(opName);
  return slug ? `./assets/operators/${slug}.svg` : null;
}

export function renderOperatorIcon(opName, size = 20, extraClass = '') {
  const url = operatorIconUrl(opName);
  if (!url) return '';
  const alt = String(opName || '').replace(/"/g, '&quot;');
  const cls = extraClass ? `op-icon ${extraClass}` : 'op-icon';
  return `<img class="${cls}" src="${url}" alt="${alt}" title="${alt}" width="${size}" height="${size}" loading="lazy" decoding="async" />`;
}

// HTML5 Canvas image cache for 2D Replay player markers
const _canvasImgCache = new Map();

export function getOperatorCanvasImage(opName, onLoad) {
  if (typeof Image === 'undefined') return null;
  const slug = normalizeOperatorSlug(opName);
  if (!slug) return null;
  const cached = _canvasImgCache.get(slug);
  if (cached) {
    if (cached.status === 'loaded') return cached.img;
    if (cached.status === 'loading' && typeof onLoad === 'function') cached.callbacks.push(onLoad);
    return null;
  }
  const entry = { img: new Image(), status: 'loading', callbacks: typeof onLoad === 'function' ? [onLoad] : [] };
  _canvasImgCache.set(slug, entry);
  entry.img.onload = () => {
    entry.status = 'loaded';
    const cbs = entry.callbacks.splice(0);
    for (const cb of cbs) {
      try { cb(); } catch {}
    }
  };
  entry.img.onerror = () => {
    entry.status = 'error';
    entry.callbacks.length = 0;
  };
  entry.img.src = `./assets/operators/${slug}.svg`;
  return null;
}
