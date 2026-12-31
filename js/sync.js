import { BASE_PLANS } from './default-data.js';
import { reconcileInbox } from './reconcile.js';
import {
  applyIdMapToState,
  buildRowDeltaOps,
  computePayloadHashes,
  extractCanonicalSnapshot,
  fnvHash,
  sheetPayloadToState,
  sortStateCollections,
  stateToSheetPayload,
  validateCanonicalPayload,
} from './state.js';
import { isLocalDraftId, nextPrefixedId, nowStamp } from './utils.js';

async function postApi(url, payload) {
  const res = await fetch(url.trim(), {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify(payload),
    redirect: 'follow',
  });
  const text = await res.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error('Server nevrátil platný JSON. Ověř URL webové aplikace a přístup „Kdokoli“ v Apps Scriptu.');
  }
  if (!json.ok && !json.conflict) {
    throw new Error(json.error || 'Chyba komunikace s Google Tabulkou.');
  }
  return json;
}

export function isSyncConfigured(state) {
  return Boolean(state?.sync?.url?.trim() && state?.sync?.token?.trim());
}

export async function pingSync(url, token) {
  return postApi(url, { token: token.trim(), action: 'ping' });
}

// ---------- 3-Way Field-Level Merge & Server-Authoritative Draft Handling ----------

const COLLECTIONS = [
  { stateKey: 'profile', sheetKey: 'profil', idKey: 'key', prefix: null, ignore: ['updatedAt'] },
  { stateKey: 'goals', sheetKey: 'cile', idKey: 'id', prefix: null, ignore: ['updatedAt'] },
  { stateKey: 'topics', sheetKey: 'katalog', idKey: 'code', prefix: null, ignore: [] },
  { stateKey: 'blocks', sheetKey: 'plany', idKey: 'id', prefix: null, ignore: [] },
  { stateKey: 'customPlans', sheetKey: null, idKey: 'id', prefix: null, ignore: [] },
  { stateKey: 'prepared', sheetKey: 'priprava', idKey: 'id', prefix: 'P', ignore: ['updatedAt'] },
  { stateKey: 'trainings', sheetKey: 'treninky', idKey: 'id', prefix: 'TR', ignore: ['updatedAt'] },
  { stateKey: 'ratings', sheetKey: 'hodnoceni', idKey: 'id', prefix: 'H', ignore: ['updatedAt'] },
  { stateKey: 'problems', sheetKey: 'problemy', idKey: 'id', prefix: 'PR', ignore: ['updatedAt'] },
];

const TABLE_TO_COLLECTION = {
  profil: { stateKey: 'profile', idKey: 'key' },
  cile: { stateKey: 'goals', idKey: 'id' },
  katalog: { stateKey: 'topics', idKey: 'code' },
  plany: { stateKey: 'blocks', idKey: 'id' },
  priprava: { stateKey: 'prepared', idKey: 'id' },
  treninky: { stateKey: 'trainings', idKey: 'id' },
  hodnoceni: { stateKey: 'ratings', idKey: 'id' },
  problemy: { stateKey: 'problems', idKey: 'id' },
};

function canonicalizeForCompare(v) {
  if (v === null || v === undefined) return v;
  if (Array.isArray(v)) return v.map(canonicalizeForCompare);
  if (typeof v === 'object') {
    const out = {};
    for (const k of Object.keys(v).sort()) {
      out[k] = canonicalizeForCompare(v[k]);
    }
    return out;
  }
  return v;
}

function stableVal(v) {
  if (v === null || v === undefined) return '';
  if (Array.isArray(v) || typeof v === 'object') return JSON.stringify(canonicalizeForCompare(v));
  return String(v);
}

function recordsEqual(a, b, ignoreFields = []) {
  if (!a || !b) return false;
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const k of keys) {
    if (ignoreFields.includes(k)) continue;
    if (stableVal(a[k]) !== stableVal(b[k])) return false;
  }
  return true;
}

function mergeTwoObjectsThreeWay(baseObj, localObj, remoteObj, ignoreFields, meta) {
  const merged = structuredClone(remoteObj);
  const conflicts = [];
  let tookLocal = false;
  const keys = new Set([...Object.keys(baseObj || {}), ...Object.keys(localObj || {}), ...Object.keys(remoteObj || {})]);

  for (const k of keys) {
    if (ignoreFields.includes(k)) continue;
    const bVal = baseObj ? stableVal(baseObj[k]) : null;
    const lVal = stableVal(localObj[k]);
    const rVal = stableVal(remoteObj[k]);

    if (lVal === rVal) {
      merged[k] = structuredClone(localObj[k]);
    } else if (baseObj) {
      if (lVal === bVal && rVal !== bVal) {
        merged[k] = structuredClone(remoteObj[k]);
      } else if (lVal !== bVal && rVal === bVal) {
        merged[k] = structuredClone(localObj[k]);
        tookLocal = true;
      } else {
        conflicts.push({
          collection: meta.stateKey,
          id: meta.id,
          field: k,
          base: baseObj[k],
          local: localObj[k],
          remote: remoteObj[k],
        });
      }
    } else {
      conflicts.push({
        collection: meta.stateKey,
        id: meta.id,
        field: k,
        base: undefined,
        local: localObj[k],
        remote: remoteObj[k],
      });
    }
  }
  return { merged, conflicts, tookLocal };
}

