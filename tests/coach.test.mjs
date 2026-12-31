import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import {
  buildCoachContext,
  coachRowsToInboxFormat,
  computeMergedVolnaId,
  previewCoachProposal,
} from './legacy-rows.mjs';
import { createEmptyState, stateToSheetPayload } from '../js/state.js';
import { INBOX_HEADERS, parseTsvInbox, reconcileInbox } from '../js/reconcile.js';
import { SAMPLE_DEC20_STEP1_TSV as dec } from '../js/default-data.js';

const src = p => readFileSync(new URL(p, import.meta.url), 'utf8');
const ready = () => reconcileInbox(createEmptyState(true), parseTsvInbox(dec)).nextState;
const online = (s, revision = 1) => {
  Object.assign(s.sync, { url: 'https://test.invalid/', token: 'mock', revision });
  return s;
};
const originalFetch = globalThis.fetch;

function simulateCoachServer(t, { initial = ready(), apiKey = 'AIzaTestSecretKey123', geminiReply = null, httpCode = 200 } = {}) {
  const data = {};
  const props = new Map([['SPINLAB_SECRET_TOKEN', 'mock']]);
  if (apiKey) props.set('SPINLAB_GEMINI_API_KEY', apiKey);

  const ss = {
    getSpreadsheetTimeZone: () => 'Europe/Prague',
    getName: () => 'CoachTestSheet',
    getId: () => 'sheet-coach-1',
    getSheetByName: n => (data[n] ? sheet(data[n]) : null),
    insertSheet(n) { data[n] = []; return sheet(data[n]); },
  };
  function sheet(a) {
    return {
      getLastRow: () => a.length,
      getLastColumn: () => Math.max(0, ...a.map(x => x.length)),
      deleteRow: r => a.splice(r - 1, 1),
      getRange(r, c, h = 1, w = 1) {
        return {
          getValues: () => Array.from({ length: h }, (_, i) => Array.from({ length: w }, (_, j) => a[r - 1 + i]?.[c - 1 + j] ?? '')),
          setValues(values) {
            values.forEach((v, i) => { a[r - 1 + i] ??= []; v.forEach((x, j) => { a[r - 1 + i][c - 1 + j] = x; }); });
            return this;
          },
          setValue(v) { return this.setValues([[v]]); },
          setNumberFormat() { return this; },
          clearContent() { return this.setValues(Array.from({ length: h }, () => Array(w).fill(''))); },
        };
      },
    };
  }

  const fetched = [];
  const ctx = vm.createContext({
    SpreadsheetApp: { getActiveSpreadsheet: () => ss },
    Utilities: { formatDate: () => '2026-12-28 23:55' },
    PropertiesService: { getScriptProperties: () => ({ getProperty: k => props.get(k), setProperty: (k, v) => props.set(k, v) }) },
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock() {} }) },
    ContentService: { MimeType: { JSON: 'json' }, createTextOutput: s => ({ setMimeType: () => s }) },
    UrlFetchApp: {
      fetch(url, opts) {
        fetched.push({ url, opts, body: JSON.parse(opts.payload) });
        const payload = geminiReply ?? {
          transcript: 'Dnes odpoledne jsem hrál 90 minut, druhý bekhend v zápase za dvě.',
          reply: 'Díky za hlášení. Navrhuji zapsat dnešní odpolední trénink TR0009 (90 min) a hodnocení H0016 pro BH3 v zápase se známkou 2.',
          followUpQuestion: 'Chceš k tomu rovnou navrhnout příští trénink na druhý bekhend?',
          rows: [
            { Akce: 'Nový', Typ: 'Trénink', ID: 'TR0009', Datum: '2026-12-28', Část_dne: 'Odpoledne', Minuty: '90', Zápasy: 'Ano', Poznámka: 'Odpolední trénink se zápasy.' },
            { Akce: 'Nový', Typ: 'Hodnocení', ID: 'H0016', ID_vazby: 'TR0009', Datum: '2026-12-28', Kód_tématu: 'BH3', Situace: 'Zápas', Známka: '2', Poznámka: 'Druhý bekhend v zápase za dvě.' },
          ],
        };
        const responseObj = httpCode >= 200 && httpCode < 300
          ? { candidates: [{ content: { parts: [{ text: JSON.stringify(payload) }] } }] }
          : { error: { message: 'API error' } };
        return {
          getResponseCode: () => httpCode,
          getContentText: () => JSON.stringify(responseObj),
        };
      },
    },
  });

  vm.runInContext(src('../apps-script/Code.gs'), ctx, { timeout: 3000 });
  const { SHEETS, HEADERS } = vm.runInContext('({SHEETS,HEADERS})', ctx);
  for (const [k, v] of Object.entries(HEADERS)) data[SHEETS[k]] = [Array.from(v)];
  ctx.writeCanonicalData_(ss, stateToSheetPayload(initial));

  const api = { data, ctx, props, ss, fetched, log: [] };
  globalThis.fetch = async (url, options) => {
    const req = JSON.parse(options.body);
    api.log.push(req.action);
    const raw = ctx.doPost({ postData: { contents: options.body } });
    return { text: async () => raw };
  };
  t.after(() => { globalThis.fetch = originalFetch; });
  return api;
}

