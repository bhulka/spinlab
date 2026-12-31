import { BASE_PLANS, SHORT_PLAN_NAMES } from './default-data.js';
import { renderCourtSvg } from './diagrams.js';
import { isSyncConfigured } from './sync.js';
import { btn, chatGPTLink, chip, day, displayId, esc, fmt, heroArt, hint, ib, icon, normalize, options, pretty, tag } from './utils.js';

export const DRILL_ALIASES = {
  PR1: 'Z trávy na bekhend',
  BH3: 'Dva bekhendy za sebou',
  TA3: 'Tlak do forhendu',
  FH3: 'Aktivní forhend',
  PI3: 'Příjem a čtvrtý míč',
  PO2: 'Podání a třetí míč',
  TA1: 'Čtení rotace na FH',
};

export function getBlockById(S, id) {
  return S.blocks.find(b => b.id === id);
}

export function getTopicByCode(S, code) {
  return S.topics.find(t => t.code === code);
}

export function getTopicName(S, code) {
  const t = getTopicByCode(S, code);
  return t ? t.name : (code || 'Obecné téma');
}

export function drillTitle(b) {
  if (!b) return '';
  if (b.custom) return b.name;
  return DRILL_ALIASES[b.topicCode] && b.minutes ? b.name : b.name;
}

export function formatBlockTime(b) {
  return b.minutes ? `${b.minutes} min` : (b.dose || 'Série');
}

export function getPlanById(S, id) {
  if (Object.hasOwn(BASE_PLANS, id)) {
    const list = S.blocks
      .filter(b => b.plan === id && b.active !== false)
      .sort((a, b) => (a.order || 999) - (b.order || 999));
    return { id, name: BASE_PLANS[id], list, custom: false };
  }
  const c = S.customPlans.find(x => x.id === id);
  if (c) {
    const list = c.list
      .map(x => {
        const blk = getBlockById(S, x.id);
        return blk ? { ...blk, minutes: x.minutes ?? blk.minutes } : null;
      })
      .filter(Boolean);
    return { id: c.id, name: c.name, list, custom: true };
  }
  return getPlanById(S, 'T1');
}

export function planDuration(p) {
  const m = p.list.reduce((sum, b) => sum + (Number(b.minutes) || 0), 0);
  if (p.id === 'A') return '25–30 min';
  if (p.id === 'B') return '25 min';
  if (m) return `${m} min${p.list.some(b => !b.minutes) ? ' + série' : ''}`;
  return 'Podle sérií';
}

export function itemRow(b, action, priority = false, subtitle = '', extraClass = '') {
  return btn(
    action,
    `<div class="thumb">${renderCourtSvg(b, -1, true)}</div>
     <span class="grow">
       ${priority && b.priority ? `<span class="priority p${b.priority}">Priorita ${b.priority}</span>` : ''}
       <strong>${esc(b.name)}</strong>
       ${subtitle ? `<span class="sm">${esc(subtitle)}</span>` : ''}
     </span>
     <span class="time">${b.minutes ? icon('clock') : ''}${esc(formatBlockTime(b))}</span>`,
    `itemrow ${extraClass}`.trim()
  );
}

export function trainingRow(S, tr) {
  const trRatings = S.ratings.filter(r => r.trainingId === tr.id);
  const topics = [...new Set(trRatings.map(r => getTopicName(S, r.topicCode)))];
  const sub = [
    displayId(tr.id),
    tr.partOfDay,
    topics.join(' · ') || tr.partner || '',
  ].filter(Boolean).join(' · ');
  return btn(
    `log:${tr.id}`,
    `<span class="day"><b>${Number((tr.date || '01').slice(8))}.</b>${fmt(tr.date, { month: 'short' })}</span>
     <span class="grow">
       <strong>${esc(tr.name || 'Trénink')}</strong>
       <span class="sm">${esc(sub)}</span>
     </span>
     <span class="time">${pretty(tr.minutes)}</span>`,
    'itemrow'
  );
}

function statusTagClass(st) {
  if (st === 'Otevřený') return 'orange';
  if (st === 'Řeší se') return 'amber';
  return '';
}