// Reallocate independent custom exercises before merging their parent records.
function distinguishExercises(source, remote, base) {
  const local = structuredClone(source);
  const key = id => String(id).trim().toUpperCase();
  const known = new Set((base?.blocks || []).map(b => key(b.id)));
  const byId = new Map(remote.blocks.map(b => [key(b.id), b]));
  const used = new Set([...byId.keys(), ...local.blocks.map(b => key(b.id))]);
  const mapped = new Map();
  let n = 1;
  for (const b of local.blocks) {
    const other = byId.get(key(b.id));
    if (!other || known.has(key(b.id)) || !(b.custom || other.custom)) continue;
    const comparable = x => stateToSheetPayload({ ...source, blocks: [x], customPlans: [] }).plany[0];
    if (JSON.stringify(comparable(b)) === JSON.stringify(comparable(other))) continue;
    let id;
    do { id = 'V-' + String(n++).padStart(2, '0'); } while (used.has(id));
    mapped.set(key(b.id), id);
    used.add(id);
    b.id = id;
  }
  if (!mapped.size && base) return local;
  const remap = id => mapped.get(key(id)) || id;
  for (const p of local.problems) p.drills = (p.drills || []).map(remap);
  for (const p of local.prepared) p.blockIds = (p.blockIds || []).map(remap);
  for (const t of local.trainings) {
    for (const item of t.played || []) if (item?.id) item.id = remap(item.id);
    for (const count of t.counts || []) if (Array.isArray(count)) count[0] = remap(count[0]);
  }
  for (const p of local.customPlans) {
    const changed = (p.list || []).some(x => remap(x.id) !== x.id);
    for (const x of p.list || []) x.id = remap(x.id);
    const other = remote.customPlans.find(x => x.id === p.id);
    if (other && (changed || (!base && !recordsEqual(p,other)))) {
      const oldId = p.id;
      let i = 1;
      while ([...local.customPlans, ...remote.customPlans].some(x => x.id === 'm' + i)) i++;
      p.id = 'm' + i;
      if (local.currentPlan === oldId) local.currentPlan = p.id;
      if (local.active?.planId === oldId) local.active.planId = p.id;
    }
  }
  local.marks = (local.marks || []).map(remap);
  for (const x of local.active?.list || []) x.id = remap(x.id);
  return local;
}

