export const esc = x =>
  String(x ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));

export const day = (d = new Date()) => {
  const v = d instanceof Date ? d : new Date(d);
  return `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, '0')}-${String(v.getDate()).padStart(2, '0')}`;
};

export const nowStamp = (d = new Date()) =>
  `${day(d)} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;

export const fmt = (d, options = { day: 'numeric', month: 'long', year: 'numeric' }) => {
  if (!d) return '';
  const dt = new Date(`${d}T12:00:00`);
  return Number.isNaN(dt.getTime()) ? String(d) : dt.toLocaleDateString('cs-CZ', options);
};

export const pretty = m => {
  const n = Number(m) || 0;
  return n >= 60 ? `${Math.floor(n / 60)} h${n % 60 ? ` ${n % 60} min` : ''}` : `${n} min`;
};

export const normalize = s =>
  String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

export const isLocalDraftId = id => /^L-(?:TR|PR|P|H)-/i.test(String(id || '').trim());
export const makeLocalDraftId = prefix => `L-${String(prefix || 'X').toUpperCase()}-${uid()}`;
export const displayId = id => (isLocalDraftId(id) ? 'Čeká na ID' : String(id || ''));

export function parseDateString(raw) {
  const v = String(raw ?? '').trim();
  if (!v) return '';
  let d = v;
  const cz = v.match(/^(\d{1,2})\.\s*(\d{1,2})\.\s*(\d{4})$/);
  if (cz) d = `${cz[3]}-${cz[2].padStart(2, '0')}-${cz[1].padStart(2, '0')}`;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return null;
  const check = new Date(`${d}T12:00:00`);
  if (Number.isNaN(check.getTime()) || day(check) !== d) return null;
  return d;
}

export function parsePercent(raw) {
  const s = String(raw ?? '').replace(/\s/g, '').replace(',', '.');
  if (s === '') return '';
  if (s.endsWith('%')) {
    const n = Number(s.slice(0, -1));
    return Number.isFinite(n) && n >= 0 && n <= 100 ? Math.round(n) : NaN;
  }
  const n = Number(s);
  if (!Number.isFinite(n)) return NaN;
  if (n >= 0 && n <= 1) return Math.round(n * 100);
  if (n > 1 && n <= 100) return Math.round(n);
  return NaN;
}

export function nextPrefixedId(prefix, existingIds, floor = 0) {
  let max = Number(floor) || 0;
  const rx = new RegExp(`^${prefix}(\\d+)$`, 'i');
  for (const raw of existingIds) {
    const m = String(raw || '').trim().match(rx);
    if (m) max = Math.max(max, Number(m[1]));
  }
  return `${prefix}${String(max + 1).padStart(4, '0')}`;
}

export const PARTS_OF_DAY = ['Ráno', 'Dopoledne', 'Odpoledne', 'Večer'];
export const PROBLEM_STATUSES = ['Otevřený', 'Řeší se', 'Vyřešený'];
export const PREP_STATUSES = ['Naplánovaný', 'Odehraný', 'Zrušený'];
export const GRADES = ['Bez hodnocení', '1 · Velmi slabé', '2 · Slabé', '3 · Průměrné', '4 · Dobré', '5 · Velmi dobré'];

export const PATHS = {
  home: 'M3 10 12 3 21 10V20Q21 21 20 21H15V14H9V21H4Q3 21 3 20Z',
  calendar: 'M5 5H19Q21 5 21 7V19Q21 21 19 21H5Q3 21 3 19V7Q3 5 5 5 M3 10H21M8 3V7M16 3V7M8 15H11M14 15H16',
  grid: 'M3 3H10V10H3ZM14 3H21V10H14ZM3 14H10V21H3ZM14 14H21V21H14Z',
  book: 'M5 3H19V21H6A2 2 0 0 1 4 19V5A2 2 0 0 1 6 3M5 17H19M9 7H15M9 11H13',
  gear: 'M10 2H14L15 5 17 6 20 5 22 9 20 11V13L22 15 20 19 17 18 15 19 14 22H10L9 19 7 18 4 19 2 15 4 13V11L2 9 4 5 7 6 9 5ZM15.5 12A3.5 3.5 0 1 1 8.5 12A3.5 3.5 0 1 1 15.5 12',
  moon: 'M20.5 14A9 9 0 0 1 10 3.5 9 9 0 1 0 20.5 14Z',
  sun: 'M17 12A5 5 0 1 1 7 12A5 5 0 1 1 17 12M12 2V4M12 20V22M12 12H4M20 12H22M5 5L6 6M18 18L19 19M5 19L6 18M18 6L19 5',
  plus: 'M5 12H19M12 5V19',
  clock: 'M21 12A9 9 0 1 1 3 12A9 9 0 1 1 21 12M12 7V12L16 14',
  stack: 'M2 7 12 2 22 7 12 12 2 7ZM2 12 12 17 22 12M2 17 12 22 22 17',
  play: 'M6 4Q6 3 7 4L20 12 7 20Q6 21 6 20Z',
  pause: 'M8 5V19M16 5V19',
  edit: 'M15 5L19 9M4 20L5 15 17 3Q18 2 19 3L21 5Q22 6 21 7L9 19Z',
  target: 'M21 12A9 9 0 1 1 12 3M17 12A5 5 0 1 1 12 7M12 12 21 3M17 4V7H20',
  bolt: 'M14 2 4 14H11L10 22 20 10H13Z',
  racket: 'M4 13C0 5 10 0 15 4C20 8 18 13 15 15L21 20 19 22 13 16Q8 19 4 13M6 15L15 6M19 3A1.5 1.5 0 1 0 22 3A1.5 1.5 0 1 0 19 3',
  timer: 'M20 14A8 8 0 1 1 4 14A8 8 0 1 1 20 14M12 10V14L15 12M9 2H15M12 2V5M20 5L18 8',
  mic: 'M9 5A3 3 0 1 1 15 5V12A3 3 0 1 1 9 12ZM5 11V12A7 7 0 0 0 19 12V11M12 19V22M9 22H15',
  close: 'M6 6 18 18M18 6 6 18',
  search: 'M17 10A7 7 0 1 1 3 10A7 7 0 1 1 17 10M15 15 21 21',
  check: 'M4 12 10 18 20 6',
  heart: 'M12 21 4 13C-3 5 7-1 12 6C17-1 27 5 20 13Z',
  reload: 'M4 4V10H10M4 10A8.5 8.5 0 1 1 5 17',
  sync: 'M20 11A8 8 0 0 0 6 5.3L3 8M3 3V8H8M4 13A8 8 0 0 0 18 18.7L21 16M21 21V16H16',
  download: 'M12 3V15L7 10M12 15L17 10M4 16V21H20V16',
  upload: 'M12 15V3L7 8M12 3L17 8M4 16V21H20V16',
  flag: 'M5 22V3M5 4Q8 1 13 4T21 4V14Q18 17 13 14T5 14',
  up: 'M5 16L12 9 19 16',
  down: 'M5 9L12 16 19 9',
  note: 'M5 3H16L20 7V21H5ZM9 11H16M9 15H14M12 3V7H19',
  cloud: 'M7 18H17A4 4 0 0 0 18 10.1A6 6 0 0 0 6.4 8.5A4.5 4.5 0 0 0 7 18Z',
  alert: 'M12 3 22 20H2ZM12 9V14M12 17.5V17.6',
  link: 'M10 14A4 4 0 0 0 15.7 14L18.5 11.2A4 4 0 0 0 12.8 5.5L11.5 6.8M14 10A4 4 0 0 0 8.3 10L5.5 12.8A4 4 0 0 0 11.2 18.5L12.5 17.2',
  speaker: 'M11 5 6 9H2V15H6L11 19ZM15.5 8.5A5 5 0 0 1 15.5 15.5M18.5 5.5A9 9 0 0 1 18.5 18.5',
  send: 'M22 2 11 13M22 2 15 22 11 13 2 9Z',
};

export const icon = (n, fill = false, cls = '') =>
  `<svg class="ico ${cls}" aria-hidden="true" viewBox="0 0 24 24" fill="${fill ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="${n === 'pause' ? 4 : 1.9}" stroke-linecap="round" stroke-linejoin="round"><path d="${PATHS[n] || PATHS.note}"/></svg>`;