export function problemCard(S, pr) {
  const drillsHtml = (pr.drills || []).map(id => {
    const blk = getBlockById(S, id);
    return btn(`detail:${id}`, esc(blk ? `${id} · ${blk.name}` : id), 'chip', 'racket');
  }).join('');

  const historyHtml = (pr.history || []).length
    ? `<div class="timeline">${pr.history.map(line => `<div class="timeline-item">${esc(line)}</div>`).join('')}</div>`
    : '<p class="sm">Zatím bez časových záznamů vývoje.</p>';

  return `<article class="card pad stack">
    <div class="between wraprow">
      <div class="chips">
        ${tag(displayId(pr.id), 'muted')}
        ${pr.topicCode ? tag(`${pr.topicCode} · ${getTopicName(S, pr.topicCode)}`, 'lav') : ''}
        ${pr.context ? tag(pr.context, 'muted') : ''}
      </div>
      ${tag(pr.status || 'Otevřený', statusTagClass(pr.status))}
    </div>
    <div>
      <h3>${esc(pr.finding)}</h3>
      <span class="meta">Vznik: ${fmt(pr.createdDate)}${pr.firstTrainingId ? ` (${pr.firstTrainingId})` : ''}${pr.updatedAt ? ` · Změna: ${esc(pr.updatedAt)}` : ''}</span>
    </div>
    <div class="problem-grid">
      <div class="phase-box"><div class="meta">Upřesnění</div><div>${esc(pr.detail || 'Zatím nedoplněno')}</div></div>
      <div class="phase-box"><div class="meta">Příčina</div><div>${esc(pr.cause || 'Zatím neznámá')}</div></div>
      <div class="phase-box" style="grid-column:1/-1"><div class="meta">Jak ověřit v zápase</div><div>${esc(pr.verification || 'Zatím neurčeno')}</div></div>
    </div>
    ${drillsHtml ? `<div class="stack tiny"><div class="meta">Doporučené cvičení</div><div class="chips">${drillsHtml}</div></div>` : ''}
    <details>
      <summary class="sm" style="cursor:pointer;font-weight:700">Vývoj problému (${(pr.history || []).length})</summary>
      <div style="margin-top:10px">${historyHtml}</div>
    </details>
    <div class="between wraprow">
      <div class="chips">
        ${btn(`addprobnote:${pr.id}`, 'Přidat vývoj', 'mini', 'plus')}
        ${btn(`newblockfromprob:${pr.id}`, 'Vytvořit cvičení', 'mini', 'racket')}
        ${btn(`newprepfromprob:${pr.id}`, 'Naplánovat trénink', 'mini', 'calendar')}
      </div>
      <div class="chips">
        ${btn(`editprob:${pr.id}`, 'Upravit', 'link', 'edit')}
        ${pr.status !== 'Vyřešený'
          ? btn(`probstatus:${pr.id}:Vyřešený`, 'Uzavřít', 'link', 'check')
          : btn(`probstatus:${pr.id}:Řeší se`, 'Znovu otevřít', 'link', 'reload')}
      </div>
    </div>
  </article>`;
}

