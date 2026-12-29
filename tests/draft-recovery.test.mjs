import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { allocateId, createEmptyState, stateToSheetPayload } from '../js/state.js';
import { syncWithSheet } from '../js/sync.js';
import { parseTsvInbox, reconcileInbox } from '../js/reconcile.js';
import { SAMPLE_DEC20_STEP1_TSV as dec } from '../js/default-data.js';

const src = p => readFileSync(new URL(p, import.meta.url), 'utf8');
const ready = () => reconcileInbox(createEmptyState(true), parseTsvInbox(dec)).nextState;
const online = (s, revision = 1) => {
  Object.assign(s.sync, { url: 'https://test.invalid/', token: 'mock', revision });
  return s;
};
const matrix = tsv => parseTsvInbox(tsv).map(x => x.cells.slice(0, 19));
const originalFetch = globalThis.fetch;

function simulate(t, initial = createEmptyState(true), pending = []) {
  const data = {};
  const hiddenCols = {};
  const props = new Map([['SPINLAB_SECRET_TOKEN', 'mock']]);
  const ss = {
    getSpreadsheetTimeZone: () => 'Europe/Prague',
    getName: () => 'DraftRecoveryTest',
    getId: () => 'sheet-recovery-1',
    getSheetByName: n => (data[n] ? sheet(data[n], n) : null),
    insertSheet(n) { data[n] = []; return sheet(data[n], n); },
  };
  function sheet(a, name) {
    return {
      getLastRow: () => a.length,
      getLastColumn: () => Math.max(0, ...a.map(x => x.length)),
      deleteRow: r => a.splice(r - 1, 1),
      hideColumns(col) {
        hiddenCols[name] ??= [];
        hiddenCols[name].push(col);
      },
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
          clearContent() { return this.setValues(Array.from({ length: h }, () => Array(w).fill(''))); },
        };
      },
    };
  }
  const ctx = vm.createContext({
    SpreadsheetApp: { getActiveSpreadsheet: () => ss },
    Utilities: { formatDate: () => '2026-12-29 12:00' },
    PropertiesService: { getScriptProperties: () => ({ getProperty: k => props.get(k), setProperty: (k, v) => props.set(k, v) }) },
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock() {} }) },
    ContentService: { MimeType: { JSON: 'json' }, createTextOutput: s => ({ setMimeType: () => s }) },
  });
  vm.runInContext(src('../apps-script/Code.gs'), ctx, { timeout: 3000 });
  const { SHEETS, HEADERS } = vm.runInContext('({SHEETS,HEADERS})', ctx);
  for (const [k, v] of Object.entries(HEADERS)) data[SHEETS[k]] = [Array.from(v)];
  ctx.writeCanonicalData_(ss, stateToSheetPayload(initial));
  data[SHEETS.nove].push(...pending);

  const api = {
    data, ctx, props, ss, hiddenCols,
    inbox: data[SHEETS.nove],
    archive: data[SHEETS.archiv],
    getDraftRows: () => (data['_SpinLab_Drafts'] || []).slice(1),
  };
  globalThis.fetch = async (url, options) => {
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

async function ui(t, initial) {
  const handlers = {};
  const elements = {};
  const store = new Map([['spinlab_v2_state', JSON.stringify(initial)]]);
  const dom = id => elements[id] ??= {
    innerHTML: '', textContent: '', open: false, dataset: {}, scrollTop: 0,
    showModal() { this.open = true; }, close() { this.open = false; },
    querySelector() { return null; }, append() {}, addEventListener() {},
  };
  const globals = {
    navigator: { onLine: false },
    document: {
      documentElement: dom('doc'), body: dom('body'),
      getElementById: id => (id === 'timer' && !dom('modal').innerHTML.includes('id="timer"') ? null : dom(id)),
      addEventListener: (type, fn) => { handlers[type] = fn; },
      querySelector: () => dom('meta'),
    },
    window: { location: { hash: '' }, scrollTo() {} },
    localStorage: { getItem: k => store.get(k), setItem: (k, v) => store.set(k, v) },
    setInterval() {}, setTimeout() {}, clearTimeout() {},
  };
  for (const [k, v] of Object.entries(globals)) {
    const old = Object.getOwnPropertyDescriptor(globalThis, k);
    Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true });
    t.after(() => {
      if (old) Object.defineProperty(globalThis, k, old);
      else delete globalThis[k];
    });
  }
  await import('../js/app.js?recovery=' + encodeURIComponent(t.name));
  return {
    click: a => handlers.click({ target: { closest: () => ({ dataset: { a } }) } }),
    input: (id, value, dataset = {}) => handlers.input({ target: { id, value, dataset } }),
    read: () => JSON.parse(store.get('spinlab_v2_state')),
    modal: () => dom('modal').innerHTML,
  };
}