export function mergeStatesThreeWay(localState, remoteState, {
  baseSnapshot = null,
  lastWrittenHashes = null,
  currentHashes = null,
  unionOnly = false,
  sameSheetRestore = false,
} = {}) {
  const independentBlocks = unionOnly || (!sameSheetRestore && Array.isArray(baseSnapshot?.blocks));
  if (independentBlocks) localState = distinguishExercises(localState, remoteState, unionOnly ? null : baseSnapshot);
  const merged = structuredClone(remoteState);
  if (independentBlocks) {
    merged.marks = localState.marks;
    merged.active = localState.active;
    merged.currentPlan = localState.currentPlan;
  }
  const fieldConflicts = [];
  let needsPush = false;

  const localHashes = computePayloadHashes(stateToSheetPayload(localState));
  const remoteHashes = currentHashes || computePayloadHashes(stateToSheetPayload(remoteState));

  const remaps = {
    prepared: new Map(),
    trainings: new Map(),
    ratings: new Map(),
    problems: new Map(),
  };
  const addedLocalOriginals = {
    prepared: [],
    trainings: [],
    ratings: [],
    problems: [],
  };

  for (const col of COLLECTIONS) {
    const { stateKey, sheetKey, idKey, prefix, ignore } = col;
    const localList = Array.isArray(localState[stateKey]) ? localState[stateKey] : [];
    const remoteList = Array.isArray(remoteState[stateKey]) ? remoteState[stateKey] : [];
    const baseList = baseSnapshot && Array.isArray(baseSnapshot[stateKey]) ? baseSnapshot[stateKey] : null;

    const localMap = new Map(localList.map(x => [x[idKey], x]));
    const remoteMap = new Map(remoteList.map(x => [x[idKey], x]));
    const baseMap = baseList ? new Map(baseList.map(x => [x[idKey], x])) : null;

    const resultList = [];
    const allIds = new Set([...remoteMap.keys(), ...localMap.keys()]);
    const usedIds = new Set([...remoteMap.keys(), ...localMap.keys()]);

    for (const id of allIds) {
      const lRec = localMap.get(id);
      const rRec = remoteMap.get(id);
      const bRec = baseMap ? baseMap.get(id) : null;
      const hashKey = sheetKey ? `${sheetKey}:${id}` : null;
      const writtenHash = hashKey && lastWrittenHashes ? lastWrittenHashes[hashKey] : null;
      const lHash = hashKey ? localHashes[hashKey] : null;
      const rHash = hashKey ? remoteHashes[hashKey] : null;

      // Local server-pending draft ID -> ALWAYS brand new create for the server to mint!
      if (lRec && !rRec && isLocalDraftId(id)) {
        resultList.push(structuredClone(lRec));
        needsPush = true;
        continue;
      }

      // Record exists only on remote
      if (!lRec && rRec) {
        if (unionOnly || sameSheetRestore || !bRec) {
          resultList.push(structuredClone(rRec));
          continue;
        }
        // Explicitly deleted locally since baseSnapshot
        if (recordsEqual(bRec, rRec, ignore)) {
          needsPush = true;
        } else {
          resultList.push(structuredClone(rRec));
          fieldConflicts.push({ collection: stateKey, id, field: '_deleted', local: '(smazáno)', remote: '(upraveno v Tabulce)' });
        }
        continue;
      }

      // Record exists only on local
      if (lRec && !rRec) {
        if (unionOnly || sameSheetRestore) {
          const copy = structuredClone(lRec);
          resultList.push(copy);
          if (addedLocalOriginals[stateKey]) addedLocalOriginals[stateKey].push(copy);
          needsPush = true;
          continue;
        }
        if (bRec) {
          if (recordsEqual(bRec, lRec, ignore)) {
            // Honor remote deletion
          } else {
            resultList.push(structuredClone(lRec));
            fieldConflicts.push({ collection: stateKey, id, field: '_deleted', local: '(upraveno v mobilu)', remote: '(smazáno v Tabulce)' });
          }
        } else if (writtenHash) {
          if (lHash === writtenHash) {
            // Honor remote deletion
          } else {
            resultList.push(structuredClone(lRec));
            fieldConflicts.push({ collection: stateKey, id, field: '_deleted', local: '(upraveno v mobilu)', remote: '(smazáno v Tabulce)' });
          }
        } else {
          resultList.push(structuredClone(lRec));
          needsPush = true;
        }
        continue;
      }

      // Record exists on BOTH sides
      if (recordsEqual(lRec, rRec, ignore)) {
        resultList.push(structuredClone(rRec));
        continue;
      }

      // Restoring an older snapshot or undoing sync on the SAME sheet:
      // NEVER duplicate matching canonical IDs — preserve newer canonical remote version!
      if (sameSheetRestore) {
        resultList.push(structuredClone(rRec));
        continue;
      }

      // First-ever connection union of independent offline records with colliding IDs: keep both with fresh ID
      if (unionOnly && prefix) {
        resultList.push(structuredClone(rRec));
        const newId = nextPrefixedId(prefix, [...usedIds]);
        usedIds.add(newId);
        const copy = structuredClone(lRec);
        if (remaps[stateKey]) remaps[stateKey].set(id, newId);
        copy[idKey] = newId;
        resultList.push(copy);
        if (addedLocalOriginals[stateKey]) addedLocalOriginals[stateKey].push(copy);
        needsPush = true;
        continue;
      }

      // Exact baseSnapshot -> field-level 3-way merge
      if (bRec) {
        const res = mergeTwoObjectsThreeWay(bRec, lRec, rRec, ignore, { stateKey, id });
        resultList.push(res.merged);
        if (res.tookLocal) needsPush = true;
        fieldConflicts.push(...res.conflicts);
        continue;
      }

      // Fallback using server's lastWrittenHashes
      if (writtenHash) {
        const localChanged = lHash !== writtenHash;
        const remoteChanged = rHash !== writtenHash;
        if (localChanged && !remoteChanged) {
          resultList.push(structuredClone(lRec));
          needsPush = true;
        } else if (!localChanged && remoteChanged) {
          resultList.push(structuredClone(rRec));
        } else {
          resultList.push(structuredClone(rRec));
          const res = mergeTwoObjectsThreeWay(null, lRec, rRec, ignore, { stateKey, id });
          fieldConflicts.push(...res.conflicts);
        }
        continue;
      }

      if (unionOnly) {
        resultList.push(structuredClone(rRec));
      } else {
        resultList.push(structuredClone(rRec));
        const res = mergeTwoObjectsThreeWay(null, lRec, rRec, ignore, { stateKey, id });
        fieldConflicts.push(...res.conflicts);
      }
    }

    merged[stateKey] = resultList;
  }

  // Pass 2: Remap ALL cross-references on newly added/reallocated local records
  for (const p of addedLocalOriginals.prepared) {
    if (p.trainingId && remaps.trainings.has(p.trainingId)) p.trainingId = remaps.trainings.get(p.trainingId);
    if (p.problemId && remaps.problems.has(p.problemId)) p.problemId = remaps.problems.get(p.problemId);
  }
  for (const t of addedLocalOriginals.trainings) {
    if (t.prepId && remaps.prepared.has(t.prepId)) t.prepId = remaps.prepared.get(t.prepId);
  }
  for (const h of addedLocalOriginals.ratings) {
    if (h.trainingId && remaps.trainings.has(h.trainingId)) h.trainingId = remaps.trainings.get(h.trainingId);
  }
  for (const pr of addedLocalOriginals.problems) {
    if (pr.firstTrainingId && remaps.trainings.has(pr.firstTrainingId)) {
      pr.firstTrainingId = remaps.trainings.get(pr.firstTrainingId);
    }
  }

  sortStateCollections(merged);
  if (
    merged.currentPlan &&
    !Object.hasOwn(BASE_PLANS, merged.currentPlan) &&
    !(merged.customPlans || []).some(p => p.id === merged.currentPlan)
  ) {
    merged.currentPlan = 'T1';
  }
  return { mergedState: merged, fieldConflicts, needsPush };
}

function hasAnyUserRecords(s) {
  return (
    (s.trainings && s.trainings.length > 0) ||
    (s.ratings && s.ratings.length > 0) ||
    (s.problems && s.problems.length > 0) ||
    (s.prepared && s.prepared.length > 0) ||
    (s.customPlans && s.customPlans.length > 0) ||
    (s.blocks && s.blocks.some(b => b.custom))
  );
}

