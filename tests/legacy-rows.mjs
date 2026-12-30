// Test fixtures for data and sheet versions predating the ChatGPT link. No network or browser media access.
import { INBOX_HEADERS, reconcileInbox } from '../js/reconcile.js';
import { day, nextPrefixedId } from '../js/utils.js';

function maxIdNumber(list, prefix) {
  let max = 0;
  const rx = new RegExp(`^${prefix}(\\d+)$`, 'i');
  for (const item of list || []) {
    const m = String(item?.id || '').trim().match(rx);
    if (m) max = Math.max(max, Number(m[1]));
  }
  return max;
}

export function computeMergedVolnaId(state) {
  const floor = state?.sync?.volnaId?.max || {};
  const max = {
    P: Math.max(Number(floor.P) || 0, maxIdNumber(state?.prepared, 'P')),
    TR: Math.max(Number(floor.TR) || 0, maxIdNumber(state?.trainings, 'TR')),
    H: Math.max(Number(floor.H) || 0, maxIdNumber(state?.ratings, 'H')),
    PR: Math.max(Number(floor.PR) || 0, maxIdNumber(state?.problems, 'PR')),
  };
  return {
    P: nextPrefixedId('P', [], max.P),
    TR: nextPrefixedId('TR', [], max.TR),
    H: nextPrefixedId('H', [], max.H),
    PR: nextPrefixedId('PR', [], max.PR),
    max,
  };
}

/**
 * Builds a compact, grounded snapshot of the player's exact SpinLab state
 * so the in-app voice coach NEVER hallucinates drill IDs, topic codes, or history.
 */
export function buildCoachContext(state) {
  const activeTopics = (state.topics || []).filter(t => t.active !== false);
  const activeBlocks = (state.blocks || []).filter(b => b.active !== false);
  const activeGoals = (state.goals || []).filter(g => g.active !== false);
  const activeProblems = (state.problems || []).filter(p => p.status !== 'Vyřešený');
  const upcomingPrepared = (state.prepared || []).filter(p => p.status === 'Naplánovaný');

  // Compute exact per-topic stats (Cvičení vs Zápas average)
  const statMap = new Map();
  for (const r of state.ratings || []) {
    if (!r.topicCode) continue;
    if (!statMap.has(r.topicCode)) {
      statMap.set(r.topicCode, { code: r.topicCode, count: 0, drillSum: 0, drillN: 0, matchSum: 0, matchN: 0, lastDate: '' });
    }
    const st = statMap.get(r.topicCode);
    st.count++;
    if (r.date && r.date > st.lastDate) st.lastDate = r.date;
    const g = Number(r.grade);
    if (g >= 1 && g <= 5) {
      if (r.context === 'Zápas') { st.matchSum += g; st.matchN++; }
      else { st.drillSum += g; st.drillN++; }
    }
  }
  const topicStats = [...statMap.values()].map(st => ({
    code: st.code,
    count: st.count,
    avgDrill: st.drillN ? Number((st.drillSum / st.drillN).toFixed(2)) : null,
    avgMatch: st.matchN ? Number((st.matchSum / st.matchN).toFixed(2)) : null,
    lastDate: st.lastDate,
  }));

  // Last 12 trainings with their linked ratings inline (so coach sees exact Hxxxx IDs for Oprava!)
  const recentTrainings = (state.trainings || []).slice(0, 12).map(tr => ({
    id: tr.id,
    date: tr.date,
    partOfDay: tr.partOfDay || '',
    plan: tr.plan || '',
    name: tr.name || '',
    minutes: tr.minutes,
    share: tr.share === '' || tr.share == null ? '' : `${tr.share}%`,
    matches: tr.matches || '',
    partner: tr.partner || '',
    notes: tr.notes || '',
    ratings: (state.ratings || [])
      .filter(r => r.trainingId === tr.id)
      .map(r => ({
        id: r.id,
        topicCode: r.topicCode,
        context: r.context || '',
        grade: r.grade === '' || r.grade == null ? '' : r.grade,
        note: r.note || '',
      })),
  }));

  return {
    today: day(),
    volnaId: computeMergedVolnaId(state),
    profile: (state.profile || []).map(p => ({
      label: p.label,
      value: p.value,
      note: p.note || '',
    })),
    goals: activeGoals.map(g => ({
      id: g.id,
      priority: g.priority,
      title: g.title,
      codes: g.codes || [],
      metric: g.metric || '',
    })),
    activeProblems: activeProblems.map(p => ({
      id: p.id,
      firstTrainingId: p.firstTrainingId || '',
      topicCode: p.topicCode || '',
      context: p.context || '',
      status: p.status,
      finding: p.finding,
      detail: p.detail || '',
      cause: p.cause || 'Zatím neznámá',
      drills: p.drills || [],
      verification: p.verification || '',
      recentHistory: (p.history || []).slice(-3),
    })),
    upcomingPrepared: upcomingPrepared.map(p => ({
      id: p.id,
      date: p.date,
      partOfDay: p.partOfDay || '',
      name: p.name || '',
      blockIds: p.blockIds || [],
      minutes: p.minutes || 0,
      topicCode: p.topicCode || '',
      problemId: p.problemId || '',
      sparringHint: p.sparringHint || '',
    })),
    recentTrainings,
    topicStats,
    topics: activeTopics.map(t => ({ code: t.code, area: t.area, name: t.name })),
    blocks: activeBlocks.map(b => ({
      id: b.id,
      plan: b.plan,
      name: b.name,
      topicCode: b.topicCode || '',
      minutes: b.minutes || 0,
      dose: b.dose || '',
      hint: b.hint || '',
    })),
  };
}