const tick = () => new Promise(r => setImmediate(r));
const clickWait = async (u, cmd) => { u.click(cmd); await tick(); };
const sync = async u => { u.click('settings'); await clickWait(u, 'sync'); };
const merge = async u => { await sync(u); if (u.modal().includes('safemerge')) await clickWait(u, 'safemerge'); };
const countRows = (a, sheet) => a.data[sheet].slice(1).filter(r => Boolean(r[0])).length;
const rowById = (a, sheet, id) => a.data[sheet].find(r => r[0] === id);

function enter(u, rating = true) {
  u.click('new');
  u.input('ld', '2026-12-20');
  u.input('lpart', 'Odpoledne');
  u.input('lm', '90');
  if (rating) {
    u.click('addtopic:FH3');
    u.input('', '3', { r: 0, k: 'grade' });
  }
  u.click('saveentry');
}

function failRegistryWrites(a, table, maxFails) {
  const registry = '_SpinLab_Drafts';
  if (!a.ss.getSheetByName(registry)) {
    a.ss.insertSheet(registry).getRange(1, 1, 1, 4).setValues([['Draft_ID', 'Tabulka', 'Kanonicke_ID', 'Hash']]);
  }
  const lookup = a.ss.getSheetByName;
  let hits = 0;
  a.ss.getSheetByName = name => {
    const sh = lookup(name);
    if (name !== registry || !sh) return sh;
    const get = sh.getRange;
    sh.getRange = (...args) => {
      const range = get(...args);
      const write = range.setValues;
      range.setValues = rows => {
        if (hits < maxFails && rows.some(r => r[1] === table)) {
          hits++;
          throw Error(`Simulated registry failure #${hits} for ${table}`);
        }
        return write.call(range, rows);
      };
      return range;
    };
    return sh;
  };
  return () => {
    a.ss.getSheetByName = lookup;
    return hits;
  };
}

function failHeaderWrite(a, sheetName) {
  const lookup = a.ss.getSheetByName;
  let hit = false;
  a.ss.getSheetByName = name => {
    const sh = lookup(name);
    if (name !== sheetName || !sh) return sh;
    const get = sh.getRange;
    sh.getRange = (...args) => {
      const range = get(...args);
      const setVal = range.setValue;
      range.setValue = v => {
        if (!hit && v === '_SpinLab_Draft_ID') {
          hit = true;
          throw Error(`Simulated header write failure on ${sheetName}`);
        }
        return setVal.call(range, v);
      };
      return range;
    };
    return sh;
  };
  return () => {
    a.ss.getSheetByName = lookup;
    assert.equal(hit, true, 'Header failure point was not reached');
  };
}

function failDataRowWrite(a, sheetName) {
  const lookup = a.ss.getSheetByName;
  let hit = false;
  a.ss.getSheetByName = name => {
    const sh = lookup(name);
    if (name !== sheetName || !sh) return sh;
    const get = sh.getRange;
    sh.getRange = (...args) => {
      const range = get(...args);
      const setVals = range.setValues;
      range.setValues = rows => {
        if (!hit && args[0] >= 2 && rows.length > 0 && rows[0].length >= 10) {
          hit = true;
          throw Error(`Simulated data row write failure on ${sheetName}`);
        }
        return setVals.call(range, rows);
      };
      return range;
    };
    return sh;
  };
  return () => {
    a.ss.getSheetByName = lookup;
    assert.equal(hit, true, 'Data row failure point was not reached');
  };
}

