import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { gzipSync, gunzipSync } from 'node:zlib';
import {
  createEmptyState,
  extractCanonicalSnapshot,
  sheetPayloadToState,
  stateToSheetPayload,
} from '../js/state.js';
import { mergeStatesThreeWay } from '../js/sync.js';
import { parseTsvInbox, reconcileInbox } from '../js/reconcile.js';
import { SAMPLE_DEC20_STEP1_TSV } from '../js/default-data.js';
import { getPlanById, renderHome, renderPlans } from '../js/ui-views.js';

const TOKEN = 'e'.repeat(40);
const CODE_GS = readFileSync(new URL('../apps-script/Code.gs', import.meta.url), 'utf8');
const makeReady = () => reconcileInbox(createEmptyState(true), parseTsvInbox(SAMPLE_DEC20_STEP1_TSV)).nextState;

function makeBlob(bytes, type = 'application/octet-stream', name = '') {
  const buf = Buffer.isBuffer(bytes) ? Buffer.from(bytes) : Buffer.from(bytes);
  return {
    _type: type,
    _name: name,
    getBytes: () => Array.from(buf, b => (b > 127 ? b - 256 : b)),
    getDataAsString: () => buf.toString('utf8'),
  };
}
const signedToBuf = arr => Buffer.from(arr.map(b => (b < 0 ? b + 256 : b)));

function makeGas(initial = makeReady(), { locale = null } = {}) {
  const sheets = {};
  const formulas = {};
  const sProps = new Map([['SPINLAB_SECRET_TOKEN', TOKEN], ['SPINLAB_REVISION', '1']]);
  const ensureFormulas = n => (formulas[n] ??= []);
  const makeSheet = n => ({
    getName: () => n,
    getLastRow: () => sheets[n].length,
    getLastColumn: () => Math.max(0, ...sheets[n].map(r => r.length)),
    deleteRow: r => { sheets[n].splice(r - 1, 1); ensureFormulas(n).splice(r - 1, 1); },
    hideColumns() {},
    hideSheet() {},
    getRange(r, c, h = 1, w = 1) {
      const f = ensureFormulas(n);
      const rng = {
        getValues: () => Array.from({ length: h }, (_, i) =>
          Array.from({ length: w }, (_, j) => (sheets[n][r - 1 + i]?.[c - 1 + j] ?? ''))
        ),
        getFormulas: () => Array.from({ length: h }, (_, i) =>
          Array.from({ length: w }, (_, j) => f[r - 1 + i]?.[c - 1 + j] || '')
        ),
        setValues(vals) {
          vals.forEach((row, i) => {
            sheets[n][r - 1 + i] ??= [];
            f[r - 1 + i] ??= [];
            row.forEach((val, j) => {
              const isFormula = typeof val === 'string' && val.startsWith('=');
              const isEscaped = typeof val === 'string' && val.startsWith("'");
              if (isFormula) { f[r - 1 + i][c - 1 + j] = val; sheets[n][r - 1 + i][c - 1 + j] = val; }
              else { f[r - 1 + i][c - 1 + j] = ''; sheets[n][r - 1 + i][c - 1 + j] = isEscaped ? val.slice(1) : val; }
            });
          });
          return rng;
        },
        setValue(val) { return rng.setValues([[val]]); },
        setNumberFormat() { return rng; },
        clearContent() { return rng.setValues(Array.from({ length: h }, () => Array(w).fill(''))); },
      };
      return rng;
    },
  });
  const ss = {
    getName: () => 'Audit4BTest',
    getId: () => 'audit-4b-1',
    getSpreadsheetTimeZone: () => 'Europe/Prague',
    ...(locale ? { getSpreadsheetLocale: () => locale } : {}),
    getSheetByName: n => (sheets[n] ? makeSheet(n) : null),
    insertSheet(n) { sheets[n] = []; formulas[n] = []; return makeSheet(n); },
    toast() {},
  };
  const ctx = vm.createContext({
    SpreadsheetApp: { getActiveSpreadsheet: () => ss, flush() {} },
    Utilities: {
      formatDate: () => '2026-12-31',
      getUuid: () => crypto.randomUUID(),
      newBlob: (data, type, name) =>
        Array.isArray(data) ? makeBlob(signedToBuf(data), type, name) : makeBlob(Buffer.from(String(data), 'utf8'), type, name),
      gzip: b => makeBlob(gzipSync(signedToBuf(b.getBytes())), 'application/x-gzip', (b._name || 'x') + '.gz'),
      ungzip: b => makeBlob(gunzipSync(signedToBuf(b.getBytes())), 'application/octet-stream', (b._name || 'x').replace(/\.gz$/, '')),
      base64Encode: bytes => signedToBuf(Array.isArray(bytes) ? bytes : Buffer.from(bytes)).toString('base64'),
      base64Decode: str => Array.from(Buffer.from(str, 'base64'), b => (b > 127 ? b - 256 : b)),
    },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: k => (sProps.has(k) ? sProps.get(k) : null),
        setProperty: (k, v) => sProps.set(k, String(v)),
        deleteProperty: k => sProps.delete(k),
        getKeys: () => [...sProps.keys()],
      }),
    },
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock() {} }) },
    ContentService: {
      MimeType: { JSON: 'application/json' },
      createTextOutput: s => ({ _text: s, setMimeType() { return this; } }),
    },
  });
  vm.runInContext(CODE_GS, ctx, { timeout: 3000 });
  const { SHEETS, HEADERS } = vm.runInContext('({SHEETS,HEADERS})', ctx);
  for (const [k, h] of Object.entries(HEADERS)) {
    sheets[SHEETS[k]] = [[...h]];
    formulas[SHEETS[k]] = [Array(h.length).fill('')];
  }
  ctx.writeCanonicalData_(ss, stateToSheetPayload(initial));
  const post = body => {
    const out = ctx.doPost({ postData: { contents: JSON.stringify(body) } });
    return JSON.parse(typeof out === 'string' ? out : out._text);
  };
  return { ctx, ss, sheets, sProps, SHEETS, post, pull: () => post({ action: 'pull', token: TOKEN }) };
}

