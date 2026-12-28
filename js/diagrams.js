import { DEFAULT_ROUTES, FIGURES } from './default-data.js';
import { btn, esc, hint, icon } from './utils.js';

const TABLE_BASE = `<path d="M56 19 H244 L278 181 H22 Z" fill="#087e82" stroke="#dcf4f3" stroke-width="2.6" stroke-linejoin="round"/><path d="M150 20V180" stroke="#a2d0d5" stroke-width="1.5"/><path d="M32 98H268" stroke="#0a344b" stroke-width="12"/><path d="M32 92H268" stroke="#e1faf9" stroke-width="2.6"/><path d="M33 99H267" stroke="#7198a4" stroke-width="7" stroke-dasharray="1 3"/>`;
const PLAYER_COLORS = ['#ff9b77', '#d9ff6b'];

/**
 * Recognizes stroke sequences in drill names such as "2× FH, 2× BH" or "2xFh, 2xBh".
 * Returns array of 'FH' | 'BH' strokes, or [] if not a pure stroke sequence.
 */
export function parseStrokeSequence(name) {
  const text = String(name || '').trim();
  if (!text) return [];
  const rx = /(?:(?:\b(\d+)\s*[x×]\s*)|\b)(FH|BH)\b/gi;
  const matches = [...text.matchAll(rx)];
  if (!matches.length) return [];
  // Ensure the name primarily describes strokes (avoid matching unrelated prose containing FH/BH)
  const stripped = text.replace(rx, '').replace(/[,;+\-–—→\/\s·]/g, '');
  if (stripped.length > 0) return [];
  const seq = [];
  for (const m of matches) {
    const count = Math.min(8, Math.max(1, Number(m[1] || 1)));
    const side = m[2].toUpperCase();
    for (let i = 0; i < count; i++) seq.push(side);
  }
  return seq;
}

export function getMoves(block) {
  if (!block) return [];
  if (Array.isArray(block.route) && block.route.length) return block.route;
  if (block.id === 'T1-06') {
    return [
      [2, 1, 1, 'Podej hladkým potahem z FH a přetoč pálku zpět.'],
      [1, 0, 0, 'Sparing vrací do BH.'],
      [0, 1, 1, 'Třetí míč zahraj do lokte.'],
    ];
  }
  if (block.id === 'T2-04' || block.id === 'T3-04') {
    return [
      [1, 2, 0, 'Sparing začne do širokého FH.'],
      [2, 1, 1, 'Vrať míč trávou a pálku dej před tělo.'],
      [1, 1, 0, 'Sparing změní směr na tělo.'],
      [1, 2, 1, 'Vyber FH nebo BH a připrav se na další míč.'],
    ];
  }
  if (block.id === 'T3-02') return DEFAULT_ROUTES.BH2;
  if (!block.topicCode) return [];
  return DEFAULT_ROUTES[block.topicCode === 'TA1' ? 'FH3' : block.topicCode] || [];
}

function computeLanes(moves) {
  const lines = moves.map(([a, z, me], i) => ({
    i,
    me: Number(me),
    zone: Number(me) ? [Number(z), Number(a)] : [Number(a), Number(z)],
    x: [],
  }));
  for (let end = 0; end < 2; end++) {
    for (let zone = 0; zone < 3; zone++) {
      const group = lines
        .filter(x => x.zone[end] === zone)
        .sort((a, b) => a.zone[1 - end] - b.zone[1 - end] || a.i - b.i);
      const mid = (end ? (group.length > 4 ? [83, 150, 217] : [67, 150, 233]) : [87, 150, 213])[zone];
      const spread = end ? (group.length > 4 ? 91 : 65) : 51;
      group.forEach((g, j) => {
        g.x[end] = mid + (j - (group.length - 1) / 2) * Math.min(31, spread / Math.max(1, group.length - 1));
      });
    }
  }
  return lines;
}

