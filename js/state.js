import {
  DEFAULT_BLOCKS,
  DEFAULT_GOALS,
  DEFAULT_PROFILE,
  DEFAULT_TOPICS,
  PILOT_DATASET,
} from './default-data.js';
import {
  PARTS_OF_DAY,
  PREP_STATUSES,
  PROBLEM_STATUSES,
  isLocalDraftId,
  makeLocalDraftId,
  nextPrefixedId,
  nowStamp,
  parseDateString,
  parsePercent,
} from './utils.js';

export const STORAGE_KEY = 'spinlab_v2_state';
const LEGACY_KEY = 'spinlabLocal_5_1';
const CUSTOM_PLAN_PREFIX = 'SESTAVA:';

export function createEmptyState(withPilot = false) {
  return {
    version: 2,
    theme: 'light',
    currentPlan: 'T1',
    marks: [],
    active: null,
    profile: structuredClone(DEFAULT_PROFILE),
    goals: structuredClone(DEFAULT_GOALS),
    topics: structuredClone(DEFAULT_TOPICS),
    blocks: structuredClone(DEFAULT_BLOCKS),
    customPlans: [],
    prepared: withPilot ? structuredClone(PILOT_DATASET.prepared) : [],
    trainings: withPilot ? structuredClone(PILOT_DATASET.trainings) : [],
    ratings: withPilot ? structuredClone(PILOT_DATASET.ratings) : [],
    problems: withPilot ? structuredClone(PILOT_DATASET.problems) : [],
    sync: {
      url: '',
      token: '',
      revision: 0,
      sheetName: '',
      sheetId: '',
      sheetHash: '',
      lastSyncAt: '',
      dirty: false,
      localCleared: false,
      restoreMode: '',
      pilotLocalOnly: false,
      serverCapabilities: null,
      currentHashes: null,
      pendingBatchOpId: '',
      volnaId: null,
      baseSnapshot: null,
      lastUndoSnapshot: null,
      lastAutoSummary: [],
      pendingReviews: [],
    },
  };
}

export function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && parsed.version === 2) {
        return normalizeState(parsed);
      }
    }
    const legacyRaw = localStorage.getItem(LEGACY_KEY);
    if (legacyRaw) {
      const migrated = migrateLegacyState(JSON.parse(legacyRaw));
      if (migrated) return migrated;
    }
  } catch {
    // Fallback below
  }
  return createEmptyState(false);
}

export function saveState(state, markDirty = false) {
  if (markDirty && state.sync) state.sync.dirty = true;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    return true;
  } catch {
    return false;
  }
}

export function normalizeState(s) {
  if (s && s.version === 1) {
    return migrateLegacyState(s) || createEmptyState(false);
  }
  const fresh = createEmptyState(false);
  const out = {
    ...fresh,
    ...s,
    version: 2,
    profile: Array.isArray(s.profile) && s.profile.length ? s.profile : fresh.profile,
    goals: Array.isArray(s.goals) && s.goals.length ? s.goals : fresh.goals,
    topics: Array.isArray(s.topics) && s.topics.length ? s.topics : fresh.topics,
    blocks: Array.isArray(s.blocks) && s.blocks.length ? s.blocks : fresh.blocks,
    customPlans: Array.isArray(s.customPlans) ? s.customPlans : [],
    prepared: Array.isArray(s.prepared) ? s.prepared : [],
    trainings: Array.isArray(s.trainings) ? s.trainings : [],
    ratings: Array.isArray(s.ratings) ? s.ratings : [],
    problems: Array.isArray(s.problems) ? s.problems : [],
    marks: Array.isArray(s.marks) ? s.marks : [],
    sync: { ...fresh.sync, ...(s.sync || {}) },
  };
  delete out.sync.coachEnabled;
  delete out.sync.coachModel;
  if (!Array.isArray(out.sync.pendingReviews)) out.sync.pendingReviews = [];
  if (!Array.isArray(out.sync.lastAutoSummary)) out.sync.lastAutoSummary = [];
  return out;
}