function makeInvalidKeySet(issues) {
  const mapSheet = {
    Profil: 'profil', Cíle: 'cile', Katalog: 'katalog', Plány: 'plany',
    Příprava: 'priprava', Tréninky: 'treninky', Hodnocení: 'hodnoceni', Problémy: 'problemy',
  };
  const set = new Set();
  for (const iss of issues || []) {
    const tk = mapSheet[iss.sheet];
    if (tk && iss.id) set.add(`${tk}:${iss.id}`);
  }
  return set;
}

function makeDeterministicBatchOpId(baseRevision, ops) {
  const sig = ops.map(o => [o.table, o.op, o.id, o.row || null]);
  return `b_${baseRevision}_${fnvHash(JSON.stringify(sig))}`;
}

function replaceFingerprintLink(fp, fromId, toId) {
  if (!fp || !fromId || !toId) return '';
  const cols = String(fp).split('\u001f');
  if (cols.length < 4 || cols[3] !== fromId) return '';
  cols[3] = toId;
  return cols.join('\u001f');
}

/**
 * Full safe bidirectional sync cycle (Row-Level Delta Ops + Server-Authoritative IDs):
 * 1. Guards local-only pilot sandbox & sheet identity swaps.
 * 2. Pulls authoritative remote state, hashes, and inbox.
 * 3. Validates remote canonical rows (flags invalid cells & dangling refs WITHOUT ever overwriting them!).
 * 4. Merges safely (clean read-only pull, same-sheet restore/undo, first-connect union, or 3-way merge).
 * 5. Pushes ONLY minimal row-level delta ops (`create` / `update` / `delete`) with deterministic `batchOpId`
 *    idempotency & per-row `expectedRowHash` checks; server mints canonical IDs for any `L-...` drafts!
 * 6. Reconciles `Nové_záznamy` and commits ONLY the delta ops produced by auto-accepted rows!
 */