test('4B-N1: legacy SPINLAB_OP_LOG entries without ts sort as oldest under count and byte limits', () => {
  const a = makeGas();
  const log = { recent: { revision: 25, ts: Date.now() - 1000, idMap: {} } };
  for (let i = 0; i < 24; i++) log['old' + i] = { revision: i + 1, idMap: {} };
  a.sProps.set('SPINLAB_OP_LOG', JSON.stringify(log));

  assert.equal(a.ctx.recordOpLog_('newest', { revision: 26, idMap: {} }), true);
  const out = JSON.parse(a.sProps.get('SPINLAB_OP_LOG'));
  assert.equal(Object.keys(out).length, 25);
  assert.ok(out.recent && out.newest && !out.old0);

  const bigLog = { recent: { revision: 25, ts: Date.now() - 1000, idMap: { a: 'čřžýáíé'.repeat(80) } } };
  for (let i = 0; i < 12; i++) bigLog['old' + i] = { revision: i + 1, idMap: { x: 'čřžýáíé'.repeat(80) } };
  a.sProps.set('SPINLAB_OP_LOG', JSON.stringify(bigLog));
  assert.equal(a.ctx.recordOpLog_('newest', { revision: 26, idMap: { b: 'ěščřž'.repeat(40) } }), true);
  const raw = a.sProps.get('SPINLAB_OP_LOG');
  const out2 = JSON.parse(raw);
  assert.ok(out2.recent && out2.newest && !out2.old0);
  assert.ok(Buffer.byteLength(raw, 'utf8') <= 8500);
});