export function migrateLegacyState(old) {
  if (!old || old.version !== 1) return null;
  const s = createEmptyState(false);
  s.theme = old.theme === 'dark' ? 'dark' : 'light';
  s.currentPlan = old.current || 'T1';
  s.marks = Array.isArray(old.marks) ? old.marks : [];
  s.customPlans = Array.isArray(old.custom)
    ? old.custom.map(c => ({
        id: c.id,
        name: c.name,
        list: (c.list || []).map(x => ({ id: x.id, minutes: x.m ?? x.minutes ?? 0 })),
      }))
    : [];

  const doneSet = new Set(Array.isArray(old.done) ? old.done : []);
  const logs = Array.isArray(old.logs) ? [...old.logs].reverse() : [];
  for (const l of logs) {
    const trId = nextPrefixedId('TR', s.trainings.map(x => x.id));
    s.trainings.push({
      id: trId,
      date: l.date || '',
      partOfDay: '',
      plan: '',
      prepId: '',
      name: l.name || 'Trénink',
      minutes: Number(l.minutes) || 60,
      share: l.share === '' || l.share == null ? '' : Number(l.share),
      matches: l.matches || '',
      partner: l.partner || '',
      notes: l.notes || '',
      played: Array.isArray(l.played) ? l.played : [],
      counts: Array.isArray(l.counts) ? l.counts : [],
      source: 'Migrace',
      updatedAt: nowStamp(),
    });
    for (const r of l.ratings || []) {
      const hId = nextPrefixedId('H', s.ratings.map(x => x.id));
      s.ratings.push({
        id: hId,
        trainingId: trId,
        date: l.date || '',
        topicCode: r.c || '',
        context: r.ctx || '',
        grade: r.grade === '' || r.grade == null ? '' : Number(r.grade),
        serveLength: r.length || '',
        rubber: r.rubber || '',
        receiveKind: r.kind || '',
        note: r.note || '',
        source: 'Migrace',
        updatedAt: nowStamp(),
      });
      if (r.problem) {
        const legacyKey = [l.id, r.c, r.ctx, r.problem].join('|');
        const prId = nextPrefixedId('PR', s.problems.map(x => x.id));
        s.problems.push({
          id: prId,
          firstTrainingId: trId,
          createdDate: l.date || '',
          topicCode: r.c || '',
          context: r.ctx || '',
          status: doneSet.has(legacyKey) ? 'Vyřešený' : 'Otevřený',
          finding: r.problem,
          detail: '',
          cause: 'Zatím neznámá',
          drills: [],
          verification: '',
          history: [`${l.date || ''} (${trId}): ${r.problem}`],
          updatedAt: nowStamp(),
          source: 'Migrace',
        });
      }
    }
  }
  sortStateCollections(s);
  return s;
}

export function restoreBackupState(parsed, currentSync = {}) {
  if (!parsed || typeof parsed !== 'object' || (parsed.version !== 1 && parsed.version !== 2)) {
    throw new Error('Neplatná verze zálohy SpinLab.');
  }
  // Strict structural check BEFORE filling defaults so corrupted backups never wipe local state!
  if (parsed.version === 2) {
    if (!Array.isArray(parsed.trainings) || !Array.isArray(parsed.ratings)) {
      throw new Error('Poškozená záloha: chybí platné pole tréninků nebo hodnocení.');
    }
    if (parsed.problems !== undefined && !Array.isArray(parsed.problems)) {
      throw new Error('Poškozená záloha: neplatné pole problémů.');
    }
    if (parsed.prepared !== undefined && !Array.isArray(parsed.prepared)) {
      throw new Error('Poškozená záloha: neplatné pole příprav.');
    }
    if (parsed.customPlans !== undefined && !Array.isArray(parsed.customPlans)) {
      throw new Error('Poškozená záloha: neplatné pole vlastních sestav.');
    }
  } else if (parsed.version === 1 && !Array.isArray(parsed.logs)) {
    throw new Error('Poškozená záloha v1: chybí pole záznamů.');
  }

  const restored = parsed.version === 1 ? migrateLegacyState(parsed) : normalizeState(parsed);
  if (!restored) throw new Error('Zálohu se nepodařilo převést.');
  const backupPilotIsolated = Boolean(parsed.sync?.pilotLocalOnly);
  const sameSheet = Boolean(
    (currentSync.sheetId && parsed.sync?.sheetId && parsed.sync.sheetId === currentSync.sheetId) ||
    (currentSync.url && parsed.sync?.url && currentSync.url.trim() === parsed.sync.url.trim())
  );
  // Keep current live sync connection details intact, preserve pilot isolation, and use same-sheet restore mode
  // so restoring an older backup NEVER deletes newer remote rows and NEVER duplicates existing IDs!
  restored.sync = {
    ...restored.sync,
    url: currentSync.url || restored.sync.url || '',
    token: currentSync.token || restored.sync.token || '',
    sheetName: currentSync.sheetName || restored.sync.sheetName || '',
    sheetId: currentSync.sheetId || restored.sync.sheetId || '',
    sheetHash: currentSync.sheetHash || '',
    revision: currentSync.revision || 0,
    baseSnapshot: null,
    localCleared: !sameSheet,
    restoreMode: sameSheet ? 'same-sheet' : (parsed.version === 1 ? 'legacy' : 'external'),
    pilotLocalOnly: backupPilotIsolated,
    pendingBatchOpId: '',
    dirty: !backupPilotIsolated,
  };
  sortStateCollections(restored);
  return restored;
}

