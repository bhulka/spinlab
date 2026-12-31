import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { gzipSync, gunzipSync } from 'node:zlib';
import { randomBytes } from 'node:crypto';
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
  let locked = false;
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
    LockService: { getScriptLock: () => ({
      tryLock() { if (locked) return false; locked = true; return true; },
      releaseLock() { locked = false; },
    }) },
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

function ratingRequest(p, ids, action = 'pushAtomic') {
  const ops = ids.map(id => ({
    table: 'hodnoceni', op: 'create', id,
    row: {
      ID: id, ID_tréninku: p.data.treninky[0].ID, Datum: '2026-12-31',
      Kód_tématu: 'BH3', Situace: 'Cvičení', Známka: '3',
    },
  }));
  return {
    token: TOKEN, action, batchOpId: 'rating-test', baseRevision: p.revision,
    expectedSheetHash: p.sheetHash, ops,
  };
}

function shifted() {
  const a = makeGas();
  a.ss.getSpreadsheetLocale = () => 'cs_CZ';
  for (const key of ['hodnoceni', 'problemy', 'katalog']) {
    const rows = a.sheets[a.SHEETS[key]];
    for (let i = 0; i < rows.length; i++) rows[i].splice(key==='katalog'?1:3, 0, i===0?'Moje pole':'poznámka');
  }
  return a;
}

test('38-A přepočet musí číst kód ze sloupce E po vložení vlastního sloupce', () => {
  const a = shifted(), rows = a.sheets[a.SHEETS.hodnoceni];
  a.ctx.repairHodnoceniFormulas_(a.ss);
  assert.match(rows[1][5], /^=IF\(E2="";"";IFERROR\(VLOOKUP\(E2;'Katalog'!\$A\$2:\$D\$300;4;FALSE\);E2\)\)$/);
});

test('38-A statistiky respektují vložené sloupce v hodnocení a problémech', () => {
  const a = shifted();
  a.sheets[a.SHEETS.statistiky] = [['Statistiky']];
  a.ctx.refreshStatistiky_(a.ss);
  const out = a.sheets[a.SHEETS.statistiky][9];
  assert.match(out[3], /\$E\$2:\$E\$601/);
  assert.match(out[4], /\$H\$2:\$H\$601/);
  assert.match(out[4], /\$G\$2:\$G\$601/);
  assert.match(out[6], /\$E\$2:\$E\$601/);
  assert.match(out[6], /\$G\$2:\$G\$601/);
});

test('38-A zápis pushAtomic po vložení sloupce', () => {
  const a = shifted(), p = a.pull(), id = 'L-H-shift', rows = a.sheets[a.SHEETS.hodnoceni];
  const r = a.post(ratingRequest(p, [id]));
  assert.ok(r.ok, r.error);
  assert.ok(rows.at(-1)[5].startsWith('=IF(E'+rows.length+'='));
});

test('38-B přepočet zachová nedokončený řádek bez ID', () => {
  const a = makeGas(), rows = a.sheets[a.SHEETS.hodnoceni];
  rows.push(['', '', '', 'BH3', 'rozepsáno']);
  a.ctx.repairHodnoceniFormulas_(a.ss);
  assert.equal(rows.at(-1)[4], 'rozepsáno');
});

test('38-C odmítnutá dávka nezaloží chybějící list', () => {
  const a = makeGas();
  delete a.sheets[a.SHEETS.hodnoceni];
  const p = a.pull();
  const ids = Array.from({length:200}, (_, i) => 'L-H-'+i+'-'+'b'.repeat(36));
  const r = a.post(ratingRequest(p, ids));
  assert.match(r.error, /příliš velká/);
  assert.equal(a.sheets[a.SHEETS.hodnoceni], undefined);
});