export function exerciseArt(block, small = false) {
  const f = FIGURES[block.id];
  if (!f) {
    return `<svg viewBox="0 0 300 200" aria-hidden="true"><rect width="300" height="200" rx="16" fill="#102c40"/><text x="150" y="108" text-anchor="middle" fill="#d9ff6b" font-size="24" font-weight="700">${esc(block.dose || block.plan || 'Mimo stůl')}</text></svg>`;
  }
  const [x, y, w, h] = small && f[6] ? f[6] : f;
  const mask = (f[5] || []).map(([a, b, c, d]) => `<rect x="${a}" y="${b}" width="${c}" height="${d}" fill="white"/>`).join('');
  const poster = block.id.startsWith('B-') ? 'posterB' : 'posterA';
  return `<svg class="exerciseArt" viewBox="${x} ${y} ${w} ${h}" preserveAspectRatio="xMidYMid meet" ${small ? 'aria-hidden="true"' : `role="img" aria-label="${esc(`${block.name} · ${f[4]}`)}"`}><svg x="${x}" y="${y}" width="${w}" height="${h}" viewBox="${x} ${y} ${w} ${h}" overflow="hidden"><use href="#${poster}"/>${mask}</svg></svg>`;
}

export function renderCourtSvg(block, index = -1, small = false) {
  if (!block.minutes && (FIGURES[block.id] || block.dose)) {
    return exerciseArt(block, small);
  }
  const m = getMoves(block);
  const route = computeLanes(m);
  const whole = index < 0;
  const layer = [];
  const labels = [];
  let caption = 'Pohled od hráče. Vlevo bekhend, vpravo forhend.';

  for (const l of route) {
    const { me, i, x } = l;
    const selected = whole || index === i;
    const x1 = x[me];
    const y1 = me ? 164 : 36;
    const x2 = x[1 - me];
    const y2 = me ? 36 : 164;
    const angle = Math.atan2(y2 - y1, x2 - x1);
    const dx = Math.cos(angle);
    const dy = Math.sin(angle);
    const d = `M${x1} ${y1}L${x2 - dx * 10} ${y2 - dy * 10}`;
    const color = PLAYER_COLORS[me];
    const thickness = small ? 5.3 : whole ? 3.5 : 4.1;
    const stroke = `<g opacity="${selected ? 1 : .14}"><path d="${d}" stroke="#0b3748" stroke-width="${thickness + 2}" opacity=".72"/><path d="${d}" stroke="${color}" stroke-width="${thickness}" ${me ? '' : 'stroke-dasharray="8 4"'}/><path transform="translate(${x2} ${y2}) rotate(${angle * 180 / Math.PI})" d="M0 0 L-16 -7 L-13 0 L-16 7 Z" fill="${color}" stroke="#123b47" stroke-width=".7"/></g>`;
    if (selected) layer.push(stroke); else layer.unshift(stroke);
    if (selected) {
      labels.push(
        `<circle cx="${x1}" cy="${y1}" r="${small ? 5 : m.length > 4 ? 8.6 : 10.4}" fill="${color}" stroke="#102c40" stroke-width="1.35"/>` +
        (small ? '' : `<text x="${x1}" y="${y1 + 4.4}" font-size="${m.length > 4 ? 12 : 13.2}" fill="#102c40" font-weight="700" text-anchor="middle">${i + 1}</text>`)
      );
      caption += ` ${i + 1}. ${m[i][3] || ''}`;
    }
  }

  const seq = !m.length ? parseStrokeSequence(block.name) : [];
  const labelText = seq.length
    ? seq.join(' → ')
    : block.topicCode === 'ZA1'
      ? (block.plan === 'T3' ? '9:9' : '7:7')
      : block.name === 'Zápas' ? '0:0' : (block.topicCode || 'BH / FH');
  const fontSize = labelText.length > 10 ? 18 : 30;
  const boxW = labelText.length > 10 ? 228 : 138;
  const boxX = (300 - boxW) / 2;
  const center = m.length
    ? ''
    : `<rect x="${boxX}" y="69" width="${boxW}" height="62" rx="14" fill="#102c40"/><text x="150" y="109" text-anchor="middle" fill="#d9ff6b" font-size="${fontSize}" font-weight="700">${esc(labelText)}</text>`;
  return `<svg viewBox="0 0 300 200" ${small ? 'aria-hidden="true"' : `role="img" aria-label="${esc(caption)}"`}>${TABLE_BASE}${layer.join('')}${labels.join('')}${center}</svg>`;
}