export function extractCanonicalSnapshot(s) {
  return structuredClone({
    profile: s.profile || [],
    goals: s.goals || [],
    topics: s.topics || [],
    blocks: s.blocks || [],
    customPlans: s.customPlans || [],
    prepared: s.prepared || [],
    trainings: s.trainings || [],
    ratings: s.ratings || [],
    problems: s.problems || [],
  });
}

export function sortStateCollections(s) {
  const partRank = { Večer: 4, Odpoledne: 3, Dopoledne: 2, Ráno: 1, '': 0 };
  s.trainings.sort((a, b) =>
    (b.date || '').localeCompare(a.date || '') ||
    (partRank[b.partOfDay || ''] || 0) - (partRank[a.partOfDay || ''] || 0) ||
    (b.id || '').localeCompare(a.id || '')
  );
  s.prepared.sort((a, b) => {
    const rank = { Naplánovaný: 0, Odehraný: 1, Zrušený: 2 };
    return (rank[a.status] ?? 9) - (rank[b.status] ?? 9) ||
      (a.date || '').localeCompare(b.date || '') ||
      (a.id || '').localeCompare(b.id || '');
  });
  s.problems.sort((a, b) => {
    const rank = { Otevřený: 0, 'Řeší se': 1, Vyřešený: 2 };
    return (rank[a.status] ?? 9) - (rank[b.status] ?? 9) ||
      (b.updatedAt || '').localeCompare(a.updatedAt || '');
  });
}

export function allocateId(state, prefix) {
  // Server is the single source of truth for canonical IDs when connected to Google Sheets!
  // Offline edits get collision-free local draft IDs (L-TR-..., L-H-..., L-PR-..., L-P-...)
  // that the server atomically mints into sequential TRxxxx/Hxxxx/PRxxxx/Pxxxx on sync.
  if (state?.sync?.url?.trim()) {
    return makeLocalDraftId(prefix);
  }
  const floor = state.sync?.volnaId?.max?.[prefix] || 0;
  let list = [];
  if (prefix === 'P') list = state.prepared.map(x => x.id);
  else if (prefix === 'TR') list = state.trainings.map(x => x.id);
  else if (prefix === 'H') list = state.ratings.map(x => x.id);
  else if (prefix === 'PR') list = state.problems.map(x => x.id);
  return nextPrefixedId(prefix, list, floor);
}

/**
 * Rewrites all local draft IDs across a state object according to the server-minted `idMap`.
 */
export function applyIdMapToState(state, idMap) {
  if (!idMap || !Object.keys(idMap).length) return state;
  const mapId = id => (id && idMap[id] ? idMap[id] : id);
  const replaceInText = text => {
    let out = String(text || '');
    for (const [oldId, newId] of Object.entries(idMap)) {
      if (out.includes(oldId)) out = out.split(oldId).join(newId);
    }
    return out;
  };
  const dedupeById = (arr, key = 'id') => {
    const seen = new Map();
    for (const item of arr || []) {
      const k = item?.[key];
      if (!k || !seen.has(k)) seen.set(k || Symbol(), item);
    }
    return [...seen.values()];
  };
  for (const p of state.prepared || []) {
    p.id = mapId(p.id);
    p.trainingId = mapId(p.trainingId);
    p.problemId = mapId(p.problemId);
  }
  for (const t of state.trainings || []) {
    t.id = mapId(t.id);
    t.prepId = mapId(t.prepId);
  }
  for (const r of state.ratings || []) {
    r.id = mapId(r.id);
    r.trainingId = mapId(r.trainingId);
  }
  for (const pr of state.problems || []) {
    pr.id = mapId(pr.id);
    pr.firstTrainingId = mapId(pr.firstTrainingId);
    if (Array.isArray(pr.history)) pr.history = pr.history.map(replaceInText);
  }
  state.prepared = dedupeById(state.prepared);
  state.trainings = dedupeById(state.trainings);
  state.ratings = dedupeById(state.ratings);
  state.problems = dedupeById(state.problems);
  if (state.active?.prepId) state.active.prepId = mapId(state.active.prepId);
  sortStateCollections(state);
  return state;
}

/**
 * Builds minimal row-level delta operations (`create` / `upsert` / `delete`) comparing
 * `targetState` against `remoteState` (using `remoteHashes` for per-row optimistic concurrency).
 * Only rows actually added, modified, or explicitly deleted are emitted!
 */