test('R6-01 • Failure before writing _SpinLab_Draft_ID header leaves zero partial rows and recovers cleanly', async t => {
  const a = simulate(t);
  const u = await ui(t, await pair());
  enter(u, true);
  const reset = failHeaderWrite(a, 'Tréninky');
  await sync(u);
  reset();
  assert.equal(countRows(a, 'Tréninky'), 6);
  assert.equal(countRows(a, 'Hodnocení'), 11);
  assert.equal(u.read().sync.dirty, true);

  await merge(u);
  await sync(u);
  assert.equal(countRows(a, 'Tréninky'), 7);
  assert.equal(countRows(a, 'Hodnocení'), 12);
  assert.equal(rowById(a, 'Hodnocení', 'H0012')[1], 'TR0007');
  assert.equal(a.data['Tréninky'][0].at(-1), '_SpinLab_Draft_ID');
  assert.deepEqual(a.hiddenCols['Tréninky'], [a.data['Tréninky'][0].length]);
});

test('R6-02 • Failure before data row setValues (after header exists) recovers without duplicates', async t => {
  const a = simulate(t);
  const u = await ui(t, await pair());
  enter(u, true);
  const r1 = failDataRowWrite(a, 'Hodnocení');
  await sync(u);
  r1();
  assert.equal(countRows(a, 'Tréninky'), 7);
  assert.equal(countRows(a, 'Hodnocení'), 11);
  assert.equal(a.data['Hodnocení'][0].at(-1), '_SpinLab_Draft_ID');
  assert.equal(u.read().sync.dirty, true);

  await merge(u);
  await sync(u);
  assert.equal(countRows(a, 'Tréninky'), 7);
  assert.equal(countRows(a, 'Hodnocení'), 12);
  assert.equal(rowById(a, 'Hodnocení', 'H0012')[1], 'TR0007');
});

test('R6-03 • Two consecutive registry outages on treninky still yield 1 training and heal _SpinLab_Drafts', async t => {
  const a = simulate(t);
  const u = await ui(t, await pair());
  enter(u, true);
  const draftId = u.read().trainings[0].id;
  const reset = failRegistryWrites(a, 'treninky', 2);
  await sync(u);
  assert.equal(u.read().sync.dirty, true);
  await merge(u);
  assert.equal(u.read().sync.dirty, true);
  assert.equal(reset(), 2);

  await merge(u);
  await sync(u);
  assert.equal(countRows(a, 'Tréninky'), 7);
  assert.equal(countRows(a, 'Hodnocení'), 12);
  assert.equal(rowById(a, 'Hodnocení', 'H0012')[1], 'TR0007');
  assert.equal(u.read().sync.dirty, false);
  assert.ok(a.getDraftRows().some(r => r[0] === draftId && r[1] === 'treninky' && r[2] === 'TR0007'));
});

test('R6-04 • Registry outage on treninky + local edit 90 -> 105 updates TR0007 in place', async t => {
  const a = simulate(t);
  const u = await ui(t, await pair());
  enter(u, true);
  const draftId = u.read().trainings[0].id;
  const reset = failRegistryWrites(a, 'treninky', 1);
  await sync(u);
  assert.equal(reset(), 1);
  assert.equal(countRows(a, 'Tréninky'), 7);
  assert.equal(+rowById(a, 'Tréninky', 'TR0007')[6], 90);

  u.click('edit:' + draftId);
  u.input('lm', '105');
  u.click('saveentry');

  await merge(u);
  await sync(u);
  assert.equal(countRows(a, 'Tréninky'), 7);
  assert.equal(+rowById(a, 'Tréninky', 'TR0007')[6], 105);
  assert.equal(rowById(a, 'Hodnocení', 'H0012')[1], 'TR0007');
  assert.equal(u.read().sync.dirty, false);
});

test('R6-05 • Registry outage + concurrent local edit and manual Sheet edit triggers safe conflict', async t => {
  const a = simulate(t);
  const u = await ui(t, await pair());
  enter(u, true);
  const draftId = u.read().trainings[0].id;
  const reset = failRegistryWrites(a, 'treninky', 1);
  await sync(u);
  assert.equal(reset(), 1);

  // Manual Sheet edit 90 -> 120 AND local phone edit 90 -> 105
  rowById(a, 'Tréninky', 'TR0007')[6] = 120;
  u.click('edit:' + draftId);
  u.input('lm', '105');
  u.click('saveentry');

  await sync(u);
  assert.equal(countRows(a, 'Tréninky'), 7);
  assert.equal(+rowById(a, 'Tréninky', 'TR0007')[6], 120);
  assert.equal(u.read().sync.dirty, true);
});

