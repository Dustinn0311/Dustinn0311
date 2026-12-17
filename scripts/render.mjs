#!/usr/bin/env node
// Builds README.md and the SVG parts in assets/ from profile.json.
//
//   node scripts/render.mjs                    write assets/*.svg and README.md
//   node scripts/render.mjs --activity <dir>   write <dir>/activity.svg from live GitHub data
//
// The activity card is rebuilt daily by .github/workflows/activity.yml and is
// pushed to the `output` branch, so main only ever holds your own commits.

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const P = JSON.parse(readFileSync(join(ROOT, 'profile.json'), 'utf8'));
const ICONS = JSON.parse(readFileSync(join(ROOT, 'scripts', 'icons.json'), 'utf8'));

// ---------------------------------------------------------------- tokens ---

const GRID = 1000; // every row of the README is laid out on a 1000-unit grid
const M = 6;       // transparent gutter on each side of a card (half the gap)
const PAD = 28;    // inner padding of a card
const C = {
  card: '#110f17',
  line: '#262236',
  accent: '#a594f9',
  accent2: '#7c6af2',
  text: '#eeedf6',
  body: '#bcb8cc',
  muted: '#7f7a94',
  faint: '#4a4560',
};
const SANS = `-apple-system,BlinkMacSystemFont,'Segoe UI','Noto Sans',Helvetica,Arial,sans-serif`;
const MONO = `ui-monospace,SFMono-Regular,'SF Mono','Cascadia Mono',Menlo,Consolas,'Liberation Mono',monospace`;
const JP = `'Hiragino Sans','Yu Gothic UI','Yu Gothic','Noto Sans JP','Noto Sans CJK JP',sans-serif`;

// --------------------------------------------------------------- helpers ---

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const r2 = (v) => Math.round(v * 100) / 100;
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const hex = (i) => '0x' + i.toString(16).padStart(2, '0');

function text(x, y, str, { size = 15, fill = C.body, font = SANS, weight, anchor, italic, raw } = {}) {
  const a = [`x="${r2(x)}"`, `y="${r2(y)}"`, `font-family="${font}"`, `font-size="${size}"`, `fill="${fill}"`];
  if (weight) a.push(`font-weight="${weight}"`);
  if (anchor) a.push(`text-anchor="${anchor}"`);
  if (italic) a.push('font-style="italic"');
  return `<text ${a.join(' ')}>${raw ? str : esc(str)}</text>`;
}

// Rough advance widths (em) for the sans stack, used only to wrap lines.
function measure(str, size) {
  let w = 0;
  for (const ch of str) {
    if ("ijl.,:;|!'".includes(ch)) w += 0.28;
    else if ('frt()[] -'.includes(ch)) w += 0.36;
    else if ('mwMW'.includes(ch)) w += 0.86;
    else if (/[A-Z]/.test(ch)) w += 0.66;
    else w += 0.55;
  }
  return w * size;
}

function wrap(str, size, max) {
  const lines = [];
  let line = '';
  for (const word of str.split(/\s+/)) {
    const next = line ? `${line} ${word}` : word;
    if (line && measure(next, size) > max) {
      lines.push(line);
      line = word;
    } else line = next;
  }
  if (line) lines.push(line);
  return lines;
}

function doc(w, h, title, body, css = '') {
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${r2(w)}" height="${h}" viewBox="0 0 ${r2(w)} ${h}" role="img" aria-labelledby="t">` +
    `<title id="t">${esc(title)}</title>` +
    (css ? `<style>${css}</style>` : '') +
    body +
    '</svg>\n'
  );
}

// Card body. Gutter on the sides and top only: the inline line box under each
// README row already adds a few pixels below.
const frame = (w, h) =>
  `<rect x="${M + 0.5}" y="${M + 0.5}" width="${r2(w - 2 * M - 1)}" height="${h - M - 1}" rx="12" fill="${C.card}" stroke="${C.line}"/>`;

const heading = (x, y, idx, label) =>
  text(x, y, hex(idx), { size: 12, fill: C.accent, font: MONO }) +
  text(x + 40, y, label, { size: 17, fill: C.text, weight: 600 });

const rule = (x1, x2, y) => `<path d="M${x1} ${y}H${x2}" stroke="${C.line}"/>`;

// ------------------------------------------------------------ pixel font ---
// 5 columns x 9 rows: 0-1 ascender, 2-6 x-height, 7-8 descender.