export function buildRowDeltaOps(remoteState, targetState, remoteHashes = null) {
  const remotePayload = stateToSheetPayload(remoteState);
  const targetPayload = stateToSheetPayload(targetState);
  const rComputedHashes = computePayloadHashes(remotePayload);
  const tComputedHashes = computePayloadHashes(targetPayload);
  const liveRemoteHashes = remoteHashes || rComputedHashes;

  const tables = [
    { key: 'profil', idHeader: 'Klíč' },
    { key: 'cile', idHeader: 'ID' },
    { key: 'katalog', idHeader: 'Kód' },
    { key: 'plany', idHeader: 'ID_bloku' },
    { key: 'priprava', idHeader: 'ID' },
    { key: 'treninky', idHeader: 'ID' },
    { key: 'hodnoceni', idHeader: 'ID' },
    { key: 'problemy', idHeader: 'ID' },
  ];

  const ops = [];
  for (const { key, idHeader } of tables) {
    const rMap = new Map((remotePayload[key] || []).map(r => [String(r[idHeader] || '').trim(), r]));
    const tMap = new Map((targetPayload[key] || []).map(r => [String(r[idHeader] || '').trim(), r]));

    // Creates and updates (compare against rComputedHashes so sanitized invalid cells aren't misdetected as local edits!)
    for (const [id, row] of tMap.entries()) {
      if (!id) continue;
      const hashKey = `${key}:${id}`;
      if (!rMap.has(id)) {
        ops.push({ table: key, op: 'create', id, row, expectedRowHash: null });
      } else if (tComputedHashes[hashKey] !== rComputedHashes[hashKey]) {
        ops.push({ table: key, op: 'update', id, row, expectedRowHash: liveRemoteHashes[hashKey] || null });
      }
    }

    // Explicit deletions (present in remoteState, absent in targetState)
    for (const [id] of rMap.entries()) {
      if (!id || tMap.has(id)) continue;
      const hashKey = `${key}:${id}`;
      ops.push({ table: key, op: 'delete', id, row: null, expectedRowHash: liveRemoteHashes[hashKey] || null });
    }
  }
  return ops;
}

// ---------- Canonical Content Hashing (matches Code.gs 1:1) ----------

function normPctStr(raw) {
  const s = String(raw ?? '').replace(/\s/g, '').replace(',', '.');
  if (s === '') return '';
  if (s.endsWith('%')) {
    const n = Number(s.slice(0, -1));
    return Number.isNaN(n) ? s : `${Math.round(n)}%`;
  }
  const n = Number(s);
  if (Number.isNaN(n)) return s;
  if (n >= 0 && n <= 1) return `${Math.round(n * 100)}%`;
  return `${Math.round(n)}%`;
}

export function fnvHash(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = (h + ((h << 1) + (h << 4) + (h << 7) + (h << 8) + (h << 24))) >>> 0;
  }
  return h.toString(36);
}

export function hashSheetRecord(tableKey, r) {
  let tuple = [];
  if (tableKey === 'profil') {
    tuple = [r.Klíč, r.Kategorie, r.Položka, r.Hodnota, r.Poznámka];
  } else if (tableKey === 'cile') {
    tuple = [r.ID, r.Priorita, r.Dlouhodobý_cíl, r.Související_kódy, r.Ukazatel_pokroku, r.Aktivní];
  } else if (tableKey === 'katalog') {
    tuple = [r.Kód, r.Oblast, r.Téma, r.Kdy_vybrat, r.Otázka_k_hodnocení, r.Aktivní];
  } else if (tableKey === 'plany') {
    tuple = [
      r.ID_bloku, r.Plán, r.Název_plánu, r.Pořadí, r.Cvičení,
      r.Kód_tématu, r.Priorita, r.Minuty, r.Rozsah, r.Pauza,
      r.Zadání, r.Schéma_JSON, r.Vlastní, r.Aktivní,
    ];
  } else if (tableKey === 'priprava') {
    tuple = [
      r.ID, r.Datum, r.Část_dne, r.Stav, r.Název,
      r.ID_bloků, r.Minuty, r.Kód_tématu, r.Vazba_problém,
      r.Zadání_sparing, r.Zdroj, r.ID_tréninku,
    ];
  } else if (tableKey === 'treninky') {
    tuple = [
      r.ID, r.Datum, r.Část_dne, r.Plán, r.ID_přípravy,
      r.Název, r.Minuty, normPctStr(r.Pro_sparinga), r.Zápasy, r.Sparing,
      r.Poznámka, r.Odehrané_bloky_JSON || '[]', r.Pokusy_JSON || '[]', r.Zdroj,
    ];
  } else if (tableKey === 'hodnoceni') {
    tuple = [
      r.ID, r.ID_tréninku, r.Datum, r.Kód_tématu,
      r.Situace, r.Známka, r.Podání_délka, r.Můj_potah,
      r.Způsob_příjmu, r.Pozorování, r.Zdroj,
    ];
  } else if (tableKey === 'problemy') {
    tuple = [
      r.ID, r.První_trénink, r.Datum_vzniku, r.Kód_tématu, r.Situace,
      r.Stav, r.Zjištění, r.Upřesnění, r.Příčina,
      r.Doporučené_cvičení, r.Ověření, r.Vývoj, r.Zdroj,
    ];
  }
  return fnvHash(tuple.map(v => String(v ?? '').trim()).join('\u001f'));
}