export async function syncWithSheet(state, { forcePush = false, allowRevisionMerge = false } = {}) {
  if (!isSyncConfigured(state)) {
    throw new Error('Nejdřív nastav URL a tajný klíč v Nastavení.');
  }
  if (!forcePush && state.sync.pilotLocalOnly) {
    return {
      conflict: true,
      pilotIsolated: true,
      message: 'V aplikaci jsou načtená ukázková pilotní data jen lokálně. Do připojené tabulky se neodesílají — vyčisti lokální kopii nebo přepni na pilotní tabulku.',
      autoAccepted: [],
      pendingReviews: [],
      state,
    };
  }

  const { url, token } = state.sync;

  // Step 1: Always pull authoritative server state first
  const pullRes = await postApi(url, { token, action: 'pull' });

  // Step 1b: Protocol capability check — NEVER write ops to an older Apps Script that doesn't support rowOps!
  const supportsRowOps = Boolean(pullRes.capabilities?.rowOps || Number(pullRes.version) >= 3);
  if (!supportsRowOps) {
    return {
      conflict: true,
      upgradeRequired: true,
      currentRevision: pullRes.revision,
      message: 'Apps Script v Google Tabulce má starší verzi (API v2 bez řádkových zápisů). Zkopíruj aktuální apps-script/Code.gs a nasaď Novou verzi, tvoje místní data zůstala v bezpečí.',
      autoAccepted: [],
      pendingReviews: [],
      state,
    };
  }

  // Step 2: Sheet identity guard
  if (!forcePush && state.sync.sheetId && pullRes.sheetId && pullRes.sheetId !== state.sync.sheetId) {
    return {
      conflict: true,
      sheetChanged: true,
      currentRevision: pullRes.revision,
      message: `Připojená tabulka změnila identitu („${pullRes.sheetId}“ místo „${state.sync.sheetId}“). Přenos byl zastaven, aby se nesmíchala ani nesmazala tvoje data.`,
      autoAccepted: [],
      pendingReviews: [],
      state,
    };
  }

  // Step 3: Multi-device non-zero revision check when local has unsynced edits
  const isFirstConnect = !state.sync.revision || state.sync.revision === 0;
  const isSameSheetRestore = state.sync.restoreMode === 'same-sheet';
  const isExternalUnion = !isSameSheetRestore && (isFirstConnect || Boolean(state.sync.localCleared));

  const sharedBase = state.sync.sheetId && state.sync.sheetId === pullRes.sheetId &&
    COLLECTIONS.every(c => Array.isArray(state.sync.baseSnapshot?.[c.stateKey]));
  if (!forcePush && !allowRevisionMerge && !sharedBase && state.sync.dirty && !isExternalUnion && !isSameSheetRestore && pullRes.revision !== state.sync.revision) {
    return {
      conflict: true,
      currentRevision: pullRes.revision,
      message: `Tabulka byla mezitím změněna z jiného zařízení (revize ${pullRes.revision} oproti ${state.sync.revision}).`,
      autoAccepted: [],
      pendingReviews: [],
      state,
    };
  }

  // Step 4: Validate canonical Sheet rows pulled from Google Sheets
  const validation = validateCanonicalPayload(pullRes.data);
  const invalidRowKeys = makeInvalidKeySet(validation.issues);
  const remoteState = sheetPayloadToState(validation.sanitizedPayload, state);
  const validationReviews = validation.issues.map((iss, idx) => ({
    reviewId: `canonical:${iss.sheet}:${iss.id}:${iss.field}:${idx}`,
    rowNumber: 0,
    fingerprint: '',
    fromCanonical: true,
    akce: 'Kontrola',
    typ: iss.sheet,
    id: iss.id,
    kind: 'error',
    title: `Neplatný údaj v listu ${iss.sheet} (${iss.id})`,
    reasons: [iss.message],
    diffs: [{ label: iss.field, before: '(chyba v Tabulce)', after: '', afterDisplay: iss.rawValue }],
  }));

  // Step 5: Merge local and remote safely
  const undoSnapshot = extractCanonicalSnapshot(state);
  let working;
  let needsPush = false;
  const isCleanInitialPull = isFirstConnect && !state.sync.dirty && !hasAnyUserRecords(state);

  if (forcePush) {
    working = structuredClone(state);
    needsPush = true;
  } else if (isCleanInitialPull) {
    working = remoteState;
    needsPush = false;
  } else if (state.sync.dirty || isExternalUnion || isSameSheetRestore) {
    const merge = mergeStatesThreeWay(state, remoteState, {
      baseSnapshot: (isExternalUnion || isSameSheetRestore) ? null : state.sync.baseSnapshot,
      lastWrittenHashes: pullRes.lastWrittenHashes || null,
      currentHashes: pullRes.currentHashes || null,
      unionOnly: isExternalUnion,
      sameSheetRestore: isSameSheetRestore,
    });

    if (merge.fieldConflicts.length) {
      return {
        conflict: true,
        currentRevision: pullRes.revision,
        fieldConflicts: merge.fieldConflicts,
        remoteState,
        sheetHash: pullRes.sheetHash,
        message: 'Stejný údaj se změnil v telefonu i v Tabulce. Vyber, kterou hodnotu zachovat.',
        autoAccepted: [],
        pendingReviews: [],
        state,
      };
    }

    working = merge.mergedState;
    needsPush = merge.needsPush;
  } else {
    working = remoteState;
  }

  let currentSheetHash = pullRes.sheetHash || '';
  let currentHashes = pullRes.currentHashes || computePayloadHashes(pullRes.data);
  working.sync = {
    ...state.sync,
    revision: pullRes.revision,
    sheetName: pullRes.sheetName || state.sync.sheetName,
    sheetId: pullRes.sheetId || state.sync.sheetId || '',
    sheetHash: currentSheetHash,
    serverCapabilities: pullRes.capabilities || { rowOps: true },
    currentHashes,
    volnaId: pullRes.volnaId || state.sync.volnaId,
    dirty: false,
    localCleared: false,
    restoreMode: '',
    pilotLocalOnly: false,
    pendingBatchOpId: '',
  };

  let mergedIdMap = {};

  // Step 6: Push ONLY targeted row-level delta ops (NEVER rewrites untouched rows or invalid cells!)
  if (needsPush) {
    const rawOps = forcePush ? null : buildRowDeltaOps(remoteState, working, currentHashes);
    const blockedOps = rawOps ? rawOps.filter(o => invalidRowKeys.has(`${o.table}:${o.id}`)) : [];
    const safeOps = rawOps ? rawOps.filter(o => !invalidRowKeys.has(`${o.table}:${o.id}`)) : null;

    // If a row that the user explicitly modified locally currently has an invalid cell in Google Sheets,
    // STOP and keep local edits dirty until the invalid cell is fixed in Sheets (NEVER silently drop local edits!)
    if (!forcePush && blockedOps.length > 0) {
      return {
        conflict: true,
        currentRevision: pullRes.revision,
        message: 'Upravený záznam má v Google Tabulce neplatnou buňku — nejprve ji oprav v Tabulce. Tvoje místní úprava zůstala uložená.',
        autoAccepted: [],
        pendingReviews: validationReviews,
        validationIssues: validation.issues,
        state,
      };
    }

    if (forcePush || (safeOps && safeOps.length > 0)) {
      const pushPayload = forcePush
        ? {
            token,
            action: 'push',
            baseRevision: pullRes.revision,
            force: true,
            data: stateToSheetPayload(working),
          }
        : {
            token,
            action: pullRes.capabilities?.atomicRows && safeOps.length > 1 &&
              safeOps.every(o => o.op === 'create' || (o.op === 'update' && o.expectedRowHash)) ? 'pushAtomic' : 'push',
            baseRevision: pullRes.revision,
            expectedSheetHash: currentSheetHash,
            batchOpId: makeDeterministicBatchOpId(pullRes.revision, safeOps),
            force: false,
            ops: safeOps,
          };

      const pushRes = await postApi(url, pushPayload);
      if (pushRes.conflict) {
        return {
          conflict: true,
          currentRevision: pushRes.currentRevision,
          message: pushRes.error,
          autoAccepted: [],
          pendingReviews: [],
          state,
        };
      }

      if (pushRes.idMap && Object.keys(pushRes.idMap).length) {
        mergedIdMap = { ...mergedIdMap, ...pushRes.idMap };
        applyIdMapToState(working, pushRes.idMap);
      }
      if (pushRes.freshData) {
        const freshVal = validateCanonicalPayload(pushRes.freshData);
        working = sheetPayloadToState(freshVal.sanitizedPayload, working);
      }
      working.sync.revision = pushRes.revision;
      working.sync.volnaId = pushRes.volnaId || working.sync.volnaId;
      if (pushRes.currentHashes) {
        currentHashes = pushRes.currentHashes;
        working.sync.currentHashes = currentHashes;
      }
      if (pushRes.sheetHash) {
        currentSheetHash = pushRes.sheetHash;
        working.sync.sheetHash = currentSheetHash;
      }
      working.sync.dirty = false;
    }
  }

  // Step 7: Reconcile `Nové_záznamy` and commit ONLY row-level delta ops for auto-accepted entries
  const inbox = Array.isArray(pullRes.inbox) ? pullRes.inbox : [];
  let autoAccepted = [];
  let pendingReviews = [...validationReviews];

  if (inbox.length) {
    const rec = reconcileInbox(working, inbox, { invalidRowKeys });

    if (rec.archiveRows.length || rec.holdRows.length) {
      const inboxOps = rec.archiveRows.length
        ? buildRowDeltaOps(working, rec.nextState, currentHashes).filter(o => !invalidRowKeys.has(`${o.table}:${o.id}`))
        : [];

      const commitRes = await postApi(url, {
        token,
        action: 'commit_inbox',
        baseRevision: working.sync.revision,
        ops: inboxOps,
        archiveRows: rec.archiveRows,
        holdRows: rec.holdRows,
      });

      if (commitRes.conflict || !commitRes.ok) {
        return {
          conflict: true,
          currentRevision: commitRes.currentRevision || working.sync.revision,
          message: commitRes.error || 'Konflikt při potvrzování fronty Nové_záznamy.',
          autoAccepted: [],
          pendingReviews: [],
          state,
        };
      }

      working = rec.nextState;
      if (commitRes.idMap && Object.keys(commitRes.idMap).length) {
        mergedIdMap = { ...mergedIdMap, ...commitRes.idMap };
        applyIdMapToState(working, commitRes.idMap);
      }
      working.sync.revision = commitRes.revision;
      working.sync.volnaId = commitRes.volnaId || working.sync.volnaId;
      if (commitRes.currentHashes) {
        currentHashes = commitRes.currentHashes;
        working.sync.currentHashes = currentHashes;
      }
      if (commitRes.sheetHash) {
        currentSheetHash = commitRes.sheetHash;
        working.sync.sheetHash = currentSheetHash;
      }
      autoAccepted = rec.autoAccepted;

      const freshInbox = Array.isArray(commitRes.inbox) ? commitRes.inbox : [];
      const refreshedReviews = rec.needsReview.map(rev => {
        const match = freshInbox.find(r => r.fingerprint === rev.fingerprint);
        return match ? { ...rev, rowNumber: match.rowNumber } : rev;
      });
      pendingReviews = [...validationReviews, ...refreshedReviews];
    } else {
      pendingReviews = [...validationReviews, ...rec.needsReview];
    }
  }

  // Preserve any undecided local reviews (from in-app coach or manual TSV paste) across remote syncs,
  // re-evaluating their diffs & expectedRowHash against freshly pulled canonical state so stale previews
  // (e.g. 3 -> 2 after remote manual edit to 5) immediately update to 5 -> 2!
  const localPendingReviews = (state.sync.pendingReviews || [])
    .filter(r => r.fromTsv || r.fromCoach)
    .map(rev => {
      if (!rev.row) return rev;
      const syntheticRaw = {
        ...rev.row,
        rowNumber: rev.rowNumber || 0,
        fingerprint: rev.fingerprint || '',
        fromTsv: !!rev.fromTsv,
        fromCoach: !!rev.fromCoach,
      };
      const re = reconcileInbox(working, [syntheticRaw], { invalidRowKeys });
      if (re.needsReview.length === 1) {
        return {
          ...re.needsReview[0],
          reviewId: rev.reviewId,
          rowNumber: rev.rowNumber,
          fingerprint: rev.fingerprint,
          fromTsv: !!rev.fromTsv,
          fromCoach: !!rev.fromCoach,
        };
      }
      if (re.needsReview.length === 0 && rev.akce === 'Oprava') {
        const forced = reconcileInbox(working, [syntheticRaw], {
          invalidRowKeys,
          forceReviewReason: 'Návrh čeká na tvé potvrzení.',
        });
        if (forced.needsReview.length === 1) {
          return {
            ...forced.needsReview[0],
            reviewId: rev.reviewId,
            rowNumber: rev.rowNumber,
            fingerprint: rev.fingerprint,
            fromTsv: !!rev.fromTsv,
            fromCoach: !!rev.fromCoach,
          };
        }
      }
      return rev;
    });
  const allPendingReviews = [...localPendingReviews, ...pendingReviews];

  working.sync.pendingReviews = allPendingReviews;
  working.sync.lastAutoSummary = autoAccepted;
  working.sync.baseSnapshot = extractCanonicalSnapshot(working);
  working.sync.lastUndoSnapshot = isCleanInitialPull ? null : undoSnapshot;
  working.sync.lastSyncAt = nowStamp();

  return {
    conflict: false,
    state: working,
    idMap: mergedIdMap,
    autoAccepted,
    pendingReviews: allPendingReviews,
    validationIssues: validation.issues,
  };
}