async function ui(t, initial = createEmptyState(), userAgent = "") {
  const handlers = {};
  const elements = {};
  const store = new Map([['spinlab_v2_state', JSON.stringify(initial)]]);
  const dom = id => elements[id] ??= {
    innerHTML: '', textContent: '', value: '', open: false, dataset: {}, scrollTop: 0, scrollHeight: 0,
    showModal() { this.open = true; }, close() { this.open = false; }, querySelector() { return null; }, append() {}, addEventListener() {},
  };
  const globals = {
    navigator: { onLine: false, userAgent },
    document: {
      documentElement: dom('doc'),
      body: dom('body'),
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
    t.after(() => { if (old) Object.defineProperty(globalThis, k, old); else delete globalThis[k]; });
  }
  await import('../js/app.js?coach_scenario=' + encodeURIComponent(t.name));
  return {
    click: a => handlers.click({ target: { closest: () => ({ dataset: { a } }) } }),
    input: (id, value) => handlers.input({ target: { id, value, dataset: {} } }),
    fill: (id, value) => { dom(id).value=value; },
    home: () => dom("root").innerHTML,
    read: () => JSON.parse(store.get('spinlab_v2_state')),
    modal: () => dom('modal').innerHTML,
    bar: () => dom('bar').innerHTML,
    toast: () => dom('toast').textContent,
  };
}

// Exercise the separate spreadsheet service locally, without a client in the PWA.
async function askCoach(state, options) {
  assert.equal(state.sync.url, 'https://test.invalid/');
  const res = await fetch(state.sync.url, {body:JSON.stringify({
    ...options, action:'coach', token:state.sync.token, context:buildCoachContext(state)
  })});
  const body = JSON.parse(await res.text());
  if (!body.ok) throw Object.assign(new Error(body.error), {coachMissingKey:body.coachMissingKey});
  return body;
}

test('buildCoachContext grounds coach with exact profile, active problems, stats, 27 topics, 41 blocks, and next IDs', () => {
  const s = ready();
  const ctx = buildCoachContext(s);
  assert.equal(ctx.topics.length, 27);
  assert.equal(ctx.blocks.length, 41);
  assert.equal(ctx.activeProblems.length, 3);
  assert.equal(ctx.volnaId.TR, 'TR0009');
  assert.equal(ctx.volnaId.H, 'H0016');
  assert.equal(ctx.volnaId.PR, 'PR0004');
  assert.equal(ctx.volnaId.P, 'P0002');
  assert.ok(ctx.profile.some(p => p.value.includes('Hellfire X OX')));
  const bh3 = ctx.topicStats.find(x => x.code === 'BH3');
  assert.equal(bh3.avgDrill, 4);
  assert.equal(bh3.avgMatch, 3);
  const tr8 = ctx.recentTrainings.find(x => x.id === 'TR0008');
  assert.ok(tr8.ratings.some(r => r.id === 'H0015' && r.grade === 3));
});

test('computeMergedVolnaId takes max across local records and remote volnaId floor', () => {
  const s = ready();
  s.sync.volnaId = { max: { P: 5, TR: 12, H: 3, PR: 1 } };
  const v = computeMergedVolnaId(s);
  assert.equal(v.P, 'P0006');
  assert.equal(v.TR, 'TR0013');
  assert.equal(v.H, 'H0016');
  assert.equal(v.PR, 'PR0004');
});

test('previewCoachProposal dry-runs clean rows vs poloautomat-held edits without mutating state', () => {
  const s = ready();
  const beforeLen = s.trainings.length;
  const rows = [
    { Akce: 'Nový', Typ: 'Trénink', ID: 'TR0009', Datum: '2026-12-28', Část_dne: 'Večer', Minuty: '60', Zápasy: 'Ne', Poznámka: 'Večerní blok' },
    { Akce: 'Oprava', Typ: 'Hodnocení', ID: 'H0015', ID_vazby: 'TR0008', Datum: '2026-12-20', Kód_tématu: 'BH3', Situace: 'Zápas', Známka: '2', Poznámka: 'Oprava známky' },
    { Akce: 'Oprava', Typ: 'Problém', ID: 'PR0003', Stav_problému: 'Vyřešený', Poznámka: 'Pokus o uzavření' },
  ];
  const prev = previewCoachProposal(s, rows);
  assert.equal(s.trainings.length, beforeLen, 'dry-run must NOT mutate caller state');
  assert.equal(prev.autoAccepted.length, 1);
  assert.equal(prev.autoAccepted[0].id, 'TR0009');
  assert.equal(prev.needsReview.length, 2);
  assert.deepEqual(prev.needsReview.map(x => x.id).sort(), ['H0015', 'PR0003']);
  assert.ok(coachRowsToInboxFormat(rows).every(r => r.fromTsv === true));
});

test('coachRowsToInboxFormat and Code.gs sanitizeCoachRows_ rescue text put into Pro_sparinga on Plán rows', () => {
  const s = ready();
  const dirtyRows = [
    {
      Akce: 'Nový',
      Typ: 'Plán',
      ID: 'P0002',
      ID_vazby: 'PR0003',
      Datum: '2026-12-30',
      Část_dne: 'Odpoledne',
      Minuty: '15',
      Pro_sparinga: 'Podání spodní rotací do FH, po zatlačení trávou volná dohra.',
      Zápasy: 'Ne',
      Kód_tématu: 'FH3',
      ID_bloků: 'T1-05',
      Poznámka: '',
    },
  ];
  const prev = previewCoachProposal(s, dirtyRows);
  assert.equal(prev.needsReview.length, 0, JSON.stringify(prev.needsReview));
  assert.equal(prev.autoAccepted.length, 1);
  const p2 = prev.nextState.prepared.find(x => x.id === 'P0002');
  assert.ok(p2.sparringHint.includes('Podání spodní rotací do FH'));
});

test('Code.gs coach endpoint enforces secret API key privacy, sends x-goog-api-key header, and handles audio + schema', async t => {
  const api = simulateCoachServer(t);
  const s = online(ready());
  const pingRaw = JSON.parse(api.ctx.doPost({ postData: { contents: JSON.stringify({ token: 'mock', action: 'ping' }) } }));
  assert.equal(pingRaw.coachEnabled, true);
  assert.equal(pingRaw.coachModel, 'gemini-3.5-flash-lite');
  assert.ok(!JSON.stringify(pingRaw).includes('AIzaTestSecretKey123'), 'API key must NEVER leak in ping');

  const res = await askCoach(s, {
    message: '',
    audio: { mimeType: 'audio/webm;codecs=opus', data: 'UklGRg==' },
    history: [{ role: 'user', text: 'Ahoj' }],
  });
  assert.equal(api.fetched.length, 1);
  const call = api.fetched[0];
  assert.ok(!call.url.includes('AIzaTestSecretKey123'), 'API key must NOT be in URL');
  assert.equal(call.opts.headers['x-goog-api-key'], 'AIzaTestSecretKey123');
  assert.equal(call.body.generationConfig.responseMimeType, 'application/json');
  assert.ok(call.body.systemInstruction.parts[0].text.includes('Hellfire X OX'));
  assert.ok(call.body.systemInstruction.parts[0].text.includes('TR0009'));
  const userTurn = call.body.contents.at(-1);
  assert.equal(userTurn.parts[0].inlineData.mimeType, 'audio/webm');
  assert.equal(res.transcript, 'Dnes odpoledne jsem hrál 90 minut, druhý bekhend v zápase za dvě.');
  assert.equal(res.rows.length, 2);
});

test('Code.gs coach endpoint reports missing Gemini API key cleanly', async t => {
  simulateCoachServer(t, { apiKey: '' });
  const s = online(ready());
  await assert.rejects(
    askCoach(s, { message: 'Navrhni trénink' }),
    err => err.coachMissingKey === true && /Nastavit Gemini API klíč/.test(err.message)
  );
});

test('Code.gs coach endpoint automatically retries 503 overload and falls back to live Flash model', async t => {
  const api = simulateCoachServer(t);
  let calls = 0;
  api.ctx.UrlFetchApp.fetch = (url, opts) => {
    calls++;
    if (url.includes('/v1beta/models?pageSize=')) {
      return {
        getResponseCode: () => 200,
        getContentText: () => JSON.stringify({
          models: [
            { name: 'models/gemini-3.5-flash-lite', supportedGenerationMethods: ['generateContent'] },
            { name: 'models/gemini-3.5-flash', supportedGenerationMethods: ['generateContent'] },
          ],
        }),
      };
    }
    if (url.includes('gemini-3.5-flash-lite')) {
      return { getResponseCode: () => 503, getContentText: () => JSON.stringify({ error: { message: 'High demand' } }) };
    }
    return {
      getResponseCode: () => 200,
      getContentText: () => JSON.stringify({
        candidates: [{ content: { parts: [{ text: JSON.stringify({ reply: 'Záložní model odpověděl.', rows: [] }) }] } }],
      }),
    };
  };
  const res = await askCoach(online(ready()), { message: 'Ahoj trenére' });
  assert.equal(res.model, 'gemini-3.5-flash');
  assert.equal(res.reply, 'Záložní model odpověděl.');
  assert.ok(calls >= 4, 'Should retry primary model, query live models, and succeed on fallback');
});

test('Ruční import přidá trénink a opravu uložené známky nechá ke kontrole', async t => {
  const rows = [
        { Akce: 'Nový', Typ: 'Trénink', ID: 'TR0009', Datum: '2026-12-28', Část_dne: 'Večer', Minuty: '75', Zápasy: 'Ano', Poznámka: 'Večerní blok' },
        { Akce: 'Oprava', Typ: 'Hodnocení', ID: 'H0015', ID_vazby: 'TR0008', Datum: '2026-12-20', Kód_tématu: 'BH3', Situace: 'Zápas', Známka: '2', Poznámka: 'Úprava na 2' },
      ];
  const u = await ui(t,online(ready()));
  u.click('paste');
  u.fill('source',rows.map(r=>INBOX_HEADERS.map(k=>r[k]??'').join('\t')).join('\n'));
  u.click('runpaste');
  const after = u.read();
  assert.ok(after.trainings.some(x => x.id === 'TR0009' && x.minutes === 75));
  assert.equal(after.ratings.find(x => x.id === 'H0015').grade, 3);
  assert.equal(after.sync.pendingReviews.length, 1);
  assert.match(u.modal(), /Ke kontrole/);
});
const androidUA = 'Mozilla/5.0 (Linux; Android 13; SM-G780G) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36';
const intent = 'intent://chatgpt.com/#Intent;scheme=https;package=com.openai.chatgpt;S.browser_fallback_url=https%3A%2F%2Fchatgpt.com%2F;end';

function verifyLink(html,expected) {
  const links = html.match(/<a class="chatgpt [^>]+>/g) ?? [];
  assert.equal(links.length,1);
  assert.equal(links[0].match(/href="([^"]+)"/)[1],expected);
  assert.match(links[0],/referrerpolicy="no-referrer"/);
  assert.match(links[0],/aria-label="Otevřít ChatGPT"/);
  assert.doesNotMatch(links[0],/data-a=|onclick|token|mock|SECRET/i);
  assert.doesNotMatch(html,/data-a="coach|coach_input|Gemini|aistudio/i);
}

test('Android – mikrofon, domovská stránka i nastavení míří jen do ChatGPT', async t=>{
  const state=online(ready());
  Object.assign(state.sync,{coachEnabled:true, coachModel:'Gemini',token:'SECRET',dirty:true});
  const u=await ui(t,state,androidUA);
  verifyLink(u.bar(),intent);
  verifyLink(u.home(),intent);
  assert.match(u.bar(),/round green/);
  assert.match(u.home(),/neodeslané změny/);
  u.click('settings');
  verifyLink(u.modal(),intent);
  assert.match(u.modal(),/vlnky/);
  assert.equal(u.read().sync.token,'SECRET');
  assert.equal('coachEnabled' in u.read().sync,false);
  assert.equal('coachModel' in u.read().sync,false);
});
test('Bez tabulky zůstává ChatGPT přístupný a popis respektuje místní režim',async t=>{
  const u=await ui(t,createEmptyState(),androidUA);
  verifyLink(u.bar(),intent);
  verifyLink(u.home(),intent);
  assert.match(u.home(),/jen v tomto zařízení/);
  assert.match(u.home(),/Připojit Google Tabulku/);
});
test('Mimo Android odkaz otevře web ChatGPT bezpečně v nové kartě',async t=>{
  const u=await ui(t,ready(),'Firefox/130');
  verifyLink(u.bar(),'https://chatgpt.com/');
  verifyLink(u.home(),'https://chatgpt.com/');
  assert.match(u.bar(),/target="_blank"/);
  assert.match(u.bar(),/rel="noopener noreferrer"/);
});
test('Zastaralé akce nedokážou otevřít trenéra, poslat požadavek či měnit deník',async t=>{
  const calls=t.mock.method(globalThis,'fetch',async()=>{throw Error('Network disabled')});
  const media=t.mock.fn();
  const u=await ui(t,online(ready()),androidUA);
  navigator.mediaDevices={getUserMedia:media};
  const before=u.read();
  for(const a of ['coach','coachquick:test','coachsend','coachrec','coachdict','coachapply','coachretry','coachvoice','coachspeak:0','coachclear']) u.click(a);
  assert.equal(u.modal(),'');
  assert.equal(calls.mock.callCount(),0);
  assert.equal(media.mock.callCount(),0);
  assert.deepEqual(u.read(),before);
});
test('Distribuce PWA neobsahuje záznam hlasu, službu trenéra ani starý offline modul',()=>{
  const shell=src('../sw.js');
  assert.doesNotMatch(shell,/coach\.js|spinlab-v2-cache-12/);
  assert.doesNotMatch(src('../manifest.webmanifest'),/Gemini/);
  const files=Array.from(shell.matchAll(/'\.\/(js\/[^']+\.js)'/g),m=>m[1]);
  assert.ok(files.includes('js/app.js'));
  for(const path of files) assert.doesNotMatch(src('../'+path),/getUserMedia|MediaRecorder|SpeechRecognition|askCoach|action:\s*['"]coach['"]|generativelanguage\.googleapis|coach\.js|renderCoachModal/);
});
test('Dříve uložený návrh přežije otevření nové verze a čeká na schválení',async t=>{
  const state=online(ready());
  const rows=coachRowsToInboxFormat([{Akce:'Oprava',Typ:'Hodnocení',ID:'H0015',ID_vazby:'TR0008',Datum:'2026-12-20',Kód_tématu:'BH3',Situace:'Zápas',Známka:'2'}]);
  state.sync.pendingReviews=reconcileInbox(state,rows).needsReview;
  assert.equal(state.sync.pendingReviews.length,1);
  const u=await ui(t,state,androidUA);
  u.click('reviews');
  assert.match(u.modal(),/H0015/);
  assert.equal(u.read().sync.pendingReviews.length,1);
  assert.equal(u.read().ratings.find(x=>x.id==='H0015').grade,3);
  assert.doesNotMatch(u.modal(),/Gemini/);
});

test('Nové cvičení z problému se uloží až při potvrzení a přidá se k původním doporučením',async t=>{
  const s=ready(), pr=s.problems[0], u=await ui(t,s);
  u.click('newblockfromprob:'+pr.id);
  assert.match(u.modal(),/přiřadí k problému/);
  u.click('close');
  assert.equal(u.read().blocks.length,s.blocks.length);
  u.click('newblockfromprob:'+pr.id);
  u.input('eb_name','Přesné umístění');
  u.click('saveblock');
  const saved=u.read(), b=saved.blocks.find(b=>b.name==='Přesné umístění');
  assert.equal(b.topicCode,pr.topicCode);
  assert.deepEqual(saved.problems.find(p=>p.id===pr.id).drills,[...pr.drills,b.id]);
  assert.ok(saved.sync.dirty);
  u.click('newprepfromprob:'+pr.id);
  assert.match(u.modal(),/Přesné umístění/);
});
test('Cvičení z detailu tréninku je ve výběru a nemění historii',async t=>{
  const s=ready(), tr=s.trainings[0], u=await ui(t,s);
  u.click('log:'+tr.id);
  assert.match(u.modal(),/Vytvořit cvičení/);
  u.click('newblockfromtr:'+tr.id);
  u.input('eb_name','Vyzkoušená kombinace');
  u.click('saveblock');
  const state=u.read(),b=state.blocks.find(b=>b.name==='Vyzkoušená kombinace');
  assert.ok(b.active && b.custom && b.hint.includes(tr.date));
  assert.equal(state.trainings.length,s.trainings.length);
  assert.deepEqual(state.problems.map(p=>p.drills),s.problems.map(p=>p.drills));
});
