import { BASE_PLANS } from './default-data.js';
import {
  computeMergedVolnaId,
  isAudioRecordingSupported,
  isSpeechRecognitionSupported,
  isSpeechSynthesisSupported,
  previewCoachProposal,
} from './coach.js';
import { getMoves, renderGraphic } from './diagrams.js';
import { isSyncConfigured } from './sync.js';
import { formatBlockTime, getBlockById, getPlanById, getTopicByCode, getTopicName, itemRow, planDuration } from './ui-views.js';
import { GRADES, PARTS_OF_DAY, PROBLEM_STATUSES, btn, chip, displayId, esc, fmt, hint, ib, icon, options, pretty, tag } from './utils.js';

export function renderPlanModal(S, id) {
  const p = getPlanById(S, id);
  return {
    title: p.name,
    body: `<div class="between wraprow">
        ${tag(`${planDuration(p)} · ${p.list.length} cvičení`)}
        ${btn(`make:${id}`, p.custom ? 'Upravit sestavu' : 'Vytvořit vlastní kopii', 'link', 'edit')}
      </div>
      ${p.list.some(b => !b.minutes) ? hint('Zkontroluj stabilitu sedu a zajisti vozík. Při bolesti cvičení přeruš.', 'warn') : ''}
      <div class="card">${p.list.map((b, i) => itemRow(b, `fromplan:${i}`, false, `${i + 1}. blok${b.priority ? ` · Priorita ${b.priority}` : ''}`)).join('')}</div>
      ${p.custom ? btn(`delplan:${id}`, 'Smazat tuto sestavu', 'link danger') : ''}`,
    foot: btn(`choose:${id}`, 'Vybrat na dnes', 'btn') + btn(`start:${id}`, 'Zahájit', 'btn primary', 'play'),
  };
}

export function renderBlockDetailModal(S, block, origin, step) {
  const t = getTopicByCode(S, block.topicCode);
  const fav = S.marks.includes(block.id);
  const grassExtra = block.id === 'T1-05'
    ? hint('<b>Varianta bez zásobníku</b>Sparing podává do FH s dohodnutou rotací. Po zatlačení trávou dohrajte výměnu volně. Další pokus začne novým podáním.')
    : '';
  return {
    title: block.name,
    body: `<div class="between wraprow">
        <div class="chips">
          ${tag(block.id)}
          ${tag(formatBlockTime(block), 'lav')}
          ${block.priority ? tag(`Priorita ${block.priority}`, 'orange') : ''}
          ${block.custom ? tag('Upraveno / vlastní', 'amber') : ''}
        </div>
        <div class="chips">
          ${ib(`editblock:${block.id}`, 'edit', 'Upravit cvičení')}
          ${btn('like', icon('heart', fav), 'round green', '', `aria-label="Oblíbené" aria-pressed="${fav}"`)}
        </div>
      </div>
      <div class="stack" id="viz">${renderGraphic(block, step)}</div>
      ${block.minutes ? hint(`<b>${block.quick ? 'Zadání pro sparinga' : 'Zadání cvičení'}</b>${esc(block.hint || 'Bez poznámky')}`, 'accent') : ''}
      ${grassExtra}
      ${t ? `<div><div class="priority">${esc(t.area)}</div><h3>${esc(t.code)} · ${esc(t.name)}</h3><p class="sm">${esc(t.question)}</p></div>` : ''}`,
    foot: (origin ? btn(`plan:${origin}`, 'Celý plán') : '') + btn('single', 'Spustit cvičení', 'btn primary', 'play'),
  };
}

export function renderBlockEditorModal(S, draftBlock, isNew) {
  const planKeys = [...Object.keys(BASE_PLANS), 'VLASTNI'];
  const planLabels = [...Object.keys(BASE_PLANS).map(k => `${k} · ${BASE_PLANS[k]}`), 'VLASTNI · Vlastní cvičení'];
  const topicCodes = ['', ...S.topics.filter(t => t.active !== false).map(t => t.code)];
  const topicLabels = ['Bez tématu', ...S.topics.filter(t => t.active !== false).map(t => `${t.code} · ${t.name}`)];
  const zones = ['0', '1', '2'];
  const zoneLabels = ['BH (vlevo)', 'Střed / tělo', 'FH (vpravo)'];
  const route = Array.isArray(draftBlock.route) ? draftBlock.route : [];

  return {
    title: isNew ? 'Nové cvičení' : `Upravit cvičení · ${draftBlock.id}`,
    body: `<div class="cols">
        <label>ID bloku<input id="eb_id" value="${esc(draftBlock.id)}" ${isNew ? '' : 'readonly'} placeholder="Např. V-01"></label>
        <label>Plán / skupina<select id="eb_plan">${options(planKeys, draftBlock.plan, planLabels)}</select></label>
      </div>
      <label>Název cvičení<input id="eb_name" value="${esc(draftBlock.name)}" placeholder="Např. 2× FH, 2× BH nebo Dva bekhendy do lokte"></label>
      <div class="cols">
        <label>Téma z katalogu (volitelné)<select id="eb_topic">${options(topicCodes, draftBlock.topicCode, topicLabels)}</select></label>
        <label>Priorita v plánu<select id="eb_prio">${options(['0', '1', '2', '3'], String(draftBlock.priority || 0), ['Bez priority', 'Priorita 1', 'Priorita 2', 'Priorita 3'])}</select></label>
      </div>
      <div class="cols3">
        <label>Minuty (u stolu)<input id="eb_min" type="number" min="0" max="180" value="${esc(draftBlock.minutes || '')}" placeholder="Volitelné"></label>
        <label>Rozsah (mimo stůl)<input id="eb_dose" value="${esc(draftBlock.dose || '')}" placeholder="Např. 3 × 8"></label>
        <label>Pauza<input id="eb_rest" value="${esc(draftBlock.rest || '')}" placeholder="Např. 60 s"></label>
      </div>
      <label>Zadání pro sparinga / provedení<textarea id="eb_hint" placeholder="Popiš průběh cvičení nebo zadání pro sparinga…">${esc(draftBlock.hint || '')}</textarea></label>
      <div class="split stack smallspace">
        <div class="between">
          <h3>Doplnit výměnu na stole (volitelné)</h3>
          ${btn('addroute', 'Přidat úder', 'mini', 'plus')}
        </div>
        <p class="sm">Zápis jako <b>2× FH, 2× BH</b> v názvu se rozpozná jako pořadí tvých úderů. Teprve doplněním kroků níže se vykreslí celá výměna se šipkami sparinga a hráče.</p>
        ${route.map((step, i) => `<div class="card pad stack smallspace">
          <div class="route-editor-row">
            <select data-rt="${i}" data-rk="2" aria-label="Kdo hraje">${options(['0', '1'], String(step[2]), ['Sparing', 'Ty'])}</select>
            <select data-rt="${i}" data-rk="0" aria-label="Odkud">${options(zones, String(step[0]), zoneLabels.map(z => `Z: ${z}`))}</select>
            <select data-rt="${i}" data-rk="1" aria-label="Kam">${options(zones, String(step[1]), zoneLabels.map(z => `Do: ${z}`))}</select>
            ${ib(`delroute:${i}`, 'close', 'Smazat krok')}
            <input data-rt="${i}" data-rk="3" value="${esc(step[3] || '')}" placeholder="Popis ${i + 1}. úderu (např. Blok trávou do BH)">
          </div>
        </div>`).join('')}
      </div>
      ${!isNew && draftBlock.custom ? btn(`delblock:${draftBlock.id}`, 'Smazat vlastní cvičení', 'link danger') : ''}`,
    foot: btn('close', 'Zrušit') + btn('saveblock', 'Uložit cvičení', 'btn primary', 'check'),
  };
}