test('R6-06 • Identical date, partOfDay, minutes and rating from two distinct drafts are NEVER conflated', async t => {
  const a = simulate(t);
  const u = await ui(t, await pair());
  enter(u, true);
  const reset = failRegistryWrites(a, 'treninky', 1);
  await sync(u);
  assert.equal(reset(), 1);

  // Enter a second genuinely separate training with the exact same date/part/minutes/rating
  enter(u, true);
  await merge(u);
  await sync(u);
  assert.equal(countRows(a, 'Tréninky'), 8);
  assert.equal(countRows(a, 'Hodnocení'), 13);
  const clean = await pair();
  assert.equal(clean.ratings.filter(r => r.trainingId === 'TR0007').length, 1);
  assert.equal(clean.ratings.filter(r => r.trainingId === 'TR0008').length, 1);
});

test('R6-07 • Custom user column is preserved and _SpinLab_Draft_ID is placed after it', async t => {
  const a = simulate(t);
  const u = await ui(t, await pair());
  const customCol = a.data['Tréninky'][0].length;
  a.data['Tréninky'][0][customCol] = 'Moje značka';
  rowById(a, 'Tréninky', 'TR0006')[customCol] = 'Zachovat';

  enter(u, true);
  const reset = failRegistryWrites(a, 'treninky', 1);
  await sync(u);
  assert.equal(reset(), 1);

  await merge(u);
  await sync(u);
  assert.equal(countRows(a, 'Tréninky'), 7);
  assert.equal(a.data['Tréninky'][0][customCol], 'Moje značka');
  assert.equal(a.data['Tréninky'][0][customCol + 1], '_SpinLab_Draft_ID');
  assert.equal(rowById(a, 'Tréninky', 'TR0006')[customCol], 'Zachovat');
});

test('R6-08 • Registry outage during colliding inbox parent reallocation reuses TR0008 without creating TR0009', async t => {
  const init = createEmptyState(true);
  init.trainings.push({
    ...ready().trainings.find(x => x.id === 'TR0008'),
    id: 'TR0007',
    minutes: 90,
    source: 'Aplikace',
  });
  const a = simulate(t, init);
  const u = await ui(t, await pair());
  a.inbox.push(...matrix(dec).slice(0, 3));
  await sync(u);
  assert.deepEqual(u.read().sync.pendingReviews.map(r => r.id), ['TR0007', 'H0012', 'H0013']);

  const reset = failRegistryWrites(a, 'treninky', 1);
  await clickWait(u, 'approve:0');
  assert.equal(reset(), 1);
  assert.equal(countRows(a, 'Tréninky'), 8);
  assert.equal(rowById(a, 'Tréninky', 'TR0008')?.[2], 'Dopoledne');

  // After retry of the failed approval, TR0008 must be reused (never creating TR0009) and children relinked to TR0008
  await clickWait(u, 'approve:0');
  await sync(u);
  await sync(u);
  assert.equal(countRows(a, 'Tréninky'), 8);
  assert.equal(rowById(a, 'Tréninky', 'TR0009'), undefined);
  assert.deepEqual(['H0012', 'H0013'].map(id => rowById(a, 'Hodnocení', id)?.[1]), ['TR0008', 'TR0008']);
  assert.ok(a.getDraftRows().some(r => String(r[0]).startsWith('INBOX:') && r[2] === 'TR0008'));
});

