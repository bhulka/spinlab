import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { allocateId, createEmptyState, stateToSheetPayload } from '../js/state.js';
import { syncWithSheet, commitReviewToSheet } from '../js/sync.js';
import { applyReviewDecision, parseTsvInbox, reconcileInbox } from '../js/reconcile.js';
import { SAMPLE_DEC20_STEP1_TSV as dec, SAMPLE_DEC20_STEP2_FIX_TSV as fix } from '../js/default-data.js';
import { isLocalDraftId } from '../js/utils.js';

const src = p => readFileSync(new URL(p, import.meta.url), 'utf8');
const ready = () => reconcileInbox(createEmptyState(true), parseTsvInbox(dec)).nextState;
const online = (s, revision = 1) => {
  Object.assign(s.sync, { url: 'https://test.invalid/', token: 'mock', revision });
  return s;
};
const matrix = tsv => parseTsvInbox(tsv).map(x => x.cells.slice(0, 19));
const originalFetch = globalThis.fetch;

function simulate(t, initial = ready(), pending = []) {
  const data = {};
  const props = new Map([['SPINLAB_SECRET_TOKEN', 'mock']]);
  let clearCalls = 0;
  const ss = {
    getSpreadsheetTimeZone: () => 'Europe/Prague',
    getName: () => 'ArchTest',
    getId: () => 'sheet-arch-1',
    getSheetByName: n => (data[n] ? sheet(data[n], n) : null),
    insertSheet(n) { data[n] = []; return sheet(data[n], n); },
  };
  function sheet(a, name) {
    return {
      getLastRow: () => a.length,
      getLastColumn: () => Math.max(0, ...a.map(x => x.length)),
      deleteRow: r => a.splice(r - 1, 1),
      getRange(r, c, h = 1, w = 1) {
        return {
          getValues: () => Array.from({ length: h }, (_, i) => Array.from({ length: w }, (_, j) => a[r - 1 + i]?.[c - 1 + j] ?? '')),
          setValues(values) {
            assert.equal(values.length, h);
            values.forEach((v, i) => {
              assert.equal(v.length, w);
              a[r - 1 + i] ??= [];
              v.forEach((x, j) => { a[r - 1 + i][c - 1 + j] = x; });
            });
            return this;
          },
          setValue(v) { return this.setValues([[v]]); },
          setNumberFormat() { return this; },
          clearContent() {
            if (name === 'Tréninky' || name === 'Hodnocení') clearCalls++;
            return this.setValues(Array.from({ length: h }, () => Array(w).fill('')));
          },
        };
      },
    };
  }
  const ctx = vm.createContext({
    SpreadsheetApp: { getActiveSpreadsheet: () => ss },
    Utilities: { formatDate: () => '2026-12-28 23:55' },
    PropertiesService: { getScriptProperties: () => ({ getProperty: k => props.get(k), setProperty: (k, v) => props.set(k, v) }) },
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock() {} }) },
    ContentService: { MimeType: { JSON: 'json' }, createTextOutput: s => ({ setMimeType: () => s }) },
  });
  vm.runInContext(src('../apps-script/Code.gs'), ctx, { timeout: 3000 });
  const { SHEETS, HEADERS } = vm.runInContext('({SHEETS,HEADERS})', ctx);
  for (const [k, v] of Object.entries(HEADERS)) data[SHEETS[k]] = [Array.from(v)];
  ctx.writeCanonicalData_(ss, stateToSheetPayload(initial));
  clearCalls = 0; // reset after initial seed
  data[SHEETS.nove].push(...pending);

  const api = {
    data, ctx, props, ss, log: [], reqs: [], inbox: data[SHEETS.nove], archive: data[SHEETS.archiv],
    get clearCalls() { return clearCalls; },
  };
  globalThis.fetch = async (url, options) => {
    const req = JSON.parse(options.body);
    api.log.push(req.action);
    api.reqs.push(req);
    const raw = ctx.doPost({ postData: { contents: options.body } });
    return { text: async () => raw };
  };
  t.after(() => { globalThis.fetch = originalFetch; });
  return api;
}