export function renderTopicEditorModal(S) {
  const areas = [...new Set(S.topics.map(t => t.area))];
  return {
    title: 'Nové téma v katalogu',
    body: `<div class="cols">
        <label>Kód tématu<input id="nt_code" placeholder="Např. BH4 nebo TA5" maxlength="10"></label>
        <label>Oblast<input id="nt_area" list="area_list" placeholder="Např. Bekhend"></label>
      </div>
      <datalist id="area_list">${areas.map(a => `<option value="${esc(a)}">`).join('')}</datalist>
      <label>Název tématu<input id="nt_name" placeholder="Např. Příjem bočního podání"></label>
      <label>Kdy téma vybrat<input id="nt_desc" placeholder="Stručný popis situace…"></label>
      <label>Otázka k hodnocení<input id="nt_q" placeholder="Podle čeho si téma vyhodnotím?"></label>`,
    foot: btn('close', 'Zrušit') + btn('savetopic', 'Uložit téma', 'btn primary', 'check'),
  };
}

export function renderCustomPlanMakerModal(S, create) {
  const activeBlocks = S.blocks.filter(b => b.active !== false);
  const previewPlan = { id: create.id, name: create.name, list: create.list.map(x => ({ ...getBlockById(S, x.id), minutes: x.minutes })) };
  return {
    title: 'Vlastní sestava',
    body: `<label>Název<input id="cName" maxlength="48" value="${esc(create.name)}" placeholder="Například Sobotní trénink"></label>
      <div>
        <h3 id="myDuration">${create.list.length ? planDuration(previewPlan) : 'Vyber první cvičení'}</h3>
        ${create.list.map((b, i) => {
          const blk = getBlockById(S, b.id);
          if (!blk) return '';
          return `<div class="choice">
            <div class="grow"><h3>${esc(blk.name)}</h3><span class="meta">${esc(b.id)} · ${blk.minutes ? 'minuty' : esc(blk.dose || 'série')}</span></div>
            ${blk.minutes ? `<input type="number" aria-label="Minuty" value="${esc(b.minutes)}" min="1" max="180" data-min="${i}">` : ''}
            ${i ? ib(`move:${i}`, 'up', 'Přesunout výš') : ''}
            ${ib(`remove:${i}`, 'close', 'Odebrat')}
          </div>`;
        }).join('')}
      </div>
      <label>Přidat blok<select id="pickblock"><option value="">Vyber cvičení z katalogu…</option>${options(
        activeBlocks.map(b => b.id),
        '',
        activeBlocks.map(b => `${b.id} · ${b.name} (${formatBlockTime(b)})`)
      )}</select></label>`,
    foot: btn('saveplan', 'Uložit sestavu', 'btn primary', 'check'),
  };
}