test('38-A přepočet i běžný push respektují obrácený katalog a sloupce za Z', () => {
  const a = makeGas();
  a.ss.getSpreadsheetLocale = () => 'cs_CZ';
  const ratings = a.sheets[a.SHEETS.hodnoceni];
  for (const row of a.sheets[a.SHEETS.katalog]) [row[0], row[2]]=[row[2], row[0]];
  for (let i = 0; i < ratings.length; i++) {
    ratings[i].splice(3, 0, ...Array.from({ length: 23 }, (_, j) => i ? '' : 'Volný' + j));
  }
  a.ctx.prepocitatStatistikyMenu();
  assert.equal(ratings[1][27], `=IF(AA2="";"";IFERROR(INDEX('Katalog'!$A$2:$A$300;MATCH(AA2;'Katalog'!$C$2:$C$300;0));AA2))`);
  const p = a.pull(), id = 'L-H-extra';
  const r = a.post(ratingRequest(p, [id], 'push'));
  assert.ok(r.ok, r.error);
  assert.match(ratings.at(-1)[27], /^=IF\(AA\d+="";"";IFERROR\(INDEX/);
  assert.equal(ratings.at(-1)[26], 'BH3');
});

test('38-A úplný export zachová vlastní sloupec i odkaz na kód', () => {
  const a = shifted();
  const rows = a.sheets[a.SHEETS.hodnoceni];
  const p = a.pull();
  a.ctx.writeCanonicalData_(a.ss, {hodnoceni:p.data.hodnoceni});
  assert.equal(rows[1][3], 'poznámka');
  assert.match(rows[1][5], /^=IF\(E2="";"";IFERROR\(VLOOKUP\(E2;/);
});

test('38-B přepočet nekoliduje se zápisem a ponechá mezeru mezi dvěma záznamy', () => {
  const a = makeGas(), rows = a.sheets[a.SHEETS.hodnoceni];
  rows.splice(2, 0, ['  ', '', '', '', 'rozepsáno']);
  const before = JSON.stringify(rows), lock = a.ctx.LockService.getScriptLock();
  assert.ok(lock.tryLock(10));
  assert.throws(()=>a.ctx.prepocitatStatistikyMenu(), /synchronizace/);
  assert.equal(JSON.stringify(rows), before);
  lock.releaseLock();
  a.ctx.prepocitatStatistikyMenu();
  assert.equal(rows[2][4], 'rozepsáno');
  assert.ok(rows[3][4].startsWith('=IF(D4='));
  assert.ok(lock.tryLock(10));
  lock.releaseLock();
});

test('38-B nejednoznačné záhlaví nepřepisuje data a přepočet uvolní zámek', () => {
  const a = makeGas(), rows = a.sheets[a.SHEETS.hodnoceni];
  rows[0].push('Téma');
  const before = JSON.stringify(rows);
  assert.throws(()=>a.ctx.prepocitatStatistikyMenu(), /záhlaví/);
  assert.equal(JSON.stringify(rows), before);
  rows[0].pop();
  a.ctx.prepocitatStatistikyMenu();
});

test('38-C malá dávka vytvoří chybějící list a opakování nevytvoří duplicitu', () => {
  const a = makeGas(), name = a.SHEETS.hodnoceni;
  delete a.sheets[name];
  const p = a.pull(), id = 'L-H-new';
  const req = ratingRequest(p, [id]);
  const first = a.post(req);
  assert.ok(first.ok, first.error);
  assert.equal(a.post(req).idempotent, true);
  assert.equal(a.sheets[name].length, 2);
  assert.equal(a.sheets[name][1][0], first.idMap[id]);
});

for (const action of ['push', 'pushAtomic']) {
  for (const kind of ['chybějící', 'duplicitní']) {
    test(`002cf0a A4/A5: ${action} odmítne ${kind} Kód_tématu bez zápisu`, () => {
      const a = makeGas();
      const header = a.sheets[a.SHEETS.hodnoceni][0];
      if (kind === 'chybějící') header[3] = 'Moje_poznámka';
      else header.push('Kód_tématu');
      const p = a.pull(), id = 'L-H-check';
      const before = JSON.stringify(a.sheets);
      const r = a.post({
        token: TOKEN, action, batchOpId: 'header-check', baseRevision: p.revision, expectedSheetHash: p.sheetHash,
        ops: [{
          table: 'hodnoceni', op: 'create', id, row: {
            ID: id, ID_tréninku: p.data.treninky[0].ID, Datum: '2026-12-31',
            Kód_tématu: 'BH3', Situace: 'Cvičení', Známka: '4',
          },
        }],
      });
      assert.equal(r.ok, false, 'Zápis prošel při neplatné hlavičce');
      assert.match(r.error, /Kód_tématu/);
      assert.equal(JSON.stringify(a.sheets), before);
      assert.equal(a.pull().revision, p.revision);
      assert.equal(a.sProps.get('SPINLAB_PENDING_ROWS'), undefined);
      assert.equal(a.sProps.get('SPINLAB_OP_LOG'), undefined);
    });
  }
}

test('002cf0a A6: neatomický push i legacy push s vadným Stav v Problémech nezmění Katalog', () => {
  const a = makeGas();
  a.sheets[a.SHEETS.statistiky] = [['Statistiky']];
  a.sheets[a.SHEETS.problemy][0].push('Stav');
  const p = a.pull();
  const before = JSON.stringify(a.sheets);
  const row = Object.assign({}, p.data.katalog[0], { Téma: 'ZMĚNĚNO' });
  const r = a.post({
    token: TOKEN, action: 'push', batchOpId: 'a6-katalog', baseRevision: p.revision, expectedSheetHash: p.sheetHash,
    ops: [{ table: 'katalog', op: 'update', id: row.Kód, row }],
  });
  assert.equal(r.ok, false);
  assert.match(r.error, /Stav/);
  assert.equal(JSON.stringify(a.sheets), before);
  assert.equal(a.pull().revision, p.revision);

  const legacy = a.post({
    token: TOKEN, action: 'push', baseRevision: p.revision, expectedSheetHash: p.sheetHash,
    data: { profil: p.data.profil.map((x, i) => i === 0 ? Object.assign({}, x, { Hodnota: 'JINAK' }) : x) },
  });
  assert.equal(legacy.ok, false);
  assert.match(legacy.error, /Stav/);
  assert.equal(JSON.stringify(a.sheets), before);
  assert.equal(a.pull().revision, p.revision);

  const inboxLegacy = a.post({
    token: TOKEN, action: 'commit_inbox', baseRevision: p.revision, expectedSheetHash: p.sheetHash,
    data: { profil: p.data.profil.map((x, i) => i === 0 ? Object.assign({}, x, { Hodnota: 'JINAK' }) : x) },
  });
  assert.equal(inboxLegacy.ok, false);
  assert.match(inboxLegacy.error, /Stav/);
  assert.equal(JSON.stringify(a.sheets), before);
  assert.equal(a.pull().revision, p.revision);
});

test('002cf0a A7: prepocitatStatistikyMenu zvaliduje Problémy před úpravou Hodnocení a uvolní zámek', () => {
  const a = makeGas();
  a.sheets[a.SHEETS.statistiky] = [['Statistiky']];
  a.sheets[a.SHEETS.hodnoceni][1][4] = 'ruční obsah';
  a.sheets[a.SHEETS.problemy][0].push('Stav');
  const before = JSON.stringify(a.sheets);
  assert.throws(() => a.ctx.prepocitatStatistikyMenu(), /záhlaví sloupce Stav/);
  assert.equal(JSON.stringify(a.sheets), before);
  const lock = a.ctx.LockService.getScriptLock();
  assert.ok(lock.tryLock(10));
  lock.releaseLock();
});

test('002cf0a A8: volnaId najde sloupec ID podle záhlaví ve všech šesti listech', () => {
  const a = makeGas();
  const s = a.SHEETS;
  // Seed all 6 sheets with known max IDs and insert a custom column before ID in each.
  a.sheets[s.priprava].push(['P0004', '2026-12-30', 'Odpoledne', 'Plán', 'P']);
  a.sheets[s.problemy].push(['PR0007', '', '2026-12-30', 'BH3', 'Zápas', 'Otevřený']);
  a.sheets[s.nove].push(['Nový', 'Hodnocení', 'H0090', 'TR0001']);
  a.sheets[s.archiv].push(['Nový', 'Trénink', 'TR0042', '']);
  const pBefore = a.pull();
  const expected = { P: 'P0005', TR: 'TR0043', H: 'H0091', PR: 'PR0008' };
  for (const k of ['P', 'TR', 'H', 'PR']) assert.equal(pBefore.volnaId[k], expected[k]);

  for (const key of ['priprava', 'treninky', 'hodnoceni', 'problemy', 'nove', 'archiv']) {
    a.sheets[s[key]].forEach((row, i) => row.unshift(i ? 'pozn' : 'Vlastní_A'));
  }
  const p = a.pull();
  assert.ok(p.data.hodnoceni.length > 0);
  assert.ok(!p.data.hodnoceni.some(r => r.ID === p.volnaId.H), p.volnaId.H + ' je obsazené');
  for (const k of ['P', 'TR', 'H', 'PR']) assert.equal(p.volnaId[k], expected[k]);

  // Duplicate ID header in Hodnocení must stop pull rather than emitting H0001.
  a.sheets[s.hodnoceni][0].push('ID');
  const bad = a.post({ token: TOKEN, action: 'pull' });
  assert.equal(bad.ok, false);
  assert.match(bad.error, /ID/);
});

test('002cf0a A10: writeCanonicalData_ zvaliduje Katalog a ostatní hlavičky před zápisem i založením listu', () => {
  const a = makeGas();
  const p = a.pull();
  delete a.sheets[a.SHEETS.hodnoceni];
  a.sheets[a.SHEETS.katalog][0].push('Téma');
  const before = JSON.stringify(a.sheets);
  const changedProfil = p.data.profil.map((r, i) => i === 0 ? Object.assign({}, r, { Hodnota: 'ZMĚNA' }) : r);
  assert.throws(() => a.ctx.writeCanonicalData_(a.ss, { profil: changedProfil, hodnoceni: p.data.hodnoceni }), /Téma/);
  assert.equal(a.sheets[a.SHEETS.hodnoceni], undefined);
  assert.equal(JSON.stringify(a.sheets), before);
});

test('002cf0a C2: pushAtomic s malým počtem ID ale > 24 gzip chunky nezaloží chybějící list ani _SpinLab_Draft_ID', () => {
  const a = makeGas();
  const name = a.SHEETS.hodnoceni;
  delete a.sheets[name];
  const p = a.pull();
  const beforeSheets = JSON.stringify(a.sheets);
  const beforeProps = JSON.stringify([...a.sProps.entries()]);
  const ops = Array.from({ length: 6 }, (_, i) => ({
    table: 'hodnoceni', op: 'create', id: 'L-H-' + i,
    row: {
      ID: 'L-H-' + i, ID_tréninku: p.data.treninky[0].ID, Datum: '2026-12-31',
      Kód_tématu: 'BH3', Situace: 'Cvičení', Známka: '3',
      Pozorování: randomBytes(32000).toString('base64'),
    },
  }));
  const r = a.post({
    token: TOKEN, action: 'pushAtomic', batchOpId: 'c2-big-body',
    baseRevision: p.revision, expectedSheetHash: p.sheetHash, ops,
  });
  assert.equal(r.ok, false);
  assert.match(r.error, /menší části/);
  assert.equal(a.sheets[name], undefined);
  assert.equal(JSON.stringify(a.sheets), beforeSheets);
  assert.equal(JSON.stringify([...a.sProps.entries()]), beforeProps);
});

test('002cf0a C3: pushAtomic s duplicitním update nezaloží chybějící Hodnocení', () => {
  const a = makeGas();
  const name = a.SHEETS.hodnoceni;
  delete a.sheets[name];
  const p = a.pull();
  const before = JSON.stringify(a.sheets);
  const tr = p.data.treninky[0];
  const trHash = p.currentHashes['treninky:' + tr.ID];
  const r = a.post({
    token: TOKEN, action: 'pushAtomic', batchOpId: 'c3-dup',
    baseRevision: p.revision, expectedSheetHash: p.sheetHash,
    ops: [
      { table: 'hodnoceni', op: 'create', id: 'L-H-c3', row: { ID: 'L-H-c3', ID_tréninku: tr.ID, Datum: '2026-12-31', Kód_tématu: 'BH3', Situace: 'Cvičení', Známka: '3' } },
      { table: 'treninky', op: 'update', id: tr.ID, expectedRowHash: trHash, row: Object.assign({}, tr, { Minuty: '95' }) },
      { table: 'treninky', op: 'update', id: tr.ID, expectedRowHash: trHash, row: Object.assign({}, tr, { Minuty: '100' }) },
    ],
  });
  assert.equal(r.ok, false);
  assert.match(r.error, /Duplicitní/);
  assert.equal(a.sheets[name], undefined);
  assert.equal(JSON.stringify(a.sheets), before);
  assert.equal(a.sProps.get('SPINLAB_PENDING_ROWS'), undefined);
});

test('002cf0a C4: neatomický push s delete neexistujícího H9999 nezaloží chybějící Hodnocení', () => {
  const a = makeGas();
  const name = a.SHEETS.hodnoceni;
  delete a.sheets[name];
  const p = a.pull();
  const before = JSON.stringify(a.sheets);
  const r = a.post({
    token: TOKEN, action: 'push', batchOpId: 'c4-noop-del',
    baseRevision: p.revision, expectedSheetHash: p.sheetHash,
    ops: [{ table: 'hodnoceni', op: 'delete', id: 'H9999' }],
  });
  assert.ok(r.ok, r.error);
  assert.equal(a.sheets[name], undefined);
  assert.equal(JSON.stringify(a.sheets), before);
});
