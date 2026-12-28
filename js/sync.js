import { reconcileInbox } from './reconcile.js';
import {
  computePayloadHashes,
  extractCanonicalSnapshot,
  sheetPayloadToState,
  sortStateCollections,
  stateToSheetPayload,
  validateCanonicalPayload,
} from './state.js';
import { nextPrefixedId, nowStamp } from './utils.js';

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

// ---------- 3-Way Field-Level Merge & Safe First Connection ----------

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

function stableVal(v) {
  if (v === null || v === undefined) return '';
  if (Array.isArray(v)) return JSON.stringify(v);
  if (typeof v === 'object') return JSON.stringify(v);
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

/**
 * Safely merges `localState` and `remoteState` using:
 * 1) `baseSnapshot` (exact last mutually-confirmed snapshot) when available,
 * 2) server `lastWrittenHashes` vs `currentHashes` vs `localHashes` (detects manual edits in Sheets!),
 * 3) non-destructive union with ID reallocation on first connection (`revision === 0`) or after `localCleared`.
 */
export function mergeStatesThreeWay(localState, remoteState, {
  baseSnapshot = null,
  lastWrittenHashes = null,
  currentHashes = null,
  unionOnly = false,
} = {}) {
  const merged = structuredClone(remoteState);
  const fieldConflicts = [];
  let needsPush = false;

  const localHashes = computePayloadHashes(stateToSheetPayload(localState));
  const remoteHashes = currentHashes || computePayloadHashes(stateToSheetPayload(remoteState));

  // Track ID remappings if unionOnly reallocates colliding local IDs (e.g. local TR0001 -> TR0009)
  const trIdRemap = new Map();
  const prepIdRemap = new Map();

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
    const usedIds = new Set(remoteMap.keys());

    for (const id of allIds) {
      const lRec = localMap.get(id);
      const rRec = remoteMap.get(id);
      const bRec = baseMap ? baseMap.get(id) : null;
      const hashKey = sheetKey ? `${sheetKey}:${id}` : null;
      const writtenHash = hashKey && lastWrittenHashes ? lastWrittenHashes[hashKey] : null;
      const lHash = hashKey ? localHashes[hashKey] : null;
      const rHash = hashKey ? remoteHashes[hashKey] : null;

      // Record exists only on remote
      if (!lRec && rRec) {
        if (unionOnly) {
          resultList.push(structuredClone(rRec));
          continue;
        }
        if (bRec) {
          // Local intentionally deleted it since baseSnapshot
          if (recordsEqual(bRec, rRec, ignore)) {
            needsPush = true; // honor local deletion
          } else {
            // Remote modified while local deleted -> keep remote and report conflict
            resultList.push(structuredClone(rRec));
            fieldConflicts.push({ collection: stateKey, id, field: '_deleted', local: '(smazáno)', remote: '(upraveno v Tabulce)' });
          }
        } else if (writtenHash) {
          // Was previously written on server, not present on local
          if (rHash === writtenHash) {
            // Local deleted it while remote stayed untouched
            needsPush = true;
          } else {
            // Remote was manually modified -> preserve remote & flag conflict
            resultList.push(structuredClone(rRec));
            fieldConflicts.push({ collection: stateKey, id, field: '_deleted', local: '(smazáno)', remote: '(upraveno v Tabulce)' });
          }
        } else {
          // Brand new on remote -> take it
          resultList.push(structuredClone(rRec));
        }
        continue;
      }

      // Record exists only on local
      if (lRec && !rRec) {
        if (unionOnly) {
          const copy = remapChildRefs(stateKey, structuredClone(lRec), trIdRemap, prepIdRemap);
          resultList.push(copy);
          usedIds.add(copy[idKey]);
          needsPush = true;
          continue;
        }
        if (bRec) {
          // Deleted on remote since baseSnapshot
          if (recordsEqual(bRec, lRec, ignore)) {
            // Honor remote deletion
          } else {
            resultList.push(structuredClone(lRec));
            fieldConflicts.push({ collection: stateKey, id, field: '_deleted', local: '(upraveno v mobilu)', remote: '(smazáno v Tabulce)' });
          }
        } else if (writtenHash) {
          // Deleted manually on remote; if local modified it, flag conflict, otherwise honor remote delete
          if (lHash === writtenHash) {
            // Honor remote deletion
          } else {
            resultList.push(structuredClone(lRec));
            fieldConflicts.push({ collection: stateKey, id, field: '_deleted', local: '(upraveno v mobilu)', remote: '(smazáno v Tabulce)' });
          }
        } else {
          // Brand new on local -> include and push!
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

      // On first connection / localCleared union: preserve BOTH if a user record (P/TR/H/PR) collided on ID!
      if (unionOnly && prefix) {
        resultList.push(structuredClone(rRec));
        const newId = nextPrefixedId(prefix, [...usedIds]);
        usedIds.add(newId);
        const copy = remapChildRefs(stateKey, structuredClone(lRec), trIdRemap, prepIdRemap);
        if (stateKey === 'trainings') trIdRemap.set(id, newId);
        if (stateKey === 'prepared') prepIdRemap.set(id, newId);
        copy[idKey] = newId;
        resultList.push(copy);
        needsPush = true;
        continue;
      }

      // If we have exact `baseSnapshot`, do field-level 3-way merge!
      if (bRec) {
        const res = mergeTwoObjectsThreeWay(bRec, lRec, rRec, ignore, { stateKey, id });
        resultList.push(res.merged);
        if (res.tookLocal) needsPush = true;
        fieldConflicts.push(...res.conflicts);
        continue;
      }

      // Otherwise use server's `lastWrittenHashes` to detect whether remote, local, or BOTH changed!
      if (writtenHash) {
        const localChanged = lHash !== writtenHash;
        const remoteChanged = rHash !== writtenHash;
        if (localChanged && !remoteChanged) {
          resultList.push(structuredClone(lRec));
          needsPush = true;
        } else if (!localChanged && remoteChanged) {
          resultList.push(structuredClone(rRec));
        } else {
          // Both sides edited the same record! Keep remote safe and report conflict per differing field
          resultList.push(structuredClone(rRec));
          const res = mergeTwoObjectsThreeWay(null, lRec, rRec, ignore, { stateKey, id });
          fieldConflicts.push(...res.conflicts);
        }
        continue;
      }

      // Neither baseSnapshot nor writtenHash (e.g. unionOnly for profile/goals/blocks):
      if (unionOnly) {
        // Keep remote canonical version on first union for reference tables unless local was customized
        resultList.push(structuredClone(rRec));
      } else {
        resultList.push(structuredClone(rRec));
        const res = mergeTwoObjectsThreeWay(null, lRec, rRec, ignore, { stateKey, id });
        fieldConflicts.push(...res.conflicts);
      }
    }

    merged[stateKey] = resultList;
  }

  sortStateCollections(merged);
  return { mergedState: merged, fieldConflicts, needsPush };
}

function remapChildRefs(stateKey, rec, trIdRemap, prepIdRemap) {
  if (stateKey === 'trainings' && rec.prepId && prepIdRemap.has(rec.prepId)) {
    rec.prepId = prepIdRemap.get(rec.prepId);
  }
  if (stateKey === 'ratings' && rec.trainingId && trIdRemap.has(rec.trainingId)) {
    rec.trainingId = trIdRemap.get(rec.trainingId);
  }
  if (stateKey === 'problems' && rec.firstTrainingId && trIdRemap.has(rec.firstTrainingId)) {
    rec.firstTrainingId = trIdRemap.get(rec.firstTrainingId);
  }
  return rec;
}

/**
 * Full safe bidirectional sync cycle:
 * 1. ALWAYS pulls canonical state, record hashes, and inbox FIRST.
 * 2. Detects revision conflicts (multi-device) and manual Google Sheet edits (via record hashes / baseSnapshot).
 * 3. Validates canonical Sheet rows (blocks invalid manual edits like grade=7 from entering local state).
 * 4. Merges safely (3-way field-level merge, or non-destructive union on first connection / localCleared).
 * 5. Pushes merged changes only when needed and conflict-free (with expectedSheetHash guard).
 * 6. Reconciles `Nové_záznamy` via "Opatrnější poloautomat" and atomically commits & archives.
 */
export async function syncWithSheet(state, { forcePush = false } = {}) {
  if (!isSyncConfigured(state)) {
    throw new Error('Nejdřív nastav URL a tajný klíč v Nastavení.');
  }
  const { url, token } = state.sync;

  // Step 1: ALWAYS pull first so we never blindly wipe remote data!
  const pullRes = await postApi(url, { token, action: 'pull' });

  // Step 2: Multi-device non-zero revision check when local has unsynced edits
  const isFirstConnect = !state.sync.revision || state.sync.revision === 0;
  const isUnionConnect = isFirstConnect || Boolean(state.sync.localCleared);

  if (!forcePush && state.sync.dirty && !isUnionConnect && pullRes.revision !== state.sync.revision) {
    return {
      conflict: true,
      currentRevision: pullRes.revision,
      message: `Tabulka byla mezitím změněna z jiného zařízení (revize ${pullRes.revision} oproti ${state.sync.revision}).`,
      autoAccepted: [],
      pendingReviews: [],
      state,
    };
  }

  // Step 3: Validate canonical Sheet rows pulled from Google Sheets (catches manual invalid cells like grade 7)
  const validation = validateCanonicalPayload(pullRes.data);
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
    title: `Neplatná hodnota v listu ${iss.sheet} (${iss.id})`,
    reasons: [iss.message],
    diffs: [{ label: iss.field, before: '(neplatné v Tabulce)', after: '', afterDisplay: iss.rawValue }],
  }));

  // Step 4: Merge local and remote safely
  const undoSnapshot = extractCanonicalSnapshot(state);
  let working;
  let needsPush = false;

  if (forcePush) {
    working = structuredClone(state);
    needsPush = true;
  } else if (state.sync.dirty || isUnionConnect) {
    const merge = mergeStatesThreeWay(state, remoteState, {
      baseSnapshot: isUnionConnect ? null : state.sync.baseSnapshot,
      lastWrittenHashes: pullRes.lastWrittenHashes || null,
      currentHashes: pullRes.currentHashes || null,
      unionOnly: isUnionConnect,
    });

    if (merge.fieldConflicts.length) {
      return {
        conflict: true,
        currentRevision: pullRes.revision,
        fieldConflicts: merge.fieldConflicts,
        remoteState,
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

  working.sync = {
    ...state.sync,
    revision: pullRes.revision,
    sheetName: pullRes.sheetName || state.sync.sheetName,
    sheetId: pullRes.sheetId || state.sync.sheetId || '',
    volnaId: pullRes.volnaId || state.sync.volnaId,
    dirty: false,
    localCleared: false,
  };

  // Step 5: Push merged changes if needed
  if (needsPush) {
    const pushRes = await postApi(url, {
      token,
      action: 'push',
      baseRevision: pullRes.revision,
      expectedSheetHash: forcePush ? undefined : pullRes.sheetHash,
      force: forcePush,
      data: stateToSheetPayload(working),
    });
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
    working.sync.revision = pushRes.revision;
    working.sync.volnaId = pushRes.volnaId || working.sync.volnaId;
    working.sync.dirty = false;
  }

  // Step 6: Reconcile `Nové_záznamy` via "Opatrnější poloautomat"
  const inbox = Array.isArray(pullRes.inbox) ? pullRes.inbox : [];
  let autoAccepted = [];
  let pendingReviews = [...validationReviews];

  if (inbox.length) {
    const rec = reconcileInbox(working, inbox);

    if (rec.archiveRows.length || rec.holdRows.length) {
      const commitRes = await postApi(url, {
        token,
        action: 'commit_inbox',
        baseRevision: working.sync.revision,
        data: rec.archiveRows.length ? stateToSheetPayload(rec.nextState) : null,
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
      working.sync.revision = commitRes.revision;
      working.sync.volnaId = commitRes.volnaId || working.sync.volnaId;
      autoAccepted = rec.autoAccepted;

      // Refresh rowNumbers for held reviews after auto-archived rows were deleted!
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

  working.sync.pendingReviews = pendingReviews;
  working.sync.lastAutoSummary = autoAccepted;
  working.sync.baseSnapshot = extractCanonicalSnapshot(working);
  working.sync.lastUndoSnapshot = undoSnapshot;
  working.sync.lastSyncAt = nowStamp();

  return {
    conflict: false,
    state: working,
    autoAccepted,
    pendingReviews,
    validationIssues: validation.issues,
  };
}

export async function commitReviewToSheet(state, archiveEntry) {
  if (!isSyncConfigured(state) || !archiveEntry || (!archiveEntry.rowNumber && !archiveEntry.fingerprint)) {
    return { state, synced: false };
  }
  const { url, token } = state.sync;
  const res = await postApi(url, {
    token,
    action: 'commit_inbox',
    baseRevision: state.sync.revision || 0,
    force: false,
    data: stateToSheetPayload(state),
    archiveRows: [archiveEntry],
    holdRows: [],
  });
  if (res.conflict || !res.ok || (Array.isArray(res.skippedRows) && res.skippedRows.length > 0)) {
    return {
      conflict: true,
      synced: false,
      state,
      message: res.error || 'Vstupní řádek se v tabulce mezitím přesunul nebo změnil. Synchronizuj znovu.',
    };
  }
  const next = structuredClone(state);
  next.sync.revision = res.revision;
  next.sync.volnaId = res.volnaId || next.sync.volnaId;
  next.sync.dirty = false;
  next.sync.baseSnapshot = extractCanonicalSnapshot(next);
  next.sync.lastSyncAt = nowStamp();

  // Refresh remaining pendingReviews' rowNumbers from server response
  if (Array.isArray(res.inbox) && Array.isArray(next.sync.pendingReviews)) {
    next.sync.pendingReviews = next.sync.pendingReviews.map(rev => {
      const match = res.inbox.find(r => r.fingerprint === rev.fingerprint);
      return match ? { ...rev, rowNumber: match.rowNumber } : rev;
    });
  }
  return { state: next, synced: true };
}

/**
 * Reverts only fields from `lastUndoSnapshot` that have not been manually changed since last sync.
 */
export function undoLastSync(state) {
  const prev = state.sync?.lastUndoSnapshot;
  const base = state.sync?.baseSnapshot;
  if (!prev || !base) return null;
  const restored = structuredClone(state);
  for (const col of COLLECTIONS) {
    const k = col.stateKey;
    // Revert only collections that weren't modified locally since the sync
    if (JSON.stringify(state[k]) === JSON.stringify(base[k])) {
      restored[k] = structuredClone(prev[k]);
    }
  }
  restored.sync.lastUndoSnapshot = null;
  restored.sync.dirty = true;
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