export function renderPrepEditorModal(S, prep, isNew) {
  const activeBlocks = S.blocks.filter(b => b.active !== false);
  const openProbs = S.problems.filter(p => p.status !== 'Vyřešený');
  return {
    title: isNew ? `Naplánovat trénink (${displayId(prep.id)})` : `Upravit přípravu ${displayId(prep.id)}`,
    body: `<div class="cols">
        <label>Datum<input type="date" id="pr_date" value="${esc(prep.date)}"></label>
        <label>Část dne<select id="pr_part">${options(['', ...PARTS_OF_DAY], prep.partOfDay, ['Neuvedeno', ...PARTS_OF_DAY])}</select></label>
      </div>
      <div class="cols">
        <label>Název přípravy<input id="pr_name" value="${esc(prep.name)}" placeholder="Např. Druhý BH a aktivní tráva"></label>
        <label>Plánované minuty<input type="number" id="pr_min" min="1" max="360" value="${esc(prep.minutes || '')}" placeholder="Např. 90"></label>
      </div>
      <label>Navázaný problém (volitelné)<select id="pr_prob">${options(
        ['', ...openProbs.map(p => p.id)],
        prep.problemId || '',
        ['Bez vazby na problém', ...openProbs.map(p => `${p.id} · ${p.finding}`)]
      )}</select></label>
      <div class="stack smallspace">
        <span class="lab">Vybrané bloky (${(prep.blockIds || []).length})</span>
        <div class="chips">
          ${(prep.blockIds || []).map((id, i) => {
            const b = getBlockById(S, id);
            return btn(`prepdropblk:${i}`, `${esc(id)}${b ? ` · ${esc(b.name)}` : ''} ×`, 'chip active');
          }).join('') || '<span class="sm">Zatím nevybrány bloky</span>'}
        </div>
        <select id="pr_addblk"><option value="">+ Přidat blok do přípravy…</option>${options(
          activeBlocks.map(b => b.id),
          '',
          activeBlocks.map(b => `${b.id} · ${b.name} (${formatBlockTime(b)})`)
        )}</select>
      </div>
      <label>Zadání pro sparinga<textarea id="pr_hint" placeholder="Co přesně budeme hrát a jak začne sparing…">${esc(prep.sparringHint || '')}</textarea></label>`,
    foot: btn('close', 'Zrušit') + btn('saveprep', 'Uložit přípravu', 'btn primary', 'check'),
  };
}

export function renderSessionModal(S, step) {
  const a = S.active;
  const b = a.list[a.i];
  const c = a.counts[a.i] || [0, 0];
  const ended = b.minutes && a.used >= b.minutes * 60000;
  return {
    title: `Trénink · ${a.i + 1} / ${a.list.length}`,
    body: `<div class="meter"><span style="width:${(100 * (a.i + 1)) / a.list.length}%"></span></div>
      <div class="between"><h2>${esc(b.name)}</h2>${tag(formatBlockTime(b))}</div>
      <div class="stack" id="viz">${renderGraphic(b, step)}</div>
      ${b.minutes && b.hint ? hint(esc(b.hint), 'accent') : ''}
      <div class="between controls">
        <div><div class="meta">${b.minutes ? 'Zbývá' : 'Stopky'}</div><span class="timer" id="timer">00:00</span></div>
        ${btn('clock', a.since ? 'Pauza' : ended ? 'Znovu' : 'Spustit', 'btn primary', a.since ? 'pause' : 'play')}
        ${ib('reset', 'reload', 'Vynulovat čas')}
      </div>
      <div class="counter stack smallspace">
        <div class="between"><b>Úspěchy / pokusy</b><strong id="count">${c[0]} / ${c[1]}</strong></div>
        <div class="row smallspace">
          ${btn('count:1', 'Úspěch', 'btn grow', 'check')}
          ${btn('count:0', 'Chyba', 'btn grow', 'close')}
          ${ib('clearcount', 'reload', 'Vynulovat pokusy')}
        </div>
      </div>
      ${btn('end', 'Ukončit a zapsat trénink', 'link')}`,
    foot: (a.i ? btn('next:-1', 'Předchozí') : btn('close', 'Skrýt')) +
      (a.i < a.list.length - 1 ? btn('next:1', 'Další cvičení', 'btn primary') : btn('end', 'Dokončit', 'btn primary', 'check')),
  };
}