export function renderHome(S, ui) {
  const upcoming = S.prepared.filter(p => p.status === 'Naplánovaný');
  const nextPrep = upcoming[0] || null;
  const p = getPlanById(S, S.currentPlan);
  const active = S.active;
  const todayStr = fmt(day(), { weekday: 'long', day: 'numeric', month: 'long' });

  let sorted = p.list.filter(b => b.priority).sort((a, b) => a.priority - b.priority);
  if (!sorted.length || p.custom) sorted = p.list.slice(0, 3);

  const openProblems = S.problems.filter(x => x.status !== 'Vyřešený');
  const mainGoals = S.goals.filter(g => g.active !== false && g.priority === 'Hlavní');
  const recent = S.trainings[0] || null;
  const pendingCount = (S.sync.pendingReviews || []).length;
  const autoSummary = S.sync.lastAutoSummary || [];

  // Hero shows active workout > next upcoming prepared training (Pxxxx) > selected template plan
  let heroHtml = '';
  if (active) {
    heroHtml = `<section class="hero">${heroArt()}
      <div class="kicker">${tag('▶')} Probíhá trénink</div>
      <h2>${esc(active.name)}</h2>
      <div class="metaLine"><span>${icon('stack')}Cvičení ${active.i + 1} z ${active.list.length}</span></div>
      <div class="actions">
        ${btn('resume', 'Pokračovat', 'btn lime', 'play')}
        ${btn('end', 'Ukončit', 'lightlink')}
      </div></section>`;
  } else if (nextPrep) {
    const blkCount = (nextPrep.blockIds || []).length;
    heroHtml = `<section class="hero">${heroArt()}
      <div class="kicker">${tag(nextPrep.id)} Připravovaný trénink · ${esc(fmt(nextPrep.date, { day: 'numeric', month: 'short' }))}${nextPrep.partOfDay ? ` · ${esc(nextPrep.partOfDay)}` : ''}</div>
      <h2>${esc(nextPrep.name || 'Připravený trénink')}</h2>
      <div class="metaLine">
        ${nextPrep.minutes ? `<span>${icon('clock')}${nextPrep.minutes} min</span>` : ''}
        ${blkCount ? `<span>${icon('stack')}${blkCount} ${blkCount === 1 ? 'blok' : blkCount < 5 ? 'bloky' : 'bloků'}</span>` : ''}
        ${nextPrep.problemId ? `<span>${icon('flag')}Řeší ${esc(nextPrep.problemId)}</span>` : ''}
      </div>
      ${nextPrep.sparringHint ? `<p style="margin-top:12px;max-width:65%;font-size:.92rem;color:#dceaf2">${esc(nextPrep.sparringHint)}</p>` : ''}
      <div class="actions">
        ${btn(`startprep:${nextPrep.id}`, 'Zahájit přípravu', 'btn lime', 'play')}
        ${btn(`editprep:${nextPrep.id}`, 'Upravit', 'lightlink', 'edit')}
        ${btn('page:1', 'Všechny plány', 'lightlink', 'calendar')}
      </div></section>`;
  } else {
    heroHtml = `<section class="hero">${heroArt()}
      <div class="kicker">${tag(p.custom ? 'Můj' : p.id)} Dnešní plán</div>
      <h2>${esc(p.name)}</h2>
      <div class="metaLine"><span>${icon('clock')}${planDuration(p)}</span><span>${icon('stack')}${p.list.length} cvičení</span></div>
      <div class="actions">
        ${btn(`start:${p.id}`, 'Zahájit trénink', 'btn lime', 'play')}
        ${btn('page:1', 'Změnit plán', 'lightlink', 'calendar')}
      </div></section>`;
  }

  return `<div class="heading">
      <div class="titleline"><h1>Dnes</h1><span class="date">${esc(todayStr.charAt(0).toUpperCase() + todayStr.slice(1))}</span></div>
      ${btn('new', 'Zapsat trénink', 'btn primary', 'plus')}
    </div>
    ${pendingCount ? `<div class="card pad stack" style="margin-bottom:18px;border-color:var(--warn)">
      <div class="between wraprow">
        <div class="row"><span class="tile orange">${icon('alert')}</span><div><h3>Zápisy čekají na kontrolu (${pendingCount})</h3><p class="sm">Opatrnější poloautomat zastavil opravy uložených hodnot, uzavření problému nebo nejasnosti.</p></div></div>
        ${btn('reviews', 'Zkontrolovat nyní', 'btn primary', 'check')}
      </div>
    </div>` : ''}
    ${autoSummary.length ? `<div class="note accent" style="margin-bottom:18px">
      <div class="between wraprow">
        <div><b>Automaticky převzato (${autoSummary.length})</b>${autoSummary.map(a => esc(a.summary)).join(' · ')}</div>
        ${btn('clearauto', 'Skrýt', 'link')}
      </div>
    </div>` : ''}
    <div class="grid">
      <div class="stack">
        ${heroHtml}
        <section class="section">
          <div class="between sectiontitle">
            <h2>${p.custom || !p.id.startsWith('T') ? `Cvičení v plánu ${esc(p.name)}` : `Prioritní cvičení (${esc(p.id)})`}</h2>
            ${btn(`plan:${p.id}`, 'Celý plán', 'link')}
          </div>
          <div class="card">
            ${sorted.map(b => itemRow(b, p.custom ? `custdetail:${p.list.indexOf(b)}` : `detail:${b.id}`, !!b.priority && !p.custom, p.custom || !b.priority ? b.id : '')).join('')}
          </div>
        </section>
        ${p.id.startsWith('T') ? btn(`quick:${p.id}`, `<span class="tile soft">${icon('timer')}</span><span class="grow"><strong>Jen 10 minut po rozehrání?</strong><span class="sm">Krátké zadání pro sparinga</span></span>`, 'card itemrow') : ''}
      </div>
      <aside class="stack">
        <div class="pad card sidebox">
          <div class="between"><h2>Moje hlavní cíle</h2>${ib('goals', 'target', 'Všechny cíle', 'round green')}</div>
          ${(mainGoals.length ? mainGoals : S.goals.slice(0, 2)).map((g, i) =>
            btn(
              `filter:${g.id}`,
              `<span class="tile ${i % 2 ? 'lav' : 'soft'}">${icon(i % 2 ? 'racket' : 'bolt')}</span>
               <span class="grow"><h3>${esc(g.title)}</h3><span class="sm">${esc(g.id)} · ${esc((g.codes || []).join(', '))}</span></span>`,
              'goal full textleft'
            )
          ).join('')}
        </div>
        ${openProblems.length ? `<div class="card pad stack">
          <div class="between"><h2>Otevřené problémy (${openProblems.length})</h2>${tag(openProblems[0].id, 'orange')}</div>
          <p><strong>${esc(openProblems[0].finding)}</strong></p>
          ${openProblems[0].verification ? `<p class="sm">Ověření: ${esc(openProblems[0].verification)}</p>` : ''}
          ${btn('issues', 'Otevřít životní cyklus problémů', 'link')}
        </div>` : ''}
        <div class="card pad stack sidebox">
          <div class="row"><span class="tile soft">${icon('mic')}</span><div><h2>ChatGPT a deník</h2><span class="meta">${S.sync.pilotLocalOnly ? 'Lokální pilot' : isSyncConfigured(S) ? (S.sync.lastSyncAt ? `Poslední synchronizace ${esc(S.sync.lastSyncAt)}` : 'Připraveno k synchronizaci') : 'Lokální režim (bez připojení)'}</span></div></div>
          <div class="stack smallspace">
            <p class="sm">V ChatGPT klepni na vlnky a řekni „Použij SpinLab a načti můj deník.“</p>
            ${S.sync.pilotLocalOnly || !isSyncConfigured(S)
              ? '<p class="meta">ChatGPT nevidí záznamy uložené jen v tomto zařízení.</p>'
              : S.sync.dirty ? '<p class="note amber">Máš neodeslané změny. Pro aktuální přehled nejprve synchronizuj deník.</p>'
              : '<p class="meta">Připojený doplněk čte výběr z tabulky s několikaminutovým zpožděním.</p>'}
            ${S.sync.pendingReviews?.length ? '<p class="note amber">Návrhy čekají na kontrolu. Doplněk uvidí změny až po schválení a synchronizaci.</p>' : ''}
            ${chatGPTLink('primary')}
            ${isSyncConfigured(S) ? btn('sync', ui.syncing ? 'Synchronizuji…' : 'Synchronizovat s Diskem', 'btn full', 'sync', ui.syncing ? 'disabled' : '') : btn('settings', 'Připojit Google Tabulku', 'btn full', 'cloud')}
          </div>
        </div>
        ${recent ? `<div class="card"><div class="pad"><h3>Poslední trénink</h3></div>${trainingRow(S, recent)}</div>` : ''}
        <div class="badge">${icon(ui.localOk ? 'check' : 'flag')}${ui.localOk ? 'Offline úložiště v zařízení aktivní' : 'Dočasný režim · exportuj zálohu'}</div>
      </aside>
    </div>`;
}