export function computePayloadHashes(payload) {
  const map = {};
  for (const tk of ['profil', 'cile', 'katalog', 'plany', 'priprava', 'treninky', 'hodnoceni', 'problemy']) {
    for (const r of payload[tk] || []) {
      const id = String(tk === 'profil' ? r.Klíč : tk === 'katalog' ? r.Kód : tk === 'plany' ? r.ID_bloku : r.ID || '').trim();
      if (!id) continue;
      map[`${tk}:${id}`] = hashSheetRecord(tk, r);
    }
  }
  return map;
}

// ---------- Sheet Serialization (PWA <-> Google Apps Script) ----------

function safeJsonParse(str, fallback) {
  if (!str) return fallback;
  try {
    return JSON.parse(str);
  } catch {
    return fallback;
  }
}

export function stateToSheetPayload(s) {
  const blockRows = s.blocks.map(b => ({
    ID_bloku: b.id,
    Plán: b.plan,
    Název_plánu: b.planName || b.plan,
    Pořadí: b.order || '',
    Cvičení: b.name,
    Kód_tématu: b.topicCode || '',
    Priorita: b.priority || '',
    Minuty: b.minutes ? Number(b.minutes) : '',
    Rozsah: b.dose || '',
    Pauza: b.rest || '',
    Zadání: b.hint || '',
    Schéma_JSON: b.route && b.route.length ? JSON.stringify(b.route) : '',
    Vlastní: b.custom ? 'Ano' : 'Ne',
    Aktivní: b.active === false ? 'Ne' : 'Ano',
  }));

  const customPlanRows = (s.customPlans || []).flatMap(cp =>
    (cp.list || []).map((item, idx) => ({
      ID_bloku: `${cp.id}#${idx + 1}`,
      Plán: `${CUSTOM_PLAN_PREFIX}${cp.id}`,
      Název_plánu: cp.name || cp.id,
      Pořadí: idx + 1,
      Cvičení: item.id,
      Kód_tématu: '',
      Priorita: '',
      Minuty: item.minutes ? Number(item.minutes) : '',
      Rozsah: '',
      Pauza: '',
      Zadání: '',
      Schéma_JSON: JSON.stringify({ blockId: item.id, minutes: Number(item.minutes) || 0 }),
      Vlastní: 'Ano',
      Aktivní: 'Ano',
    }))
  );

  return {
    profil: s.profile.map(p => ({
      Klíč: p.key,
      Kategorie: p.category,
      Položka: p.label,
      Hodnota: p.value,
      Poznámka: p.note || '',
      Upraveno: p.updatedAt || nowStamp(),
    })),
    cile: s.goals.map(g => ({
      ID: g.id,
      Priorita: g.priority || 'Neurčena',
      Dlouhodobý_cíl: g.title,
      Související_kódy: Array.isArray(g.codes) ? g.codes.join(', ') : (g.codes || ''),
      Ukazatel_pokroku: g.metric || '',
      Aktivní: g.active === false ? 'Ne' : 'Ano',
      Upraveno: g.updatedAt || nowStamp(),
    })),
    katalog: s.topics.map(t => ({
      Kód: t.code,
      Oblast: t.area,
      Téma: t.name,
      Kdy_vybrat: t.desc || '',
      Otázka_k_hodnocení: t.question || '',
      Aktivní: t.active === false ? 'Ne' : 'Ano',
    })),
    plany: [...blockRows, ...customPlanRows],
    priprava: s.prepared.map(p => ({
      ID: p.id,
      Datum: p.date || '',
      Část_dne: p.partOfDay || '',
      Stav: p.status || 'Naplánovaný',
      Název: p.name || '',
      ID_bloků: Array.isArray(p.blockIds) ? p.blockIds.join(', ') : (p.blockIds || ''),
      Minuty: p.minutes ? Number(p.minutes) : '',
      Kód_tématu: p.topicCode || '',
      Vazba_problém: p.problemId || '',
      Zadání_sparing: p.sparringHint || '',
      Zdroj: p.source || 'Aplikace',
      ID_tréninku: p.trainingId || '',
      Upraveno: p.updatedAt || nowStamp(),
    })),
    treninky: s.trainings.map(t => ({
      ID: t.id,
      Datum: t.date || '',
      Část_dne: t.partOfDay || '',
      Plán: t.plan || '',
      ID_přípravy: t.prepId || '',
      Název: t.name || '',
      Minuty: Number(t.minutes) || '',
      Pro_sparinga: t.share === '' || t.share == null ? '' : `${t.share}%`,
      Zápasy: t.matches || '',
      Sparing: t.partner || '',
      Poznámka: t.notes || '',
      Odehrané_bloky_JSON: JSON.stringify(t.played || []),
      Pokusy_JSON: JSON.stringify(t.counts || []),
      Zdroj: t.source || 'Aplikace',
      Upraveno: t.updatedAt || nowStamp(),
    })),
    hodnoceni: s.ratings.map(r => ({
      ID: r.id,
      ID_tréninku: r.trainingId || '',
      Datum: r.date || '',
      Kód_tématu: r.topicCode || '',
      Téma: '',
      Situace: r.context || '',
      Známka: r.grade === '' || r.grade == null ? '' : Number(r.grade),
      Podání_délka: r.serveLength || '',
      Můj_potah: r.rubber || '',
      Způsob_příjmu: r.receiveKind || '',
      Pozorování: r.note || '',
      Zdroj: r.source || 'Aplikace',
      Upraveno: r.updatedAt || nowStamp(),
    })),
    problemy: s.problems.map(pr => ({
      ID: pr.id,
      První_trénink: pr.firstTrainingId || '',
      Datum_vzniku: pr.createdDate || '',
      Kód_tématu: pr.topicCode || '',
      Situace: pr.context || '',
      Stav: pr.status || 'Otevřený',
      Zjištění: pr.finding || '',
      Upřesnění: pr.detail || '',
      Příčina: pr.cause || 'Zatím neznámá',
      Doporučené_cvičení: Array.isArray(pr.drills) ? pr.drills.join(', ') : (pr.drills || ''),
      Ověření: pr.verification || '',
      Vývoj: Array.isArray(pr.history) ? pr.history.join('\n') : (pr.history || ''),
      Poslední_změna: pr.updatedAt || nowStamp(),
      Zdroj: pr.source || 'Aplikace',
    })),
  };
}