/**
 * Updates ONLY the specific records committed by `ops` inside `baseSnapshot` so any
 * OTHER unsynced local trainings/edits remain dirty and survive review approval/rejection!
 */
function patchBaseSnapshotForOps(baseSnapshot, stateAfter, ops, idMap = {}) {
  if (!baseSnapshot) return null;
  const nextBase = structuredClone(baseSnapshot);
  for (const op of ops || []) {
    const map = TABLE_TO_COLLECTION[op.table];
    if (!map) continue;
    const { stateKey, idKey } = map;
    if (!Array.isArray(nextBase[stateKey])) nextBase[stateKey] = [];
    const finalId = (op.id && idMap[op.id]) ? idMap[op.id] : op.id;
    nextBase[stateKey] = nextBase[stateKey].filter(x => x[idKey] !== op.id && x[idKey] !== finalId);
    if (op.op !== 'delete') {
      const liveRec = (stateAfter[stateKey] || []).find(x => x[idKey] === finalId);
      if (liveRec) nextBase[stateKey].push(structuredClone(liveRec));
    }
  }
  return nextBase;
}

export async function commitReviewToSheet(state, archiveEntry) {
  if (!isSyncConfigured(state) || !archiveEntry || (!archiveEntry.rowNumber && !archiveEntry.fingerprint)) {
    return { state, synced: false };
  }
  const { url, token } = state.sync;
  const isRejection = archiveEntry.result === 'Zamítnuto';
  const hasRowOps = Array.isArray(archiveEntry.ops);
  const ops = isRejection ? [] : (hasRowOps ? archiveEntry.ops : null);

  // Verify server supports row-level ops BEFORE committing any pre-upgrade saved review card!
  // Prevents an older Apps Script (v2, e.g. 386d3b5) from archiving a Nové_záznamy row without writing `ops`.
  let verifiedCaps = state.sync.serverCapabilities;
  if ((isRejection || hasRowOps) && !verifiedCaps?.rowOps) {
    const ping = await pingSync(url, token);
    if (!(ping.capabilities?.rowOps || Number(ping.version) >= 3)) {
      return {
        conflict: true,
        upgradeRequired: true,
        synced: false,
        state,
        message: 'Apps Script v Google Tabulce má starší verzi (bez podpory řádkových zápisů). Nejprve aktualizuj apps-script/Code.gs a nasaď Novou verzi, poté návrh znovu schval.',
      };
    }
    verifiedCaps = ping.capabilities || { rowOps: true };
  }

  const reqPayload = {
    token,
    action: 'commit_inbox',
    baseRevision: state.sync.revision || 0,
    force: false,
    archiveRows: [archiveEntry],
    holdRows: [],
    relinkInbox: archiveEntry.relinkInbox || null,
    rejectParentId: archiveEntry.rejectParentId || null,
  };
  if (isRejection || hasRowOps) {
    reqPayload.ops = ops;
  } else {
    reqPayload.expectedSheetHash = state.sync.sheetHash || undefined;
    reqPayload.data = stateToSheetPayload(state);
  }

  const res = await postApi(url, reqPayload);
  if (res.conflict || !res.ok || (Array.isArray(res.skippedRows) && res.skippedRows.length > 0)) {
    return {
      conflict: true,
      synced: false,
      state,
      message: res.error || 'Tabulka nebo vstupní řádek se mezitím změnily. Synchronizuj znovu.',
    };
  }

  const next = structuredClone(state);
  if (verifiedCaps) next.sync.serverCapabilities = verifiedCaps;
  const idMap = res.idMap || {};
  if (Object.keys(idMap).length) {
    applyIdMapToState(next, idMap);
    // Also remap any pending sibling reviews referencing a newly minted parent ID!
    for (const rev of next.sync.pendingReviews || []) {
      if (rev.row?.ID_vazby && idMap[rev.row.ID_vazby]) rev.row.ID_vazby = idMap[rev.row.ID_vazby];
      if (rev.proposed?.trainingId && idMap[rev.proposed.trainingId]) rev.proposed.trainingId = idMap[rev.proposed.trainingId];
      if (rev.proposed?.firstTrainingId && idMap[rev.proposed.firstTrainingId]) rev.proposed.firstTrainingId = idMap[rev.proposed.firstTrainingId];
      if (rev.proposed?.problemId && idMap[rev.proposed.problemId]) rev.proposed.problemId = idMap[rev.proposed.problemId];
    }
  }

  next.sync.revision = res.revision;
  next.sync.volnaId = res.volnaId || next.sync.volnaId;
  // Update currentHashes ONLY for rows committed by THIS review so stale preview cards for OTHER
  // pending reviews can NEVER inherit a newer remote hash without showing the updated value to the player!
  if (res.currentHashes) {
    const keptHashes = { ...(next.sync.currentHashes || {}) };
    if (hasRowOps) {
      for (const op of ops || []) {
        const finalId = (op.id && idMap[op.id]) ? idMap[op.id] : op.id;
        const key = `${op.table}:${finalId}`;
        if (op.op === 'delete') delete keptHashes[key];
        else if (res.currentHashes[key]) keptHashes[key] = res.currentHashes[key];
      }
      next.sync.currentHashes = keptHashes;
    } else {
      next.sync.currentHashes = res.currentHashes;
    }
  }
  if (res.sheetHash) next.sync.sheetHash = res.sheetHash;
  next.sync.lastSyncAt = nowStamp();

  // Preserve unsynced local trainings/edits!
  // On rejection: neither dirty nor baseSnapshot changes.
  // On approval: patch ONLY the approved record(s) in baseSnapshot and keep dirty=true if other local changes remain!
  if (!isRejection) {
    if (hasRowOps && next.sync.baseSnapshot) {
      next.sync.baseSnapshot = patchBaseSnapshotForOps(next.sync.baseSnapshot, next, ops, idMap);
      const remainingOps = buildRowDeltaOps(next.sync.baseSnapshot, next);
      next.sync.dirty = remainingOps.length > 0;
    } else if (!hasRowOps) {
      next.sync.dirty = false;
      next.sync.baseSnapshot = extractCanonicalSnapshot(next);
    }
  }

  if (Array.isArray(res.inbox) && Array.isArray(next.sync.pendingReviews)) {
    const relinkFrom = archiveEntry.relinkInbox?.from;
    const relinkTo = archiveEntry.relinkInbox?.to ? (idMap[archiveEntry.relinkInbox.to] || archiveEntry.relinkInbox.to) : null;
    next.sync.pendingReviews = next.sync.pendingReviews.map(rev => {
      if (rev.fromTsv || rev.fromCoach || rev.fromCanonical) return rev;
      const exactMatch = res.inbox.find(r => r.fingerprint === rev.fingerprint);
      if (exactMatch) {
        return { ...rev, rowNumber: exactMatch.rowNumber, fingerprint: exactMatch.fingerprint };
      }
      if (relinkFrom && relinkTo && rev.fingerprint) {
        // 1. Exact 18-column fingerprint match where ONLY column 4 (ID_vazby) changed relinkFrom -> relinkTo
        const expectedFp = replaceFingerprintLink(rev.fingerprint, relinkFrom, relinkTo);
        if (expectedFp) {
          const exactRelinked = res.inbox.find(r => r.fingerprint === expectedFp);
          if (exactRelinked) {
            const updated = {
              ...rev,
              rowNumber: exactRelinked.rowNumber,
              fingerprint: exactRelinked.fingerprint,
              blockedByParent: null,
            };
            if (updated.row) updated.row = { ...updated.row, ID_vazby: relinkTo };
            if (updated.proposed?.trainingId === relinkFrom) updated.proposed = { ...updated.proposed, trainingId: relinkTo };
            if (updated.proposed?.firstTrainingId === relinkFrom) updated.proposed = { ...updated.proposed, firstTrainingId: relinkTo };
            if (updated.proposed?.problemId === relinkFrom) updated.proposed = { ...updated.proposed, problemId: relinkTo };
            return updated;
          }
        }
        // 2. Another cell (e.g. Známka 4 -> 1) ALSO changed in Nové_záznamy before relink:
        // NEVER copy the new fingerprint onto the stale preview — rebuild the review preview from the live row!
        const editedRow = res.inbox.find(r => r.ID === rev.id && r.Typ === rev.typ && r.ID_vazby === relinkTo);
        if (editedRow) {
          const rebuilt = reconcileInbox(next, [editedRow], {
            forceReviewReason: 'Řádek v Nové_záznamy se mezitím změnil — zkontroluj aktualizovaný náhled před potvrzením.',
          });
          if (rebuilt.needsReview.length === 1) {
            return { ...rebuilt.needsReview[0], reviewId: rev.reviewId };
          }
        }
      }
      return rev;
    });
  }
  return { state: next, synced: true, idMap };
}