export function renderPlans(S) {
  const upcoming = S.prepared.filter(p => p.status === 'Naplánovaný');
  const pastPrep = S.prepared.filter(p => p.status !== 'Naplánovaný').slice(0, 5);

  const prepSection = `<section class="stack" style="margin-bottom:26px">
    <div class="between">
      <h2>Připravované tréninky (Příprava · Pxxxx)</h2>
      ${btn('newprep', 'Naplánovat trénink', 'mini', 'plus')}
    </div>
    ${upcoming.length ? `<div class="cols">${upcoming.map(pr => `
      <div class="card pad stack">
        <div class="between wraprow">
          <div class="chips">${tag(pr.id, 'lav')}${tag(fmt(pr.date, { day: 'numeric', month: 'short' }), '')}${pr.partOfDay ? tag(pr.partOfDay, 'muted') : ''}</div>
          ${pr.problemId ? tag(`Řeší ${pr.problemId}`, 'orange') : ''}
        </div>
        <h3>${esc(pr.name || 'Připravovaný trénink')}</h3>
        <div class="sm">${(pr.blockIds || []).length ? `Bloky: ${esc(pr.blockIds.join(', '))}` : ''}${pr.minutes ? ` · ${pr.minutes} min` : ''}</div>
        ${pr.sparringHint ? `<p class="sm">${esc(pr.sparringHint)}</p>` : ''}
        <div class="between wraprow">
          ${btn(`startprep:${pr.id}`, 'Zahájit', 'btn primary', 'play')}
          <div class="chips">
            ${btn(`editprep:${pr.id}`, 'Upravit', 'link', 'edit')}
            ${btn(`cancelprep:${pr.id}`, 'Zrušit', 'link danger')}
          </div>
        </div>
      </div>`).join('')}</div>` : hint('Zatím nemáš naplánovaný žádný konkrétní trénink. Nový trénink vytvoříš tlačítkem výše.')}
    ${pastPrep.length ? `<details><summary class="sm" style="cursor:pointer">Dříve odehrané / zrušené přípravy (${pastPrep.length})</summary>
      <div class="card" style="margin-top:8px">${pastPrep.map(pr => `<div class="itemrow">
        <span class="grow"><strong>${esc(pr.id)} · ${esc(pr.name)}</strong><span class="sm">${fmt(pr.date)}${pr.trainingId ? ` → ${pr.trainingId}` : ''}</span></span>
        ${tag(pr.status, pr.status === 'Odehraný' ? '' : 'muted')}
      </div>`).join('')}</div></details>` : ''}
  </section>`;

  const templateSections = ['U stolu', 'Mimo stůl', 'Vlastní sestavy'].map((label, i) => {
    const list = [['T1', 'T2', 'T3'], ['A', 'B'], S.customPlans.map(c => c.id)][i];
    if (!list.length) return '';
    return `<h2 style="margin:12px 0">${label}</h2>
      <section class="plans cols" style="margin-bottom:26px">
        ${list.map(id => {
          const p = getPlanById(S, id);
          return btn(
            `plan:${id}`,
            `<div class="between full"><span class="plancode p${id}">${i === 2 ? icon('stack') : esc(id)}</span>${S.currentPlan === id ? tag('Dnešní plán') : ''}</div>
             <h2>${esc(p.name)}</h2>
             <span class="sm">${planDuration(p)} · ${p.list.length} cvičení</span>`,
            'card plan'
          );
        }).join('')}
      </section>`;
  }).join('');

  return `<div class="heading">
      <div class="titleline"><h1>Tréninky</h1></div>
      ${btn('make', 'Vlastní sestava', 'btn primary', 'plus')}
    </div>
    ${prepSection}
    ${templateSections}`;
}

