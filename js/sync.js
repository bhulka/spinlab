import { reconcileInbox } from './reconcile.js';
import { sheetPayloadToState, stateToSheetPayload } from './state.js';
import { nowStamp } from './utils.js';

async function postApi(url, payload) {
  const res = await fetch(url.trim(), {
    method: 'POST',
    // text/plain avoids CORS preflight on Google Apps Script 302 redirects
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

/**
 * Full bidirectional sync cycle:
 * 1. If local has unsynced edits (`dirty`), pushes them first (with optimistic revision check).
 * 2. Pulls canonical tables + pending `Nové_záznamy` inbox.
 * 3. Runs "Opatrnější poloautomat" reconciliation on inbox rows.
 * 4. If anything was auto-accepted or newly marked `Ke kontrole`, commits it back & archives cleanly.
 */
export async function syncWithSheet(state, { forcePush = false } = {}) {
  if (!isSyncConfigured(state)) {
    throw new Error('Nejdřív nastav URL a tajný klíč v Nastavení.');
  }
  const { url, token } = state.sync;
  let working = structuredClone(state);

  // Step 1: Push local edits if dirty
  if (working.sync.dirty) {
    const pushRes = await postApi(url, {
      token,
      action: 'push',
      baseRevision: working.sync.revision || 0,
      force: forcePush,
      data: stateToSheetPayload(working),
    });
    if (pushRes.conflict) {
      return {
        conflict: true,
        currentRevision: pushRes.currentRevision,
        message: pushRes.error,
        state: working,
      };
    }
    working.sync.revision = pushRes.revision;
    working.sync.dirty = false;
    working.sync.volnaId = pushRes.volnaId || working.sync.volnaId;
  }

  // Step 2: Pull canonical state + inbox
  const pullRes = await postApi(url, { token, action: 'pull' });
  working = sheetPayloadToState(pullRes.data, working);
  working.sync.revision = pullRes.revision;
  working.sync.sheetName = pullRes.sheetName || working.sync.sheetName;
  working.sync.volnaId = pullRes.volnaId || working.sync.volnaId;
  working.sync.dirty = false;

  // Step 3: Reconcile inbox rows with Opatrnější poloautomat
  const inbox = Array.isArray(pullRes.inbox) ? pullRes.inbox : [];
  let autoAccepted = [];
  let pendingReviews = [];

  if (inbox.length) {
    const rec = reconcileInbox(working, inbox);
    working = rec.nextState;
    autoAccepted = rec.autoAccepted;
    pendingReviews = rec.needsReview;

    // Commit auto-accepted changes and hold markers back to Google Sheets
    if (rec.archiveRows.length || rec.holdRows.length) {
      const commitRes = await postApi(url, {
        token,
        action: 'commit_inbox',
        baseRevision: working.sync.revision,
        data: rec.archiveRows.length ? stateToSheetPayload(working) : null,
        archiveRows: rec.archiveRows,
        holdRows: rec.holdRows,
      });
      if (commitRes.ok) {
        working.sync.revision = commitRes.revision;
        working.sync.volnaId = commitRes.volnaId || working.sync.volnaId;
      }
    }
  }

  working.sync.pendingReviews = pendingReviews;
  working.sync.lastAutoSummary = autoAccepted;
  working.sync.lastSyncAt = nowStamp();

  return {
    conflict: false,
    state: working,
    autoAccepted,
    pendingReviews,
  };
}

export async function commitReviewToSheet(state, archiveEntry) {
  if (!isSyncConfigured(state) || !archiveEntry || !archiveEntry.rowNumber) {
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
  if (res.conflict) {
    return { conflict: true, state, message: res.error };
  }
  const next = structuredClone(state);
  next.sync.revision = res.revision;
  next.sync.volnaId = res.volnaId || next.sync.volnaId;
  next.sync.dirty = false;
  next.sync.lastSyncAt = nowStamp();
  return { state: next, synced: true };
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