const GLYPHS = {
  0: ['.###.', '#...#', '#..##', '#.#.#', '##..#', '#...#', '.###.'],
  x: ['', '', '#...#', '.#.#.', '..#..', '.#.#.', '#...#'],
  u: ['', '', '#...#', '#...#', '#...#', '#..##', '.##.#'],
  n: ['', '', '#.##.', '##..#', '#...#', '#...#', '#...#'],
  m: ['', '', '##.#.', '#.#.#', '#.#.#', '#.#.#', '#.#.#'],
  a: ['', '', '.###.', '....#', '.####', '#...#', '.####'],
  p: ['', '', '#.##.', '##..#', '#...#', '##..#', '#.##.', '#....', '#....'],
  e: ['', '', '.###.', '#...#', '#####', '#....', '.###.'],
  d: ['....#', '....#', '.##.#', '#..##', '#...#', '#..##', '.##.#'],
  z: ['', '', '#####', '...#.', '..#..', '.#...', '#####'],
};

// Path for a bitmap, merging horizontal runs. Runs overlap their neighbours by
// a hair so no seams show when the image is scaled.
function bitmap(rows, x, y, s) {
  let d = '';
  rows.forEach((row, ry) => {
    for (let cx = 0; cx < row.length; ) {
      if (row[cx] !== '#') { cx++; continue; }
      let end = cx;
      while (row[end] === '#') end++;
      d += `M${r2(x + cx * s)} ${r2(y + ry * s)}h${r2((end - cx) * s + 0.4)}v${r2(s + 0.4)}h${r2(-((end - cx) * s + 0.4))}z`;
      cx = end;
    }
  });
  return d;
}

function pixelWord(str, x, y, s) {
  return [...str].map((ch, i) => {
    const g = GLYPHS[ch.toLowerCase()];
    if (!g) throw new Error(`pixel font has no glyph for "${ch}"`);
    return bitmap(g, x + i * 6 * s, y, s);
  });
}

// ---------------------------------------------------------------- header ---