export function renderCatalog(S, ui) {
  const areas = [...new Set(S.topics.filter(t => t.active !== false).map(t => t.area))];
  const goalOpts = S.goals.filter(g => g.active !== false).map(g => g.id);
  const goalLabels = S.goals.filter(g => g.active !== false).map(g => `${g.id} · ${g.title}`);

  return `<div class="heading">
      <div class="titleline"><h1>Cvičení a témata</h1></div>
      <div class="chips">
        ${btn('newtopic', 'Nové téma', 'btn', 'plus')}
        ${btn('newblock', 'Nové cvičení', 'btn primary', 'plus')}
      </div>
    </div>
    <div class="stack">
      <div class="filters">
        <div class="search">${icon('search')}<input id="query" type="search" aria-label="Hledat cvičení" placeholder="Hledat cvičení, kód nebo téma" value="${esc(ui.query)}"></div>
        <select id="area" aria-label="Filtr oblasti">
          ${options(
            ['Vše', 'Oblíbené', 'Vlastní', ...goalOpts, ...areas],
            ui.filter,
            ['Všechny oblasti', '♥ Oblíbené', '★ Vlastní / upravená', ...goalLabels, ...areas]
          )}
        </select>
      </div>
      <div id="results">${renderCatalogResultsHtml(S, ui)}</div>
    </div>`;
}