export const LOGO_SVG = `<svg viewBox="0 0 42 42" aria-hidden="true"><path d="M8 10C14 2 29 1 35 9S37 25 31 30Q17 41 8 30T8 10" fill="var(--accent)"/><path d="M2 25Q14 32 40 10M7 34Q22 40 38 19" fill="none" stroke="var(--paper)" stroke-width="3"/><circle cx="27" cy="12" r="4.3" fill="#d4fc68"/></svg>`;

export const btn = (a, label, cls = 'btn', ic = '', extra = '') =>
  `<button type="button" class="${cls}" data-a="${esc(a)}" ${extra}>${ic ? icon(ic, ic === 'play') : ''}${label}</button>`;

export const ib = (a, i, l, cl = 'round') =>
  btn(a, '', cl, i, `aria-label="${esc(l)}" title="${esc(l)}"`);

export const tag = (t, c = '') => `<span class="tag ${c}">${esc(t)}</span>`;

export const hint = (t, c = '') => `<div class="note ${c}">${t}</div>`;

export const chip = (a, name, active) =>
  btn(a, esc(name), `chip${active ? ' active' : ''}`, '', `aria-pressed="${!!active}"`);

export const options = (arr, x, labels = []) =>
  arr.map((v, i) => `<option value="${esc(v)}" ${String(x ?? '') === String(v) ? 'selected' : ''}>${esc(labels[i] ?? v)}</option>`).join('');