test('4B-N2: oversized single idMap (>8500 B) returns false in recordOpLog_ and rejects pushAtomic before mutating sheet', () => {
  const a = makeGas();
  const idMap = {};
  for (let i = 0; i < 200; i++) idMap['L-H-' + i + '-' + 'a'.repeat(36)] = 'H' + String(i).padStart(4, '0');
  assert.equal(a.ctx.recordOpLog_('prior', { revision: 1, idMap: {} }), true);
  assert.equal(a.ctx.recordOpLog_('huge', { revision: 2, idMap }), false);
  const stored = JSON.parse(a.sProps.get('SPINLAB_OP_LOG'));
  assert.ok(stored.prior && !stored.huge);

  const p = a.pull();
  const trId = p.data.treninky[0].ID;
  const startCount = a.sheets[a.SHEETS.hodnoceni].length;
  const ops = [];
  for (let i = 0; i < 200; i++) {
    const id = 'L-H-' + i + '-' + 'a'.repeat(36);
    ops.push({
      table: 'hodnoceni',
      op: 'create',
      id,
      row: { ID: id, ID_tréninku: trId, Datum: '2026-12-31', Kód_tématu: 'BH3', Situace: 'Cvičení', Známka: '4', Pozorování: 'p' + i },
    });
  }
  const res = a.post({
    token: TOKEN,
    action: 'pushAtomic',
    baseRevision: p.revision,
    expectedSheetHash: p.sheetHash,
    batchOpId: 'batch-200-oversized',
    ops,
  });
  assert.equal(res.ok, false);
  assert.match(res.error, /menší části/i);
  assert.equal(a.sheets[a.SHEETS.hodnoceni].length, startCount, 'No rows may be written before rejecting oversized batch');
  assert.equal(a.sProps.get('SPINLAB_PENDING_ROWS'), undefined, 'SL_TX must not be left behind');
  assert.equal(a.sProps.get('SPINLAB_REVISION'), String(p.revision), 'Revision must not bump on rejected batch');
});

test('4B-N5a: customPlans key order does not create duplicate m2 while block order and minutes stay distinct', () => {
  const s = createEmptyState(true);
  s.customPlans.push({ id: 'm1', name: 'Same', list: [{ minutes: 10, id: 'T1-01' }] });
  const remote = sheetPayloadToState(stateToSheetPayload(s), createEmptyState(true));
  const merged = mergeStatesThreeWay(s, remote, { unionOnly: true });
  assert.deepEqual(merged.mergedState.customPlans.map(p => p.id), ['m1']);

  // Block order swap remains a genuine difference
  const ordLocal = createEmptyState(true);
  ordLocal.customPlans.push({ id: 'm1', name: 'Same', list: [{ id: 'T1-01', minutes: 10 }, { id: 'T1-02', minutes: 5 }] });
  const ordRemote = structuredClone(ordLocal);
  ordRemote.customPlans[0].list = [{ id: 'T1-02', minutes: 5 }, { id: 'T1-01', minutes: 10 }];
  assert.deepEqual(mergeStatesThreeWay(ordLocal, ordRemote, { unionOnly: true }).mergedState.customPlans.map(p => p.id), ['m1', 'm2']);

  // Minutes change remains a genuine difference
  const minLocal = createEmptyState(true);
  minLocal.customPlans.push({ id: 'm1', name: 'Same', list: [{ id: 'T1-01', minutes: 10 }] });
  const minRemote = structuredClone(minLocal);
  minRemote.customPlans[0].list = [{ id: 'T1-01', minutes: 15 }];
  assert.deepEqual(mergeStatesThreeWay(minLocal, minRemote, { unionOnly: true }).mergedState.customPlans.map(p => p.id), ['m1', 'm2']);
});