/**
 * Validates canonical rows pulled directly from Google Sheets (e.g. manual cell edits).
 * Returns { issues: [...], sanitizedPayload }.
 */
export function validateCanonicalPayload(payload) {
  const issues = [];
  const d = structuredClone(payload || {});

  if (Array.isArray(d.hodnoceni)) {
    for (const r of d.hodnoceni) {
      if (r.Známka !== '' && r.Známka != null) {
        const raw = String(r.Známka).trim();
        if (!/^[1-5]$/.test(raw)) {
          issues.push({
            sheet: 'Hodnocení',
            id: r.ID || '?',
            field: 'Známka',
            rawValue: raw,
            message: `Hodnocení ${r.ID || '?'} v listu Hodnocení má neplatnou známku „${raw}“ (povoleno jen 1 až 5).`,
          });
          r.Známka = '';
        }
      }
      if (r.Situace && !['Cvičení', 'Zápas'].includes(r.Situace)) {
        issues.push({
          sheet: 'Hodnocení',
          id: r.ID || '?',
          field: 'Situace',
          rawValue: r.Situace,
          message: `Hodnocení ${r.ID || '?'} má neplatnou situaci „${r.Situace}“.`,
        });
        r.Situace = '';
      }
    }
  }

  if (Array.isArray(d.treninky)) {
    for (const r of d.treninky) {
      if (r.Datum && parseDateString(r.Datum) === null) {
        issues.push({
          sheet: 'Tréninky',
          id: r.ID || '?',
          field: 'Datum',
          rawValue: r.Datum,
          message: `Trénink ${r.ID || '?'} má neplatné datum „${r.Datum}“.`,
        });
      }
      if (r.Minuty !== '' && r.Minuty != null) {
        const m = Number(r.Minuty);
        if (!Number.isInteger(m) || m < 1 || m > 1440) {
          issues.push({
            sheet: 'Tréninky',
            id: r.ID || '?',
            field: 'Minuty',
            rawValue: String(r.Minuty),
            message: `Trénink ${r.ID || '?'} má neplatnou délku „${r.Minuty}“.`,
          });
        }
      }
      if (r.Pro_sparinga !== '' && r.Pro_sparinga != null && Number.isNaN(parsePercent(r.Pro_sparinga))) {
        issues.push({
          sheet: 'Tréninky',
          id: r.ID || '?',
          field: 'Pro_sparinga',
          rawValue: String(r.Pro_sparinga),
          message: `Trénink ${r.ID || '?'} má neplatný podíl pro sparinga „${r.Pro_sparinga}“.`,
        });
        r.Pro_sparinga = '';
      }
      if (r.Část_dne && !PARTS_OF_DAY.includes(r.Část_dne)) {
        issues.push({
          sheet: 'Tréninky',
          id: r.ID || '?',
          field: 'Část_dne',
          rawValue: r.Část_dne,
          message: `Trénink ${r.ID || '?'} má neplatnou část dne „${r.Část_dne}“.`,
        });
      }
    }
  }

  if (Array.isArray(d.problemy)) {
    for (const r of d.problemy) {
      if (r.Stav && !PROBLEM_STATUSES.includes(r.Stav)) {
        issues.push({
          sheet: 'Problémy',
          id: r.ID || '?',
          field: 'Stav',
          rawValue: r.Stav,
          message: `Problém ${r.ID || '?'} má neplatný stav „${r.Stav}“.`,
        });
        r.Stav = 'Otevřený';
      }
    }
  }

  if (Array.isArray(d.priprava)) {
    for (const r of d.priprava) {
      if (r.Stav && !PREP_STATUSES.includes(r.Stav)) {
        issues.push({
          sheet: 'Příprava',
          id: r.ID || '?',
          field: 'Stav',
          rawValue: r.Stav,
          message: `Příprava ${r.ID || '?'} má neplatný stav „${r.Stav}“.`,
        });
        r.Stav = 'Naplánovaný';
      }
    }
  }

  // Cross-sheet referential integrity check (catches orphaned ratings/problems/preparations after manual row deletes in Sheets)
  const validTrIds = new Map((d.treninky || []).map(t => [String(t.ID || '').trim().toUpperCase(), t.ID]));
  if (Array.isArray(d.hodnoceni)) {
    for (const r of d.hodnoceni) {
      const trRef = String(r.ID_tréninku || '').trim().toUpperCase();
      if (trRef && validTrIds.has(trRef)) r.ID_tréninku = validTrIds.get(trRef);
      if (trRef && !validTrIds.has(trRef)) {
        issues.push({
          sheet: 'Hodnocení',
          id: r.ID || '?',
          field: 'ID_tréninku',
          rawValue: trRef,
          message: `Hodnocení ${r.ID || '?'} odkazuje na neexistující trénink ${trRef} (pravděpodobně smazaný v Tabulce).`,
        });
      }
    }
  }
  if (Array.isArray(d.problemy)) {
    for (const r of d.problemy) {
      const trRef = String(r.První_trénink || '').trim().toUpperCase();
      if (trRef && validTrIds.has(trRef)) r.První_trénink = validTrIds.get(trRef);
      if (trRef && !validTrIds.has(trRef)) {
        issues.push({
          sheet: 'Problémy',
          id: r.ID || '?',
          field: 'První_trénink',
          rawValue: trRef,
          message: `Problém ${r.ID || '?'} odkazuje na neexistující trénink ${trRef}.`,
        });
      }
    }
  }

  return { issues, sanitizedPayload: d };
}