export function heroArt() {
  return `<svg viewBox="0 0 420 340" aria-hidden="true" class="heroart">
<defs>
<linearGradient id="top" x1="0" x2=".95" y1="0" y2="1"><stop stop-color="#21b2a1"/><stop offset="1" stop-color="#086474"/></linearGradient>
<linearGradient id="rub" x1=".2" y1="0" x2=".85" y2=".9"><stop stop-color="#ff866c"/><stop offset=".45" stop-color="#fc574d"/><stop offset="1" stop-color="#c62b3e"/></linearGradient>
<linearGradient id="wood"><stop stop-color="#c38f5c"/><stop offset=".3" stop-color="#ffe2a8"/><stop offset="1" stop-color="#d89e67"/></linearGradient>
<radialGradient id="ball" cx=".28" cy=".2" r=".8"><stop stop-color="#fffdd5"/><stop offset=".47" stop-color="#edff91"/><stop offset="1" stop-color="#acd539"/></radialGradient>
<pattern id="grid" width="5" height="5" patternUnits="userSpaceOnUse"><path d="M0 5V0H5" fill="none" stroke="#bad9dd" stroke-width=".66"/></pattern>
<pattern id="speck" width="3" height="3" patternUnits="userSpaceOnUse"><circle cx="1" cy="1" r=".55" fill="#511026" opacity=".24"/></pattern>
</defs>
<g fill="none" stroke="#83e9d8" opacity=".13"><ellipse cx="249" cy="176" rx="192" ry="153" transform="rotate(-32 249 176)"/><ellipse cx="249" cy="176" rx="219" ry="173" transform="rotate(-32 249 176)"/><ellipse cx="249" cy="176" rx="249" ry="194" transform="rotate(-32 249 176)"/></g>
<g transform="translate(9 -6)"><path d="M65 190 265 277 471 173 471 187 265 295 65 205" fill="#06172d"/><path d="M65 190 265 277 265 290 65 204" fill="#0c4656"/><path d="M65 190 302 92 471 168 265 278Z" fill="url(#top)" stroke="#d3fff2" stroke-width="3" stroke-linejoin="round"/><path d="M165 234 386 130" stroke="#bce9e8" stroke-width="2"/>
<path d="M159 150 377 244V204L159 110Z" fill="#081f35"/><path d="M159 150 377 244V204L159 110Z" fill="url(#grid)"/><path d="M159 110 377 204" stroke="#ecfffa" stroke-width="4"/><path d="M159 109V150M377 203V246" stroke="#071626" stroke-width="6"/>
<ellipse cx="138" cy="185" rx="17" ry="6" fill="#042f3b" opacity=".5"/><path d="M291 113 Q205 5 137 177 Q99 72 44 100" fill="none" stroke="#d6ff6a" stroke-dasharray="6 7" stroke-width="2.6" stroke-linecap="round"/>
<circle cx="138" cy="164" r="16" fill="url(#ball)"/>
<g transform="translate(270 195) rotate(34)"><path d="M-14 40L14 40 18 128Q0 135 -18 128Z" fill="#6f4532" transform="translate(5 4)"/><ellipse rx="64" ry="71" cx="4" cy="6" fill="#0c1a28"/><ellipse rx="64" ry="71" cx="2" cy="3" fill="#f3b77b"/><ellipse rx="64" ry="71" fill="url(#rub)"/><ellipse rx="64" ry="71" fill="url(#speck)"/><path d="M-19 46Q0 53 19 46L15 67 18 128Q0 133 -18 128L-15 67Z" fill="url(#wood)"/><path d="M-9 49Q0 52 9 49L7 65 10 129H-10L-7 65Z" fill="#17283c"/><path d="M0 51V129" stroke="#549990" stroke-width="4"/><circle cy="107" r="5" fill="#f6d79c"/></g></g></svg>`;
}

// Native navigation keeps the tap as a browser user gesture. Never include a
// pairing hash, a training record or a token in the URL or in the referrer.
export function chatGPTLink(style, platform = globalThis.navigator?.userAgent || '') {
  const web = 'https://chatgpt.com/';
  const android = /Android/i.test(platform) && /Chrome\//.test(platform);
  const href = android
    ? 'intent://chatgpt.com/#Intent;scheme=https;package=com.openai.chatgpt;S.browser_fallback_url=' + encodeURIComponent(web) + ';end'
    : web;
  const label = 'Otevřít ChatGPT';
  const cls = style === 'icon' ? 'round green' : style === 'primary' ? 'btn primary full' : 'btn';
  return '<a class="chatgpt ' + cls + '" href="' + href + '" rel="noopener noreferrer" referrerpolicy="no-referrer"' +
    (android ? '' : ' target="_blank"') + ' aria-label="' + label + '" title="' + label + '">' +
    icon('mic') + (style === 'icon' ? '' : label) + '</a>';
}