export function renderTrainingEntryModal(S, draft, afterSession) {
  const active = afterSession ? S.active : null;
  const existing = S.trainings.some(t => t.id === draft.id);
  const areas = [...new Set(S.topics.filter(t => t.active !== false).map(t => t.area))];
  const quickPicks = [...new Set([
    ...(active ? active.list.map(b => b.topicCode) : []),
    'BH3', 'FH3', 'PR1', 'TA3', 'PI1', 'PO2', 'ZA1',
  ].filter(Boolean))].slice(0, 8);

  const ratingsHtml = draft.ratings.map((r, i) => `
    <div class="card pad stack smallspace">
      <div class="between">
        <div><strong>${esc(r.topicCode)} · ${esc(getTopicName(S, r.topicCode))}</strong> <span class="meta">${esc(r.id)}</span></div>
        ${ib(`droprate:${i}`, 'close', 'Odebrat téma')}
      </div>
      <div class="cols">
        <label>Situace<select data-r="${i}" data-k="context">${options(['', 'Cvičení', 'Zápas'], r.context, ['Bez rozlišení', 'Cvičení', 'Zápas'])}</select></label>
        <label>Známka<select data-r="${i}" data-k="grade">${options(['', 1, 2, 3, 4, 5], r.grade, GRADES)}</select></label>
      </div>
      ${String(r.topicCode).startsWith('PI') ? `<details><summary class="sm">Upřesnit příjem</summary><div class="cols3" style="margin-top:8px">
        <label>Délka<select data-r="${i}" data-k="serveLength">${options(['', 'Krátké', 'Dlouhé'], r.serveLength, ['Neuvedeno', 'Krátké', 'Dlouhé'])}</select></label>
        <label>Potah<select data-r="${i}" data-k="rubber">${options(['', 'Tráva', 'Hladký'], r.rubber, ['Neuvedeno', 'Tráva', 'Hladký'])}</select></label>
        <label>Způsob<select data-r="${i}" data-k="receiveKind">${options(['', 'Pasivní', 'Aktivní', 'Útočný'], r.receiveKind, ['Neuvedeno', 'Pasivní', 'Aktivní', 'Útočný'])}</select></label>
      </div></details>` : ''}
      <input aria-label="Pozorování k tématu" placeholder="Pozorování k tématu…" data-r="${i}" data-k="note" value="${esc(r.note)}">
      ${draft.ratings.filter(x => x.topicCode === r.topicCode).length === 1 ? btn(`split:${i}`, 'Rozlišit Cvičení a Zápas', 'link', 'plus') : ''}
    </div>`).join('');

  return {
    title: existing ? `Upravit trénink ${displayId(draft.id)}` : `Zapsat trénink (${displayId(draft.id)})`,
    body: `<div class="cols3">
        <label>Datum<input type="date" id="ld" value="${esc(draft.date)}"></label>
        <label>Část dne<select id="lpart">${options(['', ...PARTS_OF_DAY], draft.partOfDay, ['Neuvedeno', ...PARTS_OF_DAY])}</select></label>
        <label>Minuty<input id="lm" type="number" min="1" max="1440" inputmode="numeric" value="${esc(draft.minutes)}" placeholder="Např. 90"></label>
      </div>
      <div class="chips">${[30, 60, 90, 120].map(n => chip(`mins:${n}`, `${n} min`, Number(draft.minutes) === n)).join('')}</div>
      ${active ? `<details><summary class="sm" style="cursor:pointer;font-weight:700">Odehraná cvičení (volitelné) · ${draft.played.length} z ${active.list.length}</summary>
        <div class="stack smallspace" style="margin-top:8px">${active.list.map((b, i) => {
          const checked = draft.played.some(x => x.i === i);
          const actualVal = draft.played.find(x => x.i === i)?.actual ?? '';
          return `<div>
            <label class="check"><input type="checkbox" data-play="${i}" ${checked ? 'checked' : ''}>${esc(b.name)}${b.minutes ? ` · plán ${b.minutes} min` : ''}</label>
            <label class="playedtime" ${checked ? '' : 'hidden'}>Skutečně (min)<input type="number" min="1" max="1440" placeholder="Volitelné" data-actual="${i}" value="${esc(actualVal)}"></label>
          </div>`;
        }).join('')}</div></details>` : ''}
      <div class="stack smallspace">
        <h3>Témata a hodnocení</h3>
        <div class="sm">Vyber jen to, co se skutečně trénovalo.</div>
        <div class="chips">${quickPicks.map(code => chip(`addtopic:${code}`, `${code} · ${getTopicName(S, code)}`, draft.ratings.some(r => r.topicCode === code))).join('')}</div>
        <select id="lt" aria-label="Přidat další téma"><option value="">+ Přidat další téma z katalogu…</option>${areas.map(ar =>
          `<optgroup label="${esc(ar)}">${options(
            S.topics.filter(t => t.area === ar && t.active !== false).map(t => t.code),
            '',
            S.topics.filter(t => t.area === ar && t.active !== false).map(t => `${t.code} · ${t.name}`)
          )}</optgroup>`
        ).join('')}</select>
      </div>
      ${ratingsHtml}
      <div class="cols">
        <label>Pro sparinga (%)<input type="number" id="ls" min="0" max="100" placeholder="Neuvedeno" value="${esc(draft.share)}"></label>
        <label>Zápasy<select id="lx">${options(['', 'Ano', 'Ne'], draft.matches, ['Neuvedeno', 'Ano', 'Ne'])}</select></label>
      </div>
      <div class="cols">
        <label>Název tréninku<input id="ln" placeholder="Volný trénink" value="${esc(draft.name)}"></label>
        <label>Sparing<input id="lp" placeholder="Jméno (volitelné)" value="${esc(draft.partner)}"></label>
      </div>
      <label>Poznámka<textarea id="lz" placeholder="Co si chci z tréninku zapamatovat?">${esc(draft.notes)}</textarea></label>`,
    foot: btn('close', 'Zrušit') + btn('saveentry', 'Uložit trénink', 'btn primary', 'check'),
  };
}

export function renderTrainingDetailModal(S, trId) {
  const tr = S.trainings.find(x => x.id === trId);
  if (!tr) return null;
  const ratings = S.ratings.filter(r => r.trainingId === tr.id);
  const linkedProblems = S.problems.filter(p => p.firstTrainingId === tr.id || (p.history || []).some(h => h.includes(tr.id)));

  return {
    title: `${displayId(tr.id)} · ${tr.name || 'Trénink'}`,
    body: `<div class="chips">
        ${tag(fmt(tr.date))}
        ${tr.partOfDay ? tag(tr.partOfDay, 'muted') : ''}
        ${tag(pretty(tr.minutes), 'lav')}
        ${tr.matches ? tag(`Zápasy · ${tr.matches}`, tr.matches === 'Ano' ? '' : 'muted') : ''}
        ${tr.prepId ? tag(`Z přípravy ${tr.prepId}`, 'muted') : ''}
      </div>
      ${tr.share !== '' || tr.partner ? hint(esc([tr.partner, tr.share !== '' ? `Pro sparinga ${tr.share} %` : ''].filter(Boolean).join(' · '))) : ''}
      ${ratings.length ? ratings.map(r => `<div class="stack smallspace split">
        <div class="between">
          <h3>${esc(r.topicCode)} · ${esc(getTopicName(S, r.topicCode))} <span class="meta">(${esc(r.id)})</span></h3>
          ${r.grade ? tag(`${r.grade}/5`) : ''}
        </div>
        <span class="sm">${esc([r.context, r.serveLength, r.rubber, r.receiveKind].filter(Boolean).join(' · '))}</span>
        ${r.note ? `<p>${esc(r.note)}</p>` : ''}
      </div>`).join('') : '<p class="sm">Bez hodnocení témat.</p>'}
      ${linkedProblems.length ? `<div class="split stack smallspace"><h3>Související problémy</h3>${linkedProblems.map(p =>
        btn(`editprob:${p.id}`, `<span class="grow"><strong>${esc(p.id)} · ${esc(p.finding)}</strong><span class="sm">Stav: ${esc(p.status)}</span></span>`, 'card itemrow')
      ).join('')}</div>` : ''}
      ${tr.notes ? `<div class="split break">${esc(tr.notes)}</div>` : ''}
      <div class="split">${btn(`newprobfromtr:${tr.id}`, 'Založit problém z tohoto tréninku', 'mini', 'flag')}</div>`,
    foot: btn(`delete:${tr.id}`, 'Smazat', 'btn danger') + btn(`edit:${tr.id}`, 'Upravit', 'btn primary', 'edit'),
  };
}