test('4B-N5b: remote deletion of active custom plan resets dangling currentPlan to T1 while preserving in-progress session', () => {
  const s = createEmptyState(true);
  s.customPlans.push({ id: 'm1', name: 'Old', list: [{ id: 'T1-01', minutes: 10 }] });
  const baseSnapshot = extractCanonicalSnapshot(s);
  s.currentPlan = 'm1';
  s.active = {
    planId: 'm1',
    name: 'Old',
    list: [{ id: 'T1-01', name: 'Rozehrání', minutes: 10 }],
    i: 0,
    since: Date.now(),
    used: 0,
    counts: [],
  };
  const out = mergeStatesThreeWay(s, createEmptyState(true), { baseSnapshot }).mergedState;
  assert.equal(out.customPlans.length, 0);
  assert.equal(out.currentPlan, 'T1');
  assert.equal(getPlanById(out, out.currentPlan).id, 'T1');
  assert.equal(renderPlans(out).includes('Dnešní plán'), true);
  assert.equal(out.active.planId, 'm1');
  assert.equal(renderHome(out, { localOk: true, syncing: false }).includes('Probíhá trénink'), true);
});

test('Czech locale (cs_CZ) uses semicolon separators in Hodnocení Téma and Statistiky formulas; en_US uses commas', () => {
  const cz = makeGas(makeReady(), { locale: 'cs_CZ' });
  const czTema = cz.sheets[cz.SHEETS.hodnoceni][1][4];
  assert.equal(czTema, '=IF(D2="";"";IFERROR(VLOOKUP(D2;\'Katalog\'!$A$2:$C$300;3;FALSE);D2))');

  // Verify pushAtomic also uses semicolons on cs_CZ
  const p = cz.pull();
  const trId = p.data.treninky[0].ID;
  const rAtomic = cz.post({
    token: TOKEN,
    action: 'pushAtomic',
    baseRevision: p.revision,
    expectedSheetHash: p.sheetHash,
    batchOpId: 'cz-atomic-1',
    ops: [{
      table: 'hodnoceni',
      op: 'create',
      id: 'L-H-cz-1',
      row: { ID: 'L-H-cz-1', ID_tréninku: trId, Datum: '2026-12-31', Kód_tématu: 'BH3', Situace: 'Zápas', Známka: '4', Pozorování: 'CZ test' },
    }],
  });
  assert.equal(rAtomic.ok, true);
  const lastRowIdx = cz.sheets[cz.SHEETS.hodnoceni].length - 1;
  assert.equal(
    cz.sheets[cz.SHEETS.hodnoceni][lastRowIdx][4],
    `=IF(D${lastRowIdx + 1}="";"";IFERROR(VLOOKUP(D${lastRowIdx + 1};'Katalog'!$A$2:$C$300;3;FALSE);D${lastRowIdx + 1}))`
  );

  // Verify repairHodnoceniFormulas_ fixes pre-existing comma formulas and refreshStatistiky_ uses semicolons
  cz.sheets[cz.SHEETS.hodnoceni][1][4] = '=IF(D2="","",IFERROR(VLOOKUP(D2,\'Katalog\'!$A$2:$C$300,3,FALSE),D2))';
  const repaired = cz.ctx.repairHodnoceniFormulas_(cz.ss);
  assert.ok(repaired >= 16);
  assert.equal(cz.sheets[cz.SHEETS.hodnoceni][1][4], '=IF(D2="";"";IFERROR(VLOOKUP(D2;\'Katalog\'!$A$2:$C$300;3;FALSE);D2))');

  cz.sheets[cz.SHEETS.statistiky] = Array.from({ length: 10 }, () => ['', '', '', '', '', '', '']);
  cz.ctx.refreshStatistiky_(cz.ss);
  assert.match(cz.sheets[cz.SHEETS.statistiky][9][3], /^=COUNTIF\('Hodnocení'!\$D\$2:\$D\$601;A10\)$/);
  assert.match(cz.sheets[cz.SHEETS.statistiky][9][4], /;2\);""\)$/);

  // Verify en_US still emits commas
  const us = makeGas(makeReady(), { locale: 'en_US' });
  assert.equal(us.sheets[us.SHEETS.hodnoceni][1][4], '=IF(D2="","",IFERROR(VLOOKUP(D2,\'Katalog\'!$A$2:$C$300,3,FALSE),D2))');
});