test('R6-09 • Registry outage on priprava and problemy drafts recovers all four prefixed tables without duplicates', async t => {
  const a = simulate(t);
  let s = await pair();
  const pId = allocateId(s, 'P');
  const trId = allocateId(s, 'TR');
  const hId = allocateId(s, 'H');
  const prId = allocateId(s, 'PR');
  s.prepared.push({
    id: pId, date: '2026-12-29', partOfDay: 'Odpoledne', status: 'Odehraný',
    name: 'Příprava recovery', blockIds: ['T1-02'], minutes: 60, topicCode: 'BH3',
    problemId: prId, sparringHint: '', source: 'Aplikace', trainingId: trId, updatedAt: '2026-12-29 12:00',
  });
  s.trainings.push({
    id: trId, date: '2026-12-29', partOfDay: 'Odpoledne', plan: 'T1', prepId: pId,
    name: 'Trénink recovery', minutes: 90, share: 50, matches: 'Ano', partner: '',
    notes: 'Test', played: [], counts: [], source: 'Aplikace', updatedAt: '2026-12-29 12:00',
  });
  s.ratings.push({
    id: hId, trainingId: trId, date: '2026-12-29', topicCode: 'BH3', context: 'Zápas',
    grade: 4, serveLength: '', rubber: '', receiveKind: '', note: 'OK', source: 'Aplikace', updatedAt: '2026-12-29 12:00',
  });
  s.problems.push({
    id: prId, firstTrainingId: trId, createdDate: '2026-12-29', topicCode: 'BH3', context: 'Zápas',
    status: 'Otevřený', finding: 'Problém recovery', detail: '', cause: 'Zatím neznámá',
    drills: ['T1-02'], verification: 'Set', history: [`2026-12-29 (${trId}): Zjištění`],
    updatedAt: '2026-12-29 12:00', source: 'Aplikace',
  });
  s.sync.dirty = true;

  const reset = failRegistryWrites(a, 'problemy', 1);
  await assert.rejects(() => syncWithSheet(s), /Simulated registry failure/);
  assert.equal(reset(), 1);
  assert.equal(countRows(a, 'Příprava'), 2);
  assert.equal(countRows(a, 'Tréninky'), 7);
  assert.equal(countRows(a, 'Hodnocení'), 12);
  assert.equal(countRows(a, 'Problémy'), 3);

  const r = await syncWithSheet(s);
  assert.equal(r.conflict, false);
  assert.equal(countRows(a, 'Příprava'), 2);
  assert.equal(countRows(a, 'Tréninky'), 7);
  assert.equal(countRows(a, 'Hodnocení'), 12);
  assert.equal(countRows(a, 'Problémy'), 3);
  const clean = await pair();
  assert.equal(clean.prepared.find(x => x.id === 'P0002').trainingId, 'TR0007');
  assert.equal(clean.prepared.find(x => x.id === 'P0002').problemId, 'PR0003');
  assert.equal(clean.problems.find(x => x.id === 'PR0003').firstTrainingId, 'TR0007');
  assert.ok(clean.problems.find(x => x.id === 'PR0003').history[0].includes('(TR0007)'));
});

test('R6-10 • Registry outage during draft update (90 -> 105) still allows follow-up edit (105 -> 120) cleanly', async t => {
  const a = simulate(t);
  const u = await ui(t, await pair());
  enter(u, true);
  const draftId = u.read().trainings[0].id;

  // First sync fails on registry write (row TR0007 written with hash90)
  const r1 = failRegistryWrites(a, 'treninky', 1);
  await sync(u);
  assert.equal(r1(), 1);

  // Local edit 90 -> 105 succeeds on row write with hash105, but fails on registry update
  u.click('edit:' + draftId);
  u.input('lm', '105');
  u.click('saveentry');
  const r2 = failRegistryWrites(a, 'treninky', 1);
  await merge(u);
  assert.equal(r2(), 1);
  assert.equal(+rowById(a, 'Tréninky', 'TR0007')[6], 105);

  // Follow-up local edit 105 -> 120 must NOT false-conflict against any stale hash in _SpinLab_Drafts
  u.click('edit:' + draftId);
  u.input('lm', '120');
  u.click('saveentry');
  await merge(u);
  await sync(u);
  assert.equal(countRows(a, 'Tréninky'), 7);
  assert.equal(+rowById(a, 'Tréninky', 'TR0007')[6], 120);
  assert.equal(u.read().sync.dirty, false);
});

test('R6-11 • Deleting entire _SpinLab_Drafts sheet after failed sync still prevents duplicates and rebuilds registry', async t => {
  const a = simulate(t);
  const u = await ui(t, await pair());
  enter(u, true);
  const draftId = u.read().trainings[0].id;
  const reset = failRegistryWrites(a, 'treninky', 1);
  await sync(u);
  assert.equal(reset(), 1);

  // Wipe _SpinLab_Drafts completely
  delete a.data['_SpinLab_Drafts'];

  await merge(u);
  await sync(u);
  assert.equal(countRows(a, 'Tréninky'), 7);
  assert.equal(countRows(a, 'Hodnocení'), 12);
  assert.equal(rowById(a, 'Hodnocení', 'H0012')[1], 'TR0007');
  assert.ok(a.getDraftRows().some(r => r[0] === draftId && r[2] === 'TR0007'));
});