/**
 * Converts structured Gemini JSON rows into the exact 19-column inbox objects
 * accepted by `reconcileInbox`, marked `fromTsv: true` so local review decisions
 * sync cleanly through the normal 3-way merge without touching untouched Sheet rows.
 */
export function coachRowsToInboxFormat(rows) {
  if (!Array.isArray(rows)) return [];
  const emptyJunk = /^(?:-|–|—|n\/a|null|none|neuvedeno|prázdné|prazdne|\(prázdné\))$/i;
  const out = [];
  rows.forEach((raw, idx) => {
    if (!raw || typeof raw !== 'object') return;
    const obj = { rowNumber: 0, fingerprint: '', fromTsv: true, fromCoach: true, cells: [] };
    INBOX_HEADERS.forEach(h => {
      const s = h === 'Stav_zpracování' ? '' : String(raw[h] ?? '').trim();
      obj[h] = emptyJunk.test(s) ? '' : s;
    });
    if (!obj.Akce && !obj.Typ && !obj.ID) return;
    // Client-side mirror guard: never let non-percentage text in Pro_sparinga break Plán/Hodnocení/Problém!
    if (obj.Typ === 'Plán') {
      if (obj.Pro_sparinga) {
        if (!/^\d+(?:[.,]\d+)?\s*%?$/.test(obj.Pro_sparinga)) {
          obj.Poznámka = obj.Poznámka ? `${obj.Poznámka} ${obj.Pro_sparinga}` : obj.Pro_sparinga;
        }
        obj.Pro_sparinga = '';
      }
      obj.Zápasy = '';
      obj.Známka = '';
    } else if (obj.Typ === 'Hodnocení' || obj.Typ === 'Problém') {
      obj.Pro_sparinga = '';
      obj.Zápasy = '';
      obj.Minuty = '';
      obj.Část_dne = '';
    }
    obj.cells = INBOX_HEADERS.map(h => obj[h]);
    obj.fingerprint = `coach:${idx}:${obj.cells.slice(0, 18).join('|')}`;
    out.push(obj);
  });
  return out;
}

/**
 * Runs a non-destructive in-memory dry-run through `reconcileInbox` so the UI can
 * show the player EXACTLY which proposed rows will auto-accept and which will pause
 * in the poloautomat before applying anything.
 */
export function previewCoachProposal(state, rows) {
  const inboxRows = coachRowsToInboxFormat(rows);
  if (!inboxRows.length) {
    return { inboxRows: [], autoAccepted: [], needsReview: [], nextState: state };
  }
  const result = reconcileInbox(state, inboxRows);
  return {
    inboxRows,
    autoAccepted: result.autoAccepted,
    needsReview: result.needsReview,
    nextState: result.nextState,
  };
}