export function renderProblemEditorModal(S, prob, isNew) {
  const topicCodes = ['', ...S.topics.filter(t => t.active !== false).map(t => t.code)];
  const topicLabels = ['Obecné téma', ...S.topics.filter(t => t.active !== false).map(t => `${t.code} · ${t.name}`)];
  const activeBlocks = S.blocks.filter(b => b.active !== false);

  return {
    title: isNew ? `Nový problém (${displayId(prob.id)})` : `Problém ${displayId(prob.id)}`,
    body: `<div class="cols3">
        <label>Kód tématu<select id="pb_topic">${options(topicCodes, prob.topicCode, topicLabels)}</select></label>
        <label>Situace<select id="pb_ctx">${options(['', 'Zápas', 'Cvičení'], prob.context, ['Neuvedeno', 'Zápas', 'Cvičení'])}</select></label>
        <label>Stav<select id="pb_status">${options(PROBLEM_STATUSES, prob.status)}</select></label>
      </div>
      <label>Zjištění (co se nedařilo)<input id="pb_finding" value="${esc(prob.finding)}" placeholder="Např. Druhý BH v zápase končí v síti"></label>
      <label>Upřesnění (co přesně víme)<input id="pb_detail" value="${esc(prob.detail)}" placeholder="Např. K míči se dostávám včas"></label>
      <label>Příčina<input id="pb_cause" value="${esc(prob.cause || 'Zatím neznámá')}" placeholder="Zatím neznámá"></label>
      <div class="stack smallspace">
        <span class="lab">Doporučené cvičení (${(prob.drills || []).length})</span>
        <div class="chips">
          ${(prob.drills || []).map((id, i) => btn(`pbdropdrill:${i}`, `${esc(id)} ×`, 'chip active')).join('') || '<span class="sm">Zatím nevybráno</span>'}
        </div>
        <select id="pb_adddrill"><option value="">+ Přidat doporučené cvičení…</option>${options(
          activeBlocks.map(b => b.id),
          '',
          activeBlocks.map(b => `${b.id} · ${b.name}`)
        )}</select>
      </div>
      <label>Ověření (podle čeho poznám vyřešení v zápase)<input id="pb_ver" value="${esc(prob.verification)}" placeholder="Např. Sledovat druhý BH v závěrečném setu"></label>
      <label>Vývoj (1 záznam na řádek)<textarea id="pb_hist" rows="4">${esc((prob.history || []).join('\n'))}</textarea></label>
      ${!isNew ? btn(`delprob:${prob.id}`, 'Smazat problém', 'link danger') : ''}`,
    foot: btn('close', 'Zrušit') + btn('saveprob', 'Uložit problém', 'btn primary', 'check'),
  };
}

export function renderReviewsModal(S) {
  const list = S.sync.pendingReviews || [];
  if (!list.length) {
    return {
      title: 'Kontrola zápisů z Gemini',
      body: hint('Všechny zápisy z listu Nové_záznamy jsou zpracované.', 'accent'),
      foot: btn('close', 'Zavřít', 'btn primary'),
    };
  }
  const pendingNewParentIds = new Set(
    list
      .filter(o => o.akce === 'Nový' && o.id && ['Trénink', 'Problém', 'Plán'].includes(o.typ))
      .map(o => o.id)
  );
  return {
    title: `Ke kontrole z Gemini (${list.length})`,
    body: `<p class="sm">Opatrnější poloautomat zastavil změny přepisující uložené hodnoty, pokusy o uzavření problému nebo nejasnosti. Každou položku schval nebo zamítni.</p>
      ${list.map((rev, idx) => {
        const waitingForParent = Boolean(rev.blockedByParent && pendingNewParentIds.has(rev.blockedByParent));
        const canApprove = Boolean((rev.diffs?.length || rev.proposed) && !waitingForParent && !rev.blockedByInvalidRow);
        return `<div class="card pad stack smallspace">
        <div class="between wraprow">
          <div class="chips">${tag(rev.akce, rev.akce === 'Oprava' ? 'amber' : 'lav')}${tag(rev.typ, 'muted')}${rev.id ? tag(rev.id) : ''}</div>
          ${rev.kind === 'close_problem' ? tag('Ochrana problému', 'orange') : ''}
        </div>
        <h3>${esc(rev.title)}</h3>
        ${rev.targetSummary ? `<div class="sm">Cílový záznam: <strong>${esc(rev.targetSummary)}</strong></div>` : ''}
        ${hint((rev.reasons || []).map(esc).join('<br>'), 'warn')}
        ${(rev.diffs || []).length ? `<div class="diffbox">${rev.diffs.map(d => `
          <div>
            <div class="meta">${esc(d.label)}</div>
            <div class="diffrow">
              <span class="diffold">${esc(d.before === '' ? '(prázdné)' : d.before)}</span>
              <span>→</span>
              <span class="diffnew">${esc(d.afterDisplay ?? d.after)}</span>
            </div>
          </div>`).join('')}</div>` : ''}
        ${rev.proposed && !(rev.diffs || []).length ? `<div class="diffbox"><span class="sm">Navržený obsah: ${esc(rev.row?.Poznámka || rev.proposed.name || rev.proposed.finding || '')}</span></div>` : ''}
        <div class="between">
          ${btn(`reject:${idx}`, 'Zamítnout', 'btn danger', 'close')}
          ${canApprove
            ? btn(`approve:${idx}`, 'Potvrdit a převzít', 'btn primary', 'check')
            : waitingForParent
              ? `<span class="meta">Nejprve rozhodni o ${esc(rev.blockedByParent)}</span>`
              : ''}
        </div>
      </div>`;
      }).join('')}`,
    foot: btn('close', 'Zavřít'),
  };
}