/**
 * Reverts only collections untouched since the last sync.
 * Uses `restoreMode: 'same-sheet'` so reverting local view NEVER deletes records from Google Sheets
 * AND NEVER creates duplicate IDs on the next sync!
 */
export function undoLastSync(state) {
  const prev = state.sync?.lastUndoSnapshot;
  const base = state.sync?.baseSnapshot;
  if (!prev || !base) return null;
  const restored = structuredClone(state);
  for (const col of COLLECTIONS) {
    const k = col.stateKey;
    if (JSON.stringify(state[k]) === JSON.stringify(base[k])) {
      restored[k] = structuredClone(prev[k]);
    }
  }
  restored.sync.lastUndoSnapshot = null;
  restored.sync.baseSnapshot = null;
  restored.sync.localCleared = false;
  restored.sync.restoreMode = 'same-sheet';
  restored.sync.dirty = false;
  sortStateCollections(restored);
  return restored;
}

export function buildPairingUrl(baseUrl, apiUrl, token) {
  const payload = btoa(unescape(encodeURIComponent(JSON.stringify({ u: apiUrl.trim(), t: token.trim() }))));
  const clean = baseUrl.split('#')[0];
  return `${clean}#pair=${encodeURIComponent(payload)}`;
}

export function consumePairingHash() {
  if (typeof window === 'undefined') return null;
  const hash = window.location.hash || '';
  if (!hash.startsWith('#pair=')) return null;
  try {
    const raw = decodeURIComponent(hash.slice(6));
    const parsed = JSON.parse(decodeURIComponent(escape(atob(raw))));
    if (parsed && parsed.u && parsed.t) {
      window.history.replaceState(null, '', window.location.pathname + window.location.search);
      return { url: String(parsed.u).trim(), token: String(parsed.t).trim() };
    }
  } catch {
    return null;
  }
  return null;
}