export function renderCatalogResultsHtml(S, ui) {
  const activeBlocks = S.blocks.filter(b => b.active !== false);
  const q = normalize(ui.query);
  const hits = activeBlocks.filter(b => {
    const t = getTopicByCode(S, b.topicCode) || {};
    const goalMatch = S.goals.some(g => g.id === ui.filter && (g.codes || []).includes(b.topicCode));
    const filterOk =
      ui.filter === 'Vše' ||
      (ui.filter === 'Oblíbené' && S.marks.includes(b.id)) ||
      (ui.filter === 'Vlastní' && b.custom) ||
      ui.filter === t.area ||
      goalMatch;
    if (!filterOk) return false;
    if (!q) return true;
    return normalize([b.id, b.name, b.hint, b.topicCode, t.area, t.name, b.planName].join(' ')).includes(q);
  });

  if (!hits.length) {
    return `<p class="sm" style="margin-bottom:12px">Nalezeno 0 z ${activeBlocks.length} cvičení</p>` +
      hint(ui.filter === 'Oblíbené' ? 'Oblíbená cvičení označ srdcem v detailu.' : 'Zkus jiný výraz nebo zruš filtr.') +
      btn('filter:Vše', 'Zobrazit vše', 'link');
  }

  return `<p class="sm" style="margin-bottom:12px">Nalezeno ${hits.length} z ${activeBlocks.length} cvičení</p>
    <div class="catlist">
      ${hits.map(b => {
        const sub = `${S.marks.includes(b.id) ? '♥ ' : ''}${b.custom ? '★ ' : ''}${b.id} · ${SHORT_PLAN_NAMES[b.plan] || b.planName || b.plan}`;
        return itemRow(b, `detail:${b.id}`, false, sub, 'card');
      }).join('')}
    </div>`;
}