export function renderPasteModal() {
  return {
    title: 'Zápis z Gemini (TSV / Test 20. 12.)',
    body: `<p>Můžeš vložit zkopírované řádky <b>A–S</b> z listu <b>Nové_záznamy</b> (sešit v2) nebo rovnou otestovat vestavěný scénář ze <b>20. prosince</b> (opatrnější poloautomat).</p>
      <div class="chips">
        ${btn('sample1', 'Test 20. 12. (1): Dva tréninky + problém', 'mini', 'note')}
        ${btn('sample2', 'Test 20. 12. (2): Oprava odpoledního BH', 'mini', 'edit')}
      </div>
      <label>Řádky z listu Nové_záznamy<textarea id="source" rows="6" placeholder="Akce	Typ	ID	ID_vazby	Datum…"></textarea></label>
      <p class="sm">Krok (1) automaticky převezme dopolední (TR0007) i odpolední (TR0008) trénink + problém PR0003 bez falešné duplicity. Krok (2) zastaví opravu známky odpoledního H0015 k tvému potvrzení.</p>`,
    foot: btn('close', 'Zrušit') + btn('runpaste', 'Zpracovat poloautomatem', 'btn primary', 'check'),
  };
}

export function renderGoalEditorModal(goal, isNew) {
  return {
    title: isNew ? `Nový cíl (${goal.id})` : `Upravit cíl ${goal.id}`,
    body: `<div class="cols">
        <label>ID<input id="gl_id" value="${esc(goal.id)}" ${isNew ? '' : 'readonly'}></label>
        <label>Priorita<select id="gl_prio">${options(['Hlavní', 'Vedlejší', 'Neurčena'], goal.priority)}</select></label>
      </div>
      <label>Dlouhodobý cíl<input id="gl_title" value="${esc(goal.title)}" placeholder="Např. Zlepšit krátký příjem trávou"></label>
      <label>Související kódy témat (oddělené čárkou)<input id="gl_codes" value="${esc((goal.codes || []).join(', '))}" placeholder="BH2, BH3"></label>
      <label>Podle čeho poznám pokrok<textarea id="gl_metric" rows="3">${esc(goal.metric || '')}</textarea></label>
      ${!isNew ? btn(`delgoal:${goal.id}`, 'Smazat cíl', 'link danger') : ''}`,
    foot: btn('close', 'Zrušit') + btn('savegoal', 'Uložit cíl', 'btn primary', 'check'),
  };
}

export function renderProfileEditorModal(profile) {
  return {
    title: 'Upravit herní profil',
    body: `<p class="sm">Změny v herním profilu se po synchronizaci propíšou do listu <b>Profil</b>, odkud je čte hlasový trenér Gemini.</p>
      <div class="stack">${profile.map((item, i) => `<div class="card pad stack smallspace">
        <div class="between">
          <strong>${esc(item.label || item.key || `Položka ${i + 1}`)}</strong>
          ${i >= 7 ? ib(`delprofrow:${i}`, 'close', 'Smazat položku') : `<span class="meta">${esc(item.category)}</span>`}
        </div>
        ${i >= 7 ? `<div class="cols"><label>Kategorie<input data-pf="${i}" data-pk="category" value="${esc(item.category)}"></label><label>Název položky<input data-pf="${i}" data-pk="label" value="${esc(item.label)}"></label></div>` : ''}
        <label>Hodnota<input data-pf="${i}" data-pk="value" value="${esc(item.value)}"></label>
        <label>Poznámka<input data-pf="${i}" data-pk="note" value="${esc(item.note || '')}" placeholder="Volitelné upřesnění…"></label>
      </div>`).join('')}</div>
      ${btn('addprofrow', 'Přidat vlastní položku profilu', 'mini', 'plus')}`,
    foot: btn('close', 'Zrušit') + btn('saveprofile', 'Uložit profil', 'btn primary', 'check'),
  };
}