function header() {
  const w = GRID, h = 292, s = 8;
  const nx = 58, ny = 74;
  const glyphs = pixelWord(P.name, nx, ny, s);
  const split = P.name.startsWith('0x') ? 2 : 0;
  const cursorX = nx + P.name.length * 6 * s;

  // Hex dump fading in from the right: the last page is not mapped.
  const code = [
    '48 89 5c 24 08 57 48 83 ec 20 48 8b d9 e8 3b 02',
    '00 00 48 8b cb ff 15 b2 4e 01 00 48 8b 5c 24 30',
    '48 83 c4 20 5f c3 cc cc cc cc cc cc cc cc cc cc',
    '40 53 48 83 ec 20 48 8b d9 48 8d 05 51 7e 01 00',
    '48 89 01 f6 c2 01 74 0a ba 18 00 00 00 e8 9a 0f',
    '00 00 48 8b c3 48 83 c4 20 5b c3 cc cc cc cc cc',
  ];
  const unmapped = Array(16).fill('??').join(' ');
  let dump = '';
  const top = 40, step = 19, right = w - 40;
  for (let i = 0; i < 12; i++) {
    const addr = (0x7ff6a2c41fa0 + i * 16).toString(16).padStart(12, '0');
    const bytes = (code[i] ?? unmapped).split(' ');
    const mapped = i < code.length;
    const row = `<tspan fill="${C.faint}">${addr}</tspan>  <tspan fill="${mapped ? '#8f89aa' : C.accent}" fill-opacity="0.5">${bytes.slice(0, 8).join(' ')}  ${bytes.slice(8).join(' ')}</tspan>`;
    dump += `<text x="${right}" y="${top + i * step}" text-anchor="end" xml:space="preserve">${row}</text>`;
  }
  const boundary = top + (code.length - 1) * step + 7;

  const beams = [
    [560, 70, 0.45],
    [668, 22, 0.75],
    [760, 120, 0.28],
    [890, 36, 0.55],
  ]
    .map(([x, bw, o]) => `<path d="M${x} 0h${bw}l-190 ${h}h-${bw}z" fill="url(#beam)" opacity="${o}"/>`)
    .join('');

  const body = `
<defs>
  <clipPath id="clip"><rect x="${M}" y="${M}" width="${w - 2 * M}" height="${h - M}" rx="12"/></clipPath>
  <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#17131f"/><stop offset="1" stop-color="#0c0a11"/></linearGradient>
  <linearGradient id="beam" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#8b6cff"/><stop offset="1" stop-color="#8b6cff" stop-opacity="0"/></linearGradient>
  <radialGradient id="halo" cx="1" cy="0" r="1"><stop offset="0" stop-color="#7c5cff" stop-opacity=".32"/><stop offset=".6" stop-color="#7c5cff" stop-opacity="0"/></radialGradient>
  <linearGradient id="fade" x1="0" x2="1"><stop offset=".48" stop-color="#fff" stop-opacity="0"/><stop offset=".8" stop-color="#fff"/></linearGradient>
  <mask id="fadeMask"><rect width="${w}" height="${h}" fill="url(#fade)"/></mask>
  <filter id="blur" x="-10%" y="-40%" width="120%" height="180%"><feGaussianBlur stdDeviation="9"/></filter>
</defs>
<g clip-path="url(#clip)">
  <rect width="${w}" height="${h}" fill="url(#bg)"/>
  <rect x="${w * 0.35}" y="${-h * 0.6}" width="${w * 0.9}" height="${h * 1.6}" fill="url(#halo)"/>
  ${beams}
  <g mask="url(#fadeMask)" font-family="${MONO}" font-size="11.5">
    ${dump}
    <path d="M${w * 0.45} ${boundary}H${right}" stroke="${C.accent}" stroke-opacity=".45" stroke-dasharray="3 4"/>
  </g>
</g>
<rect x="${M + 0.5}" y="${M + 0.5}" width="${w - 2 * M - 1}" height="${h - M - 1}" rx="12" fill="none" stroke="${C.line}"/>
<path d="${glyphs.join('')}" fill="${C.accent2}" opacity=".55" filter="url(#blur)"/>
<path d="${glyphs.slice(0, split).join('')}" fill="${C.accent}"/>
<path d="${glyphs.slice(split).join('')}" fill="#f3f1ff"/>
<rect class="cur" x="${cursorX}" y="${ny + 6 * s}" width="${5 * s}" height="${s}" fill="${C.accent}"/>
${text(nx, 196, `${esc(P.role[0])}<tspan fill="${C.accent}">  ·  </tspan>${esc(P.role[1])}`, { size: 21, fill: '#d6d2e6', raw: true, font: SANS })}
${text(nx, 236, `${P.location}  ·  ${P.timezone}`, { size: 13, fill: C.muted, font: MONO })}
`;
  const css =
    '.cur{animation:blink 1.1s steps(1) infinite}@keyframes blink{50%{opacity:0}}' +
    '@media (prefers-reduced-motion:reduce){.cur{animation:none}}';
  return doc(w, h, `${P.name}: ${P.role.join(', ')}`, body, css);
}

// ----------------------------------------------------------- about + stats ---

const ROW2_H = 240;

function about() {
  const w = GRID / 2, x = M + PAD, maxW = w - 2 * (M + PAD);
  let y = 84, out = heading(x, 46, 1, 'About me');
  for (const para of P.about) {
    for (const line of wrap(para, 15, maxW)) {
      out += text(x, y, line, { size: 15 });
      y += 23;
    }
    y += 11;
  }
  const meta = [['focus', P.focus.join('  ·  ')]];
  out += rule(x, w - M - PAD, ROW2_H - 52);
  out += text(
    x,
    ROW2_H - 24,
    meta.map(([k, v]) => `<tspan fill="${C.muted}">${k}</tspan>   ${esc(v)}`).join('<tspan fill="#3a3550">   /   </tspan>'),
    { size: 13, font: MONO, fill: C.body, raw: true },
  );
  return doc(w, ROW2_H, `About me. ${P.about.join(' ')}`, frame(w, ROW2_H) + out);
}