const pair = async () => {
  const r = await syncWithSheet(online(createEmptyState(), 0));
  assert.equal(r.conflict, false);
  return r.state;
};

test('Server-authoritative IDs: offline drafts L-TR/L-H/L-PR/L-P are minted atomically on server with cross-refs intact', async t => {
  const a = simulate(t, createEmptyState(true));
  const s = await pair();

  const pId = allocateId(s, 'P');
  const trId = allocateId(s, 'TR');
  const hId = allocateId(s, 'H');
  const prId = allocateId(s, 'PR');
  assert.ok([pId, trId, hId, prId].every(isLocalDraftId), 'Connected app must allocate local draft IDs');

  s.prepared.push({ id: pId, date: '2026-12-29', partOfDay: 'Odpoledne', status: 'Odehraný', name: 'Draft příprava', blockIds: ['T1-02'], minutes: 60, topicCode: 'BH3', problemId: prId, sparringHint: '', source: 'Aplikace', trainingId: trId, updatedAt: '2026-12-28 23:55' });
  s.trainings.push({ id: trId, date: '2026-12-29', partOfDay: 'Odpoledne', plan: 'T1', prepId: pId, name: 'Draft trénink', minutes: 90, share: 50, matches: 'Ano', partner: '', notes: 'Offline zápis', played: [], counts: [], source: 'Aplikace', updatedAt: '2026-12-28 23:55' });
  s.ratings.push({ id: hId, trainingId: trId, date: '2026-12-29', topicCode: 'BH3', context: 'Zápas', grade: 4, serveLength: '', rubber: '', receiveKind: '', note: 'Jistější 2. BH', source: 'Aplikace', updatedAt: '2026-12-28 23:55' });
  s.problems.push({ id: prId, firstTrainingId: trId, createdDate: '2026-12-29', topicCode: 'BH3', context: 'Zápas', status: 'Otevřený', finding: 'Draft problém', detail: '', cause: 'Zatím neznámá', drills: ['T1-02'], verification: 'Set', history: [`2026-12-29 (${trId}): Zjištění`], updatedAt: '2026-12-28 23:55', source: 'Aplikace' });
  s.sync.dirty = true;

  const r = await syncWithSheet(s);
  assert.equal(r.conflict, false);
  assert.equal(a.clearCalls, 0, 'Row-level push must NEVER call clearContent on canonical sheets');

  const tr = r.state.trainings.find(x => x.name === 'Draft trénink');
  const h = r.state.ratings.find(x => x.note === 'Jistější 2. BH');
  const pr = r.state.problems.find(x => x.finding === 'Draft problém');
  const p = r.state.prepared.find(x => x.name === 'Draft příprava');
  assert.equal(tr.id, 'TR0007');
  assert.equal(h.id, 'H0012');
  assert.equal(pr.id, 'PR0003');
  assert.equal(p.id, 'P0002');
  assert.equal(tr.prepId, 'P0002');
  assert.equal(h.trainingId, 'TR0007');
  assert.equal(pr.firstTrainingId, 'TR0007');
  assert.equal(p.trainingId, 'TR0007');
  assert.equal(p.problemId, 'PR0003');
  assert.ok(pr.history[0].includes('(TR0007)'));
});

test('Row-level writes: push and commit_inbox NEVER clear confirmed rows and never touch unrelated rows', async t => {
  const a = simulate(t);
  const s = await pair();
  a.inbox.push(...matrix(fix));
  const held = await syncWithSheet(s);
  assert.equal(held.pendingReviews.length, 1);

  // Edit unrelated H0012 manually in Sheet AND approve H0015
  a.data['Hodnocení'].find(r => r[0] === 'H0012')[6] = 5;
  const { nextState, archiveEntry } = applyReviewDecision(held.state, held.pendingReviews[0], 'approve');
  assert.equal(archiveEntry.ops.length, 1, 'Review commit should send ONLY the 1 modified row');
  assert.equal(archiveEntry.ops[0].id, 'H0015');

  const res = await commitReviewToSheet(nextState, archiveEntry);
  assert.equal(res.synced, true);
  assert.equal(a.clearCalls, 0);
  assert.equal(+a.data['Hodnocení'].find(r => r[0] === 'H0012')[6], 5);
  assert.equal(+a.data['Hodnocení'].find(r => r[0] === 'H0015')[6], 2);
});