export function renderSettingsModal(S) {
  const configured = isSyncConfigured(S);
  return {
    title: 'Nastavení',
    body: `<div class="between">
        <strong>Tmavý režim</strong>
        ${btn('mode', S.theme === 'dark' ? 'Zapnuto' : 'Vypnuto', 'mini', S.theme === 'dark' ? 'moon' : 'sun')}
      </div>
      <div class="stack smallspace split">
        <div class="between">
          <h3>Synchronizace s Google Tabulkou</h3>
          ${configured ? tag(S.sync.sheetName || 'Připojeno', '') : tag('Nepřipojeno', 'muted')}
        </div>
        <p class="sm">Vlož URL webové aplikace a tajný klíč z Google Apps Scriptu (viz <code>docs/nasazeni_navod.md</code>).</p>
        <label>URL Apps Script Web App<input id="sy_url" type="url" value="${esc(S.sync.url || '')}" placeholder="https://script.google.com/macros/s/…/exec"></label>
        <label>Tajný klíč<input id="sy_token" type="password" value="${esc(S.sync.token || '')}" placeholder="40znakový tajný klíč z menu SpinLab"></label>
        <div class="cols">
          ${btn('testapi', 'Ověřit a uložit', 'btn primary', 'check')}
          ${btn('sync', 'Synchronizovat nyní', 'btn', 'sync', configured ? '' : 'disabled')}
        </div>
        ${configured ? `<div class="stack smallspace">
          <div class="between wraprow">
            <span class="meta">Revize: ${S.sync.revision || 0}${S.sync.lastSyncAt ? ` · ${esc(S.sync.lastSyncAt)}` : ''}${S.sync.dirty ? ' · neodeslané změny' : ''}</span>
            ${btn('copypair', 'Zkopírovat párovací odkaz pro telefon', 'link', 'link')}
          </div>
          <p class="meta">Pozor: párovací odkaz obsahuje tvůj tajný klíč — pošli ho jen sobě a nikam ho nezveřejňuj.</p>
          ${S.sync.lastUndoSnapshot ? btn('undosync', 'Vrátit poslední synchronizaci (nezměněná pole)', 'btn', 'reload') : ''}
        </div>` : ''}
      </div>
      <div class="stack smallspace split">
        <div class="between">
          <h3>Hlasový trenér v aplikaci</h3>
          ${S.sync.coachEnabled ? tag(S.sync.coachModel || 'Aktivní', '') : tag('Klíč v Tabulce', 'muted')}
        </div>
        <p class="sm">Hlasový trenér využívá tvůj osobní Gemini API klíč uložený bezpečně v Google Tabulce (<b>menu SpinLab → Nastavit Gemini API klíč</b>). Nikdy se neposílá na GitHub ani neukládá v prohlížeči.</p>
        ${btn('coach', 'Otevřít hlasového trenéra', 'btn', 'mic')}
      </div>
      <div class="stack smallspace split">
        <div class="between"><h3>Herní profil</h3>${btn('editprofile', 'Upravit profil', 'mini', 'edit')}</div>
        <div class="sm">${S.profile.slice(0, 5).map(p => `<b>${esc(p.label)}:</b> ${esc(p.value)}`).join('<br>')}</div>
      </div>
      <div class="stack smallspace split">
        <h3>Záloha a testovací data</h3>
        <div class="cols">
          ${btn('backup', 'Stáhnout zálohu JSON', 'btn', 'download')}
          <label class="file btn">${icon('upload')} Obnovit JSON<input id="restore" type="file" accept=".json,application/json"></label>
        </div>
        <div class="cols">
          ${btn('loadpilot', 'Načíst pilotní data (jen lokálně)', 'btn', 'note')}
          ${btn('clearhistory', 'Vyčistit jen lokální kopii', 'btn danger', 'close')}
        </div>
        <p class="meta">Vyčištění lokální kopie nemaže historii v Google Tabulce (při další synchronizaci se sloučí bez ztráty dat).</p>
      </div>
      <div class="meta">SpinLab PWA · verze 2.4 (řádková synchronizace + hlasový trenér)</div>`,
    foot: btn('close', 'Zavřít'),
  };
}