export function renderGraphic(block, step = -1) {
  if (!block.minutes && (FIGURES[block.id] || block.dose)) {
    const f = FIGURES[block.id];
    const guideText = block.hint || (f ? f[4] : '');
    return `${FIGURES[block.id] ? `<div class="picture">${exerciseArt(block)}</div>` : ''}
      <div class="loadline"><strong>${esc(block.dose || 'Mimo stůl')}</strong>${block.rest ? `<span>${icon('timer')} Pauza ${esc(block.rest)}</span>` : ''}</div>
      ${guideText ? `<p class="guide">${esc(guideText)}</p>` : ''}
      ${hint('Zajisti vozík proti pohybu i převrácení. Při bolesti cvičení přeruš.', 'warn')}`;
  }

  const m = getMoves(block);
  if (!m.length) {
    const seq = parseStrokeSequence(block.name);
    if (seq.length) {
      return `<div class="dia">${renderCourtSvg(block)}<div class="legend">Pořadí vlastních úderů: ${esc(seq.join(' → '))}</div></div>
        ${hint('Téma, rotace, směry i návraty sparinga jsou zatím neurčené. Chceš-li vykreslit celou výměnu se šipkami, použij <b>Upravit → Doplnit výměnu</b>.')}`;
    }
    const legend = block.topicCode === 'ZA1'
      ? (block.plan === 'T3' ? '9:9 · 10:8 · 8:10' : '7:7 · 9:9')
      : block.name === 'Zápas' ? 'Volná hra' : 'Cvičení bez pevného pořadí úderů';
    return `<div class="dia">${renderCourtSvg(block)}<div class="legend">${esc(legend)}</div></div>`;
  }

  const whole = step < 0;
  const row = m[step];
  const last = step === m.length - 1;
  const description = m
    .map((r, i) => `<div class="shot${!whole && i !== step ? ' mutedshot' : ''}" ${step === i ? 'aria-current="step"' : ''}><b class="shotNumber side${r[2]}">${i + 1}</b><span>${esc(r[3])}</span></div>`)
    .join('');
  const nav = (dir, action, label) =>
    btn(
      `step:${action}`,
      `<svg viewBox="0 0 24 24" class="ico" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="${dir < 0 ? 'M15 5L8 12L15 19' : 'M9 5L16 12L9 19'}"/></svg>`,
      'navshot',
      '',
      `aria-label="${label}" title="${label}" data-dir="${dir}"`
    );

  return `<div class="rally">
    <div class="dia">
      <div class="legend"><span><i class="dot other"></i> Sparing</span></div>
      ${renderCourtSvg(block, step)}
      <div class="legend"><span>BH</span><span><i class="dot"></i> Ty</span><span>FH</span></div>
    </div>
    <div class="shotbar">
      ${nav(-1, whole ? m.length - 1 : step - 1, whole ? 'Poslední úder' : step === 0 ? 'Celá výměna' : 'Předchozí úder')}
      <div aria-live="polite">
        ${whole ? 'Celá výměna' : `${row[2] ? 'Ty' : 'Sparing'} · ${step + 1} z ${m.length}`}
        ${whole ? `<small>${m.length}${m.length < 5 ? ' údery' : ' úderů'} · ukázka</small>` : btn('step:-1', 'Celá výměna', 'overview')}
      </div>
      ${nav(1, last ? -1 : step + 1, last ? 'Celá výměna' : whole ? 'První úder' : 'Další úder')}
    </div>
  </div>
  <div class="shotlist">${description}</div>`;
}