export function sheetPayloadToState(payload, currentState) {
  const next = structuredClone(currentState);
  const d = payload || {};

  if (Array.isArray(d.profil) && d.profil.length) {
    next.profile = d.profil.map(r => ({
      key: r.Klíč || '',
      category: r.Kategorie || 'Poznámka',
      label: r.Položka || '',
      value: r.Hodnota || '',
      note: r.Poznámka || '',
      updatedAt: r.Upraveno || '',
    }));
  }

  if (Array.isArray(d.cile) && d.cile.length) {
    next.goals = d.cile.map(r => ({
      id: r.ID || '',
      priority: r.Priorita || 'Neurčena',
      title: r.Dlouhodobý_cíl || '',
      codes: String(r.Související_kódy || '').split(/[,;]+/).map(x => x.trim()).filter(Boolean),
      metric: r.Ukazatel_pokroku || '',
      active: String(r.Aktivní || '').trim().toLowerCase() !== 'ne',
      updatedAt: r.Upraveno || '',
    }));
  }

  if (Array.isArray(d.katalog) && d.katalog.length) {
    next.topics = d.katalog.map(r => ({
      code: r.Kód || '',
      area: r.Oblast || 'Ostatní',
      name: r.Téma || r.Kód || '',
      desc: r.Kdy_vybrat || '',
      question: r.Otázka_k_hodnocení || '',
      active: String(r.Aktivní || '').trim().toLowerCase() !== 'ne',
    }));
  }

  if (Array.isArray(d.plany) && d.plany.length) {
    const regularBlocks = [];
    const customMap = new Map();
    for (const r of d.plany) {
      const planCode = String(r.Plán || '');
      if (planCode.startsWith(CUSTOM_PLAN_PREFIX)) {
        const cpId = planCode.slice(CUSTOM_PLAN_PREFIX.length);
        if (!customMap.has(cpId)) {
          customMap.set(cpId, { id: cpId, name: r.Název_plánu || cpId, items: [] });
        }
        const meta = safeJsonParse(r.Schéma_JSON, null);
        customMap.get(cpId).items.push({
          order: Number(r.Pořadí) || 999,
          id: meta?.blockId || r.Cvičení || '',
          minutes: meta?.minutes != null ? Number(meta.minutes) : (Number(r.Minuty) || 0),
        });
      } else {
        regularBlocks.push({
          id: r.ID_bloku || '',
          plan: planCode || 'VLASTNI',
          planName: r.Název_plánu || planCode || 'Vlastní',
          order: Number(r.Pořadí) || 0,
          name: r.Cvičení || r.ID_bloku || '',
          topicCode: r.Kód_tématu || '',
          priority: Number(r.Priorita) || 0,
          minutes: Number(r.Minuty) || 0,
          dose: r.Rozsah || '',
          rest: r.Pauza || '',
          hint: r.Zadání || '',
          route: safeJsonParse(r.Schéma_JSON, null),
          custom: r.Vlastní === 'Ano',
          active: String(r.Aktivní || '').trim().toLowerCase() !== 'ne',
        });
      }
    }
    if (regularBlocks.length) next.blocks = regularBlocks;
    next.customPlans = [...customMap.values()].map(cp => ({
      id: cp.id,
      name: cp.name,
      list: cp.items.sort((a, b) => a.order - b.order).map(({ id, minutes }) => ({ id, minutes })),
    }));
  }

  if (Array.isArray(d.priprava)) {
    next.prepared = d.priprava.map(r => ({
      id: r.ID || '',
      date: r.Datum || '',
      partOfDay: r.Část_dne || '',
      status: r.Stav || 'Naplánovaný',
      name: r.Název || '',
      blockIds: String(r.ID_bloků || '').split(/[,;]+/).map(x => x.trim()).filter(Boolean),
      minutes: Number(r.Minuty) || 0,
      topicCode: r.Kód_tématu || '',
      problemId: r.Vazba_problém || '',
      sparringHint: r.Zadání_sparing || '',
      source: r.Zdroj || 'Tabulka',
      trainingId: r.ID_tréninku || '',
      updatedAt: r.Upraveno || '',
    }));
  }

  if (Array.isArray(d.treninky)) {
    next.trainings = d.treninky.map(r => {
      const shareParsed = parsePercent(r.Pro_sparinga);
      return {
        id: r.ID || '',
        date: r.Datum || '',
        partOfDay: r.Část_dne || '',
        plan: r.Plán || '',
        prepId: r.ID_přípravy || '',
        name: r.Název || 'Trénink',
        minutes: Number(r.Minuty) || 0,
        share: Number.isNaN(shareParsed) ? '' : shareParsed,
        matches: r.Zápasy || '',
        partner: r.Sparing || '',
        notes: r.Poznámka || '',
        played: safeJsonParse(r.Odehrané_bloky_JSON, []),
        counts: safeJsonParse(r.Pokusy_JSON, []),
        source: r.Zdroj || 'Tabulka',
        updatedAt: r.Upraveno || '',
      };
    });
  }

  if (Array.isArray(d.hodnoceni)) {
    next.ratings = d.hodnoceni.map(r => ({
      id: r.ID || '',
      trainingId: r.ID_tréninku || '',
      date: r.Datum || '',
      topicCode: r.Kód_tématu || '',
      context: r.Situace || '',
      grade: r.Známka === '' || r.Známka == null ? '' : Number(r.Známka),
      serveLength: r.Podání_délka || '',
      rubber: r.Můj_potah || '',
      receiveKind: r.Způsob_příjmu || '',
      note: r.Pozorování || '',
      source: r.Zdroj || 'Tabulka',
      updatedAt: r.Upraveno || '',
    }));
  }

  if (Array.isArray(d.problemy)) {
    next.problems = d.problemy.map(r => ({
      id: r.ID || '',
      firstTrainingId: r.První_trénink || '',
      createdDate: r.Datum_vzniku || '',
      topicCode: r.Kód_tématu || '',
      context: r.Situace || '',
      status: r.Stav || 'Otevřený',
      finding: r.Zjištění || '',
      detail: r.Upřesnění || '',
      cause: r.Příčina || 'Zatím neznámá',
      drills: String(r.Doporučené_cvičení || '').split(/[,;]+/).map(x => x.trim()).filter(Boolean),
      verification: r.Ověření || '',
      history: String(r.Vývoj || '').split(/\r?\n/).map(x => x.trim()).filter(Boolean),
      updatedAt: r.Poslední_změna || '',
      source: r.Zdroj || 'Tabulka',
    }));
  }

  sortStateCollections(next);
  return next;
}