export function renderCoachModal(S, coach) {
  const configured = isSyncConfigured(S);
  const openProbs = S.problems.filter(p => p.status !== 'Vyřešený').length;
  const activeBlocks = S.blocks.filter(b => b.active !== false).length;
  const volna = computeMergedVolnaId(S);
  const canRec = isAudioRecordingSupported();
  const canDict = isSpeechRecognitionSupported();
  const canSpeak = isSpeechSynthesisSupported();

  let proposalHtml = '';
  if (coach.pendingRows && coach.pendingRows.length) {
    const preview = previewCoachProposal(S, coach.pendingRows);
    proposalHtml = `<div class="card pad stack smallspace" style="border-color:var(--accent)">
      <div class="between wraprow">
        <strong>Navržený zápis od trenéra (${coach.pendingRows.length})</strong>
        ${tag('Poloautomat', preview.needsReview.length ? 'amber' : '')}
      </div>
      ${preview.autoAccepted.length ? `<div class="stack tiny">
        <div class="meta">Čisté záznamy k okamžitému převzetí (${preview.autoAccepted.length}):</div>
        ${preview.autoAccepted.map(a => `<div class="note accent" style="padding:8px 11px;font-size:.88rem">${esc(a.summary)}</div>`).join('')}
      </div>` : ''}
      ${preview.needsReview.length ? `<div class="stack tiny">
        <div class="meta">Zastaví se ke kontrole (${preview.needsReview.length}):</div>
        ${preview.needsReview.map(r => `<div class="note warn" style="padding:8px 11px;font-size:.88rem"><b>${esc(r.title)}</b>${esc((r.reasons || []).join(' '))}</div>`).join('')}
      </div>` : ''}
      <div class="between wraprow">
        ${btn('coachdiscard', 'Zahodit návrh', 'btn danger', 'close')}
        ${btn('coachapply', 'Převzít do SpinLabu', 'btn primary', 'check')}
      </div>
    </div>`;
  }

  const starters = [
    ['Navrhni příští trénink', 'Navrhni příští trénink podle mých cílů, statistik a otevřených problémů.'],
    ['Zapiš dnešní trénink', 'Chci zapsat dnešní trénink.'],
    ['Problémy a statistiky', 'Shrň moje otevřené problémy a nejslabší témata podle statistik.'],
    ['Oprav hodnocení', 'Chci dodatečně upravit hodnocení z posledního tréninku.'],
  ];

  const threadHtml = coach.messages.length
    ? `<div class="coach-thread" id="coachThread">${coach.messages.map((m, idx) => `
        <div class="coach-msg ${m.role === 'user' ? 'user' : 'model'}">
          ${m.audioLabel ? `<div class="meta" style="margin-bottom:3px">${icon('mic')} ${esc(m.audioLabel)}</div>` : ''}
          <div class="break">${esc(m.text)}</div>
          ${m.followUpQuestion ? `<div class="coach-q">${esc(m.followUpQuestion)}</div>` : ''}
          ${m.role === 'model' && canSpeak ? `<div style="margin-top:6px">${btn(`coachspeak:${idx}`, 'Přečíst', 'link', 'speaker')}</div>` : ''}
        </div>`).join('')}
        ${coach.busy ? `<div class="coach-msg model"><span class="meta">Trenér pročítá tvůj profil, problémy a 41 cvičení…</span></div>` : ''}
      </div>`
    : `<div class="stack smallspace">
        <p class="sm">Trenér vždy dostane tvůj přesný profil, otevřené problémy, statistiky i katalog cvičení přímo z aplikace — nevymýšlí si kódy ani historii. Zápisy vždy projdou opatrnějším poloautomatem.</p>
        <div class="chips">${starters.map(([label, prompt]) => btn(`coachquick:${prompt}`, esc(label), 'chip')).join('')}</div>
      </div>`;

  const recClock = `${Math.floor(coach.recSeconds / 60)}:${String(coach.recSeconds % 60).padStart(2, '0')}`;
  const recBannerHtml = coach.recording
    ? `<div class="rec-banner">
        <div class="between">
          <strong class="rec-status"><span class="recdot"></span>Nahrávám hlas · <span id="recClock">${recClock}</span></strong>
          <span class="meta">Tlačítko nedrž — jen mluv</span>
        </div>
        <div class="vumeter" aria-label="Hlasitost mikrofonu"><span id="recLevel" style="width:${coach.recLevel || 4}%"></span></div>
        <div class="meta" id="recHint">${coach.heardVoice ? 'Mikrofon tě slyší. Až domluvíš, klepni na „Domluvil jsem — odeslat“.' : 'Mluv normálně nahlas — ukazatel výše se rozhýbe podle tvého hlasu.'}</div>
      </div>`
    : coach.recStarting
      ? `<div class="note amber">Připojuji mikrofon… (pokud prohlížeč zobrazí dotaz, klikni na Povolit).</div>`
      : '';

  return {
    title: 'Hlasový trenér',
    body: `<div class="chips">
        ${tag(`${activeBlocks} cvičení`, 'muted')}
        ${tag(`${openProbs} aktivní problémy`, openProbs ? 'orange' : 'muted')}
        ${tag(`Další ID: ${volna.TR}`, 'lav')}
        ${S.sync.coachModel ? tag(S.sync.coachModel, 'muted') : ''}
      </div>
      ${!configured ? hint('<b>Připoj nejdřív Google Tabulku</b>Hlasový trenér volá Gemini bezpečně přes tvůj Apps Script v Tabulce. Otevři Nastavení a ulož URL a tajný klíč.', 'warn') + btn('settings', 'Otevřít Nastavení', 'btn primary', 'gear') : ''}
      ${coach.missingKey ? hint('<b>Chybí Gemini API klíč v Tabulce</b>1) Vygeneruj si bezplatný klíč na <code>aistudio.google.com/apikey</code> (stačí prázdný projekt).<br>2) Otevři svou Google Tabulku → menu <b>SpinLab → Nastavit Gemini API klíč</b> a klíč vlož.<br>3) Vrať se sem a zkus to znovu.', 'amber') : ''}
      ${coach.lastError && !coach.missingKey ? `<div class="note warn stack smallspace">
        <div><b>Nepodařilo se spojit s trenérem</b>${esc(coach.lastError)}</div>
        ${coach.lastFailedRequest ? btn('coachretry', 'Zkusit odeslat znovu', 'btn primary', 'reload', coach.busy ? 'disabled' : '') : ''}
      </div>` : ''}
      ${threadHtml}
      ${proposalHtml}
      ${configured ? `<div class="stack smallspace split">
        ${recBannerHtml}
        ${!coach.recording ? `<textarea id="coach_input" rows="2" placeholder="Nebo sem napiš zprávu klávesnicí…" ${coach.busy ? 'disabled' : ''}>${esc(coach.draft || '')}</textarea>` : ''}
        <div class="coach-bar">
          ${canRec ? btn(
            'coachrec',
            coach.recording ? 'Domluvil jsem — odeslat' : coach.recStarting ? 'Připojuji mikrofon…' : 'Začít mluvit (klepni)',
            coach.recording ? 'btn rec-active' : 'btn primary',
            coach.recording ? 'check' : 'mic',
            (coach.busy || coach.recStarting) ? 'disabled' : ''
          ) : ''}
          ${coach.recording ? btn('coachrecancel', 'Zrušit', 'btn danger', 'close') : ''}
          ${!coach.recording && !coach.recStarting ? btn('coachsend', coach.busy ? 'Odesílám…' : 'Odeslat text', canRec ? 'btn' : 'btn primary', 'send', coach.busy ? 'disabled' : '') : ''}
        </div>
        <div class="meta">Hlas se nikam neukládá — odešle se jen na přepis do Gemini a hned zahodí.</div>
      </div>` : ''}`,
    foot: (canSpeak ? btn('coachvoice', coach.speakReplies ? 'Číst odpovědi: Zap' : 'Číst odpovědi: Vyp', 'btn', 'speaker') : '') +
      (coach.messages.length ? btn('coachclear', 'Nový rozhovor', 'btn', 'reload') : '') +
      btn('close', 'Zavřít'),
  };
}