async function contributions(login) {
  const ua = { 'User-Agent': `${login}-about-me` };
  const token = process.env.GITHUB_TOKEN;
  if (token) {
    const query = `query($l:String!){user(login:$l){contributionsCollection{contributionCalendar{weeks{contributionDays{date contributionCount contributionLevel}}}}}}`;
    const res = await fetch('https://api.github.com/graphql', {
      method: 'POST',
      headers: { ...ua, Authorization: `bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ query, variables: { l: login } }),
    });
    const json = await res.json();
    const cal = json.data?.user?.contributionsCollection?.contributionCalendar;
    if (!cal) throw new Error(`GraphQL: ${JSON.stringify(json.errors ?? json)}`);
    const LEVEL = { NONE: 0, FIRST_QUARTILE: 1, SECOND_QUARTILE: 2, THIRD_QUARTILE: 3, FOURTH_QUARTILE: 4 };
    return cal.weeks.flatMap((wk) =>
      wk.contributionDays.map((d) => ({ date: d.date, count: d.contributionCount, level: LEVEL[d.contributionLevel] ?? 0 })),
    );
  }
  // No token: read the public calendar fragment.
  const res = await fetch(`https://github.com/users/${login}/contributions`, { headers: ua });
  if (!res.ok) throw new Error(`contributions page: HTTP ${res.status}`);
  const html = await res.text();
  const counts = new Map();
  for (const [, id, label] of html.matchAll(/<tool-tip[^>]*\bfor="([^"]+)"[^>]*>([^<]*)<\/tool-tip>/g)) {
    counts.set(id, +(label.match(/^([\d,]+) contribution/)?.[1].replace(/,/g, '') ?? 0));
  }
  const days = [];
  for (const [tag] of html.matchAll(/<td\b[^>]*data-date="[^"]+"[^>]*>/g)) {
    const date = tag.match(/data-date="([^"]+)"/)[1];
    const level = +(tag.match(/data-level="(\d)"/)?.[1] ?? 0);
    const id = tag.match(/\bid="([^"]+)"/)?.[1];
    days.push({ date, level, count: counts.get(id) ?? (level ? 1 : 0) });
  }
  if (!days.length) throw new Error('contributions page: no calendar found');
  return days.sort((a, b) => (a.date < b.date ? -1 : 1));
}

function activity(days) {
  const w = GRID / 2, x = M + PAD, maxW = w - 2 * (M + PAD);
  let out = heading(x, 46, 2, 'Activity');
  out += text(w - M - PAD, 46, 'last 12 months', { size: 12, fill: C.muted, font: MONO, anchor: 'end' });

  const LV = ['#1c1928', '#3b2f72', '#5b47b0', '#806be8', '#b9aaff'];
  const offset = new Date(`${days[0]?.date ?? '2000-01-02'}T00:00:00Z`).getUTCDay();
  const cols = Math.max(53, Math.ceil((days.length + offset) / 7));
  const pitch = maxW / cols, cell = pitch - 1.8, gy = 68;
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  let cells = '', months = '', lastLabel = -9;
  days.forEach((d, i) => {
    const col = Math.floor((i + offset) / 7), row = (i + offset) % 7;
    cells += `<rect x="${r2(x + col * pitch)}" y="${r2(gy + row * pitch)}" width="${r2(cell)}" height="${r2(cell)}" rx="1.6" fill="${LV[d.level] ?? LV[0]}"/>`;
    const date = new Date(`${d.date}T00:00:00Z`);
    if (date.getUTCDate() === 1 && col - lastLabel >= 4 && col < cols - 2) {
      months += text(x + col * pitch, gy + 7 * pitch + 15, MON[date.getUTCMonth()], { size: 10.5, fill: C.muted, font: MONO });
      lastLabel = col;
    }
  });
  out += cells + months;

  let total = 0, active = 0, longest = 0, run = 0;
  for (const d of days) {
    total += d.count;
    if (d.count > 0) { active++; run++; longest = Math.max(longest, run); } else run = 0;
  }
  const stats = days.length
    ? [[total, total === 1 ? 'contribution' : 'contributions'], [active, active === 1 ? 'active day' : 'active days'], [longest, 'longest streak']]
    : [['-', 'contributions'], ['-', 'active days'], ['-', 'longest streak']];
  stats.forEach(([v, label], i) => {
    const cx = x + i * (maxW / 3);
    out += text(cx, ROW2_H - 54, String(v), { size: 22, fill: C.text, weight: 600 });
    out += text(cx, ROW2_H - 33, label, { size: 11.5, fill: C.muted, font: MONO });
  });
  const title = days.length
    ? `GitHub activity, last 12 months: ${plural(total, 'contribution')} over ${plural(active, 'day')}, longest streak ${plural(longest, 'day')}.`
    : 'GitHub activity (unavailable)';
  return doc(w, ROW2_H, title, frame(w, ROW2_H) + out);
}

// ----------------------------------------------------------------- stack ---

function stack() {
  const w = GRID, h = 158, x = M + PAD, maxW = w - 2 * (M + PAD);
  const colW = maxW / P.stack.length, size = 30, iy = 72;
  let out = heading(x, 46, 3, 'Tech stack');
  P.stack.forEach(({ icon, label }, i) => {
    const ic = ICONS[icon];
    if (!ic) throw new Error(`no icon "${icon}" in scripts/icons.json`);
    const cx = x + colW * i + colW / 2;
    out += `<path transform="translate(${r2(cx - size / 2)} ${iy}) scale(${size / 24})" d="${ic.path}" fill="#d9d3fb"/>`;
    out += text(cx, iy + size + 28, label, { size: 13, fill: C.body, anchor: 'middle' });
  });
  return doc(w, h, `Tech stack: ${P.stack.map((s) => s.label).join(', ')}`, frame(w, h) + out);
}

// -------------------------------------------------------------- projects ---

const ROW4_H = 176;

function project(p, i) {
  const w = GRID / P.projects.length, pad = 24, x = M + pad, maxW = w - 2 * (M + pad);
  let out = heading(x, 46, 4 + i, p.name);
  wrap(p.description, 14.5, maxW).slice(0, 3).forEach((line, j) => {
    out += text(x, 80 + j * 21, line, { size: 14.5 });
  });
  const tags = (p.tags ?? []).join('  ·  ');
  out += text(x, ROW4_H - 26, tags, { size: 12, fill: C.muted, font: MONO });
  if (p.url) out += text(w - M - pad, ROW4_H - 26, '↗', { size: 15, fill: C.accent, anchor: 'end' });
  return doc(w, ROW4_H, `${p.name}: ${p.description}`, frame(w, ROW4_H) + out);
}

// ------------------------------------------------------ learning + contact ---

const ROW5_H = 184;

function learning() {
  const w = GRID / 2, x = M + PAD;
  const idx = 4 + P.projects.length;
  let out = heading(x, 46, idx, 'Currently learning');
  P.learning.forEach((item, i) => {
    const y = 82 + i * 24;
    out += `<rect x="${x + 1}" y="${y - 8}" width="5" height="5" fill="${C.accent}"/>`;
    out += text(x + 20, y, item, { size: 14.5 });
  });
  return doc(w, ROW5_H, `Currently learning: ${P.learning.join(', ')}`, frame(w, ROW5_H) + out);
}

function contact() {
  const w = GRID / 2, x = M + PAD;
  const idx = 5 + P.projects.length;
  let out = heading(x, 46, idx, 'Get in touch');
  const rows = [
    ['github', `github.com/${P.github}`],
    ['discord', P.discord],
  ];
  rows.forEach(([k, v], i) => {
    out += text(x, 84 + i * 26, k, { size: 13, fill: C.muted, font: MONO });
    out += text(x + 82, 84 + i * 26, v, { size: 13, fill: C.text, font: MONO });
  });
  out += rule(x, w - M - PAD, ROW5_H - 60);
  wrap(P.status, 14.5, w - 2 * (M + PAD)).forEach((line, i) => {
    out += text(x, ROW5_H - 30 + i * 20, line, { size: 14.5 });
  });
  return doc(w, ROW5_H, `Get in touch. GitHub ${P.github}, Discord ${P.discord}. ${P.status}`, frame(w, ROW5_H) + out);
}

// ---------------------------------------------------------------- footer ---

// o outline, b body, h highlight, w paw, e closed eye, p inner ear, n nose
const CAT = [
  '..o.........o.........................',
  '..oo.......oo.........................',
  '.obpo.....opbo........................',
  '.obppoooooppbo........................',
  'obbbbbbbbbbbbbo..oooooooooooo.........',
  'obbbbbbbbbbbbboobhhhhhhhhbbboo........',
  'obebbebbbebbebobbbbbbbbbbbbbbbboo.....',
  'obbeebbbbbeebbobbbbbbbbbbbbbbbbbbo....',
  'obbbbbbnbbbbbbobbbbbbbbbbbbbbbbbbbo...',
  '.obbbbbbbbbbbobbbbbbbbbbbbbbbbbbbbo...',
  '..ooooooooooobbbbbbbbbbbbbbbbbbbbbbo..',
  '.owwwowwwobbbbbbbbbbbbbbbbbbbbbbbbbo..',
  '.oooooooooooooooooooooooooooooooobbo..',
  '.obbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbo...',
  '..oooooooooooooooooooooooooooooooo....',
];
const CAT_COLORS = { o: '#8a7ed0', b: '#2a2440', h: '#3a3258', w: '#463e68', e: '#ddd7fb', p: '#b9a0f5', n: '#e7a8d8' };

function footer() {
  const w = GRID, h = 124, x = M + PAD;
  let out = '';
  out += text(x, 60, `“${P.quote}”`, { size: 19, fill: C.text, italic: true });
  out += text(x, 92, P.farewell, { size: 15, fill: C.muted, font: JP });

  const s = 3.5, catW = CAT[0].length * s, cx = w - M - PAD - catW - 12, cy = h - 18 - CAT.length * s;
  const layers = {};
  CAT.forEach((row, ry) =>
    [...row].forEach((ch, rx) => {
      if (ch === '.') return;
      layers[ch] = (layers[ch] ?? '') + `M${r2(cx + rx * s)} ${r2(cy + ry * s)}h${s + 0.3}v${s + 0.3}h-${s + 0.3}z`;
    }),
  );
  out += Object.entries(layers).map(([k, d]) => `<path d="${d}" fill="${CAT_COLORS[k]}"/>`).join('');

  const zs = [
    [cx + 15 * s, cy - 4, 1.4],
    [cx + 19 * s, cy - 18, 1.8],
    [cx + 24 * s, cy - 36, 2.2],
  ];
  out += zs
    .map(([zx, zy, zsz], i) => `<path class="z" style="animation-delay:${i * 1.1}s" d="${bitmap(GLYPHS.z.slice(2), zx, zy, zsz)}" fill="${C.accent}"/>`)
    .join('');

  const css =
    '.z{opacity:0;animation:z 3.3s ease-out infinite}' +
    '@keyframes z{0%{opacity:0;transform:translate(0,4px)}30%{opacity:.9}100%{opacity:0;transform:translate(6px,-8px)}}' +
    '@media (prefers-reduced-motion:reduce){.z{animation:none;opacity:.7}}';
  return doc(w, h, `${P.quote} ${P.farewell}`, frame(w, h) + out, css);
}

// ---------------------------------------------------------------- readme ---

function readme(files) {
  const img = (src, width, alt) => `<img src="${src}" width="${width}" alt="${esc(alt)}">`;
  const activityUrl = `https://raw.githubusercontent.com/${P.github}/${P.repo}/output/activity.svg`;
  const views = `https://komarev.com/ghpvc/?username=${P.github}&label=visitors&color=7c6af2&style=flat-square`;
  const third = `${r2(100 / P.projects.length)}%`;
  const rows = [
    img('assets/header.svg', '100%', `${P.name}, ${P.role.join(', ')}`),
    img('assets/about.svg', '50%', 'About me') + img(activityUrl, '50%', 'GitHub activity'),
    img('assets/stack.svg', '100%', `Tech stack: ${P.stack.map((s) => s.label).join(', ')}`),
    P.projects
      .map((p, i) => {
        const tag = img(`assets/${files.projects[i]}`, third, `${p.name}: ${p.description}`);
        return p.url ? `<a href="${esc(p.url)}">${tag}</a>` : tag;
      })
      .join(''),
    img('assets/learning.svg', '50%', 'Currently learning') +
      `<a href="https://github.com/${P.github}">${img('assets/contact.svg', '50%', 'Get in touch')}</a>`,
    img('assets/footer.svg', '100%', `${P.quote} ${P.farewell}`),
    `<img src="${esc(views)}" alt="visitor count">`,
  ];
  return `<!-- Generated by scripts/render.mjs from profile.json. Edit those, not this file. -->\n<div align="center">\n${rows.join('<br>\n')}\n</div>\n`;
}

// ------------------------------------------------------------------- main ---

const args = process.argv.slice(2);
const write = (path, data) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, data);
};

if (args[0] === '--activity') {
  const dir = args[1] ?? 'dist';
  let days = [];
  try {
    days = await contributions(P.github);
  } catch (err) {
    console.error(String(err));
    process.exitCode = 1;
  }
  write(join(dir, 'activity.svg'), activity(days));
  console.log(`wrote ${join(dir, 'activity.svg')} (${days.length} days)`);
} else {
  const A = join(ROOT, 'assets');
  const projects = P.projects.map((_, i) => `project-${i + 1}.svg`);
  write(join(A, 'header.svg'), header());
  write(join(A, 'about.svg'), about());
  write(join(A, 'stack.svg'), stack());
  P.projects.forEach((p, i) => write(join(A, projects[i]), project(p, i)));
  write(join(A, 'learning.svg'), learning());
  write(join(A, 'contact.svg'), contact());
  write(join(A, 'footer.svg'), footer());
  write(join(ROOT, 'README.md'), readme({ projects }));
  console.log(`wrote README.md and ${6 + projects.length} files in assets/`);
}