test('Group-hold defense-in-depth: manual Nový TR0007 collision holds dependent ratings and reallocates without overwriting', () => {
  const base = createEmptyState(true);
  // Pre-existing TR0007 afternoon 90 min
  base.trainings.push({
    id: 'TR0007', date: '2026-12-20', partOfDay: 'Odpoledne', plan: '', prepId: '',
    name: 'Odpolední', minutes: 90, share: '', matches: 'Ano', partner: '', notes: '',
    played: [], counts: [], source: 'Aplikace', updatedAt: '2026-12-20 18:00',
  });

  // Manual inbox batch claims TR0007 for morning 120 min + H0012 & H0013 linked to TR0007
  const batch = parseTsvInbox(dec).slice(0, 3);
  const rec = reconcileInbox(base, batch);
  assert.equal(rec.autoAccepted.length, 0, 'Nothing in colliding group should auto-accept onto the wrong training');
  assert.equal(rec.needsReview.length, 3, 'Parent TR0007 + both child ratings H0012, H0013 must be held together');

  // Approving colliding Nový TR0007 must KEEP original TR0007 (90 min) AND add morning under a fresh ID + re-link children!
  const withPending = { ...rec.nextState, sync: { ...rec.nextState.sync, pendingReviews: rec.needsReview } };
  const trRev = withPending.sync.pendingReviews.find(r => r.id === 'TR0007');
  const step1 = applyReviewDecision(withPending, trRev, 'approve');
  assert.ok(step1.reallocatedId, 'Colliding Nový training must receive a fresh non-colliding ID');
  const dec20 = step1.nextState.trainings.filter(x => x.date === '2026-12-20');
  assert.equal(dec20.length, 2);
  assert.ok(dec20.some(x => x.id === 'TR0007' && x.partOfDay === 'Odpoledne' && x.minutes === 90));
  assert.ok(dec20.some(x => x.id === step1.reallocatedId.to && x.partOfDay === 'Dopoledne' && x.minutes === 120));

  // Child rating H0012 in pendingReviews must now point to the newly allocated morning ID!
  const childH12 = step1.nextState.sync.pendingReviews.find(r => r.id === 'H0012');
  assert.equal(childH12.proposed.trainingId, step1.reallocatedId.to);
});

test('Deterministic batchOpId idempotency: retrying identical push never creates duplicate rows on server', async t => {
  const a = simulate(t);
  const s = await pair();
  const trId = allocateId(s, 'TR');
  s.trainings.push({
    id: trId, date: '2026-12-29', partOfDay: 'Večer', plan: '', prepId: '',
    name: 'Idempotence test', minutes: 60, share: '', matches: 'Ne', partner: '', notes: '',
    played: [], counts: [], source: 'Aplikace', updatedAt: '2026-12-28 23:55',
  });
  s.sync.dirty = true;

  // First sync succeeds on server, capture the exact push payload and replay it directly
  const r1 = await syncWithSheet(s);
  assert.equal(r1.conflict, false);
  const pushReq = a.reqs.find(q => q.action === 'push');
  assert.ok(pushReq?.batchOpId);

  const replay = JSON.parse(a.ctx.doPost({ postData: { contents: JSON.stringify(pushReq) } }));
  assert.equal(replay.ok, true);
  assert.equal(replay.idempotent, true);
  assert.equal(replay.idMap[trId], 'TR0009');
  const trRows = a.data['Tréninky'].slice(1).filter(r => r[0]);
  assert.equal(trRows.length, 9, 'Replayed push must not add a 10th row');
});