export function renderJournal(S, ui) {
  const totalMinutes = S.trainings.reduce((sum, t) => sum + (Number(t.minutes) || 0), 0);
  const withMatches = S.trainings.filter(t => t.matches === 'Ano').length;
  const openProblems = S.problems.filter(p => p.status !== 'Vyřešený');

  let content = '';
  if (ui.journalTab === 'Historie') {
    content = S.trainings.length
      ? `<div class="card">${S.trainings.map(t => trainingRow(S, t)).join('')}</div>`
      : `<div class="empty card"><div class="tile soft">${icon('book')}</div><h2>Zatím tu nejsou tréninky</h2><p class="sub">Zapiš trénink ručně nebo synchronizuj Google Tabulku.</p>${btn('new', 'Zapsat trénink', 'btn primary', 'plus')}</div>`;
  } else if (ui.journalTab === 'Problémy') {
    const filtered = S.problems.filter(p =>
      ui.probFilter === 'all' ? true : ui.probFilter === 'done' ? p.status === 'Vyřešený' : p.status !== 'Vyřešený'
    );
    content = `<div class="between wraprow">
        <div class="chips">
          ${chip('probfilter:active', `Aktivní (${openProblems.length})`, ui.probFilter === 'active')}
          ${chip('probfilter:done', `Vyřešené (${S.problems.length - openProblems.length})`, ui.probFilter === 'done')}
          ${chip('probfilter:all', `Vše (${S.problems.length})`, ui.probFilter === 'all')}
        </div>
        ${btn('newprob', 'Nový problém', 'mini', 'plus')}
      </div>
      ${filtered.length
        ? `<div class="stack">${filtered.map(pr => problemCard(S, pr)).join('')}</div>`
        : `<div class="card empty"><h3>Žádné problémy v tomto filtru</h3><p class="sub">Dlouhodobé herní potíže ze zápasů můžeš sledovat od zjištění přes příčinu až po ověření v zápase.</p>${btn('newprob', 'Založit problém', 'btn primary', 'plus')}</div>`}`;
  } else if (ui.journalTab === 'Statistiky') {
    const topicIds = [...new Set(S.ratings.map(r => r.topicCode).filter(Boolean))]
      .sort((a, b) => S.ratings.filter(r => r.topicCode === b).length - S.ratings.filter(r => r.topicCode === a).length);
    const rowsHtml = topicIds.map(code => {
      const list = S.ratings.filter(r => r.topicCode === code);
      const trCount = new Set(list.map(r => r.trainingId)).size;
      const avgOf = ctx => {
        const vals = list.filter(r => r.context === ctx && Number(r.grade) > 0).map(r => Number(r.grade));
        return vals.length ? (vals.reduce((s, n) => s + n, 0) / vals.length) : null;
      };
      const exAvg = avgOf('Cvičení');
      const mAvg = avgOf('Zápas');
      const gap = exAvg !== null && mAvg !== null && (exAvg - mAvg) >= 1.2;
      const openCnt = S.problems.filter(p => p.topicCode === code && p.status !== 'Vyřešený').length;
      const parts = [
        exAvg !== null ? `Cvičení ${exAvg.toLocaleString('cs-CZ', { maximumFractionDigits: 1 })}/5` : '',
        mAvg !== null ? `Zápas ${mAvg.toLocaleString('cs-CZ', { maximumFractionDigits: 1 })}/5` : '',
        openCnt ? `${openCnt} aktivní problém` : '',
      ].filter(Boolean).join(' · ') || 'Bez známek';
      return `<div class="itemrow">
        <div class="grow">
          <strong>${esc(code)} · ${esc(getTopicName(S, code))}</strong>
          <span class="sm">${esc(parts)}</span>
        </div>
        <div class="chips">
          ${gap ? tag('Rozdíl v zápase', 'orange') : ''}
          ${tag(`${trCount}×`)}
        </div>
      </div>`;
    }).join('');
    content = `<div class="card pad stack">
      <h2>Četnost témat a srovnání Cvičení vs. Zápas</h2>
      <p class="sm">Stejné metriky se při synchronizaci automaticky propisují do listu <b>Statistiky</b>.</p>
      ${rowsHtml ? `<div class="card">${rowsHtml}</div>` : '<p class="sm">Zatím bez hodnocení témat.</p>'}
    </div>`;
  } else {
    // Cíle
    content = `<div class="between wraprow">
        <h2>Dlouhodobé cíle a priority</h2>
        ${btn('newgoal', 'Přidat cíl', 'mini', 'plus')}
      </div>
      <div class="cols plans">
        ${S.goals.map(g => `<div class="card pad stack">
          <div class="between">
            ${tag(`${g.id} · ${g.priority === 'Hlavní' ? 'Hlavní cíl' : g.priority}`, g.priority === 'Hlavní' ? '' : 'lav')}
            ${btn(`editgoal:${g.id}`, 'Upravit', 'link', 'edit')}
          </div>
          <h3>${esc(g.title)}</h3>
          <p class="sm">${esc(g.metric)}</p>
          ${(g.codes || []).length ? `<div class="chips">${g.codes.map(c => tag(c, 'muted')).join('')}</div>` : ''}
        </div>`).join('')}
      </div>`;
  }

  return `<div class="heading">
      <div class="titleline"><h1>Deník</h1></div>
      ${btn('new', 'Zapsat trénink', 'btn primary', 'plus')}
    </div>
    <div class="stack">
      <div class="stats">
        <div class="card stat"><small>Tréninky</small><b>${S.trainings.length}</b></div>
        <div class="card stat"><small>Celkem</small><b>${pretty(totalMinutes)}</b></div>
        <div class="card stat"><small>Se zápasy</small><b>${withMatches}</b></div>
        <div class="card stat"><small>Aktivní problémy</small><b>${openProblems.length}</b></div>
      </div>
      <div class="chips">
        ${['Historie', 'Problémy', 'Statistiky', 'Cíle'].map(t =>
          chip(`tab:${t}`, t === 'Problémy' && openProblems.length ? `Problémy (${openProblems.length})` : t, ui.journalTab === t)
        ).join('')}
      </div>
      ${content}
    </div>`;
}
