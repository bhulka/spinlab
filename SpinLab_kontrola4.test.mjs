// SpinLab • čtvrtá kontrola • revize 2579ff1
// Ulož do kořene jako SpinLab_kontrola4.test.mjs. Node.js 24.
// node --test --test-timeout=10000 SpinLab_kontrola4.test.mjs
// Použitý model Apps Scriptu, sítě a DOM navazuje na třetí audit. Bez účtu a síťového provozu.
// Pro přesnou zkoušku migrace vlož starý apps-script/Code.gs z 386d3b5 vedle index.html jako Code_386d3b5.gs.
// Bez něj testy 10 a 11 používají adaptér, který napodobuje starý přenos bez podpory ops.
import { existsSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { createEmptyState, stateToSheetPayload } from './js/state.js';
import { syncWithSheet } from './js/sync.js';
import { parseTsvInbox,reconcileInbox } from './js/reconcile.js';
import { SAMPLE_DEC20_STEP1_TSV as dec, SAMPLE_DEC20_STEP2_FIX_TSV as fix } from './js/default-data.js';
const src = p => readFileSync(new URL(p,import.meta.url),'utf8');
const ready=()=>reconcileInbox(createEmptyState(true),parseTsvInbox(dec)).nextState;
const grade=s=>s.ratings.find(x=>x.id==='H0015')?.grade;
const online=(s,revision=1)=>{Object.assign(s.sync,{url:'https://test.invalid/',token:'mock',revision}); return s};
const matrix=tsv=>parseTsvInbox(tsv).map(x=>x.cells.slice(0,19));
const originalFetch=globalThis.fetch;
function simulate(t, initial=ready(), pending=[], server=src('apps-script/Code.gs')) {
  // Emulace rozhraní sešitu. Vzorce se nevyhodnocují. Veškerá logika čtení, zápisu a přenosu je z repozitáře.
  const data = {}, props=new Map([['SPINLAB_SECRET_TOKEN','mock']]);
  const ss={
    getSpreadsheetTimeZone:()=> 'Europe/Prague',getName:()=> 'LocalTest',
    getSheetByName:n=>data[n]?sheet(data[n]):null,
    insertSheet(n){data[n]=[];return sheet(data[n])}
  };
  function sheet(a){
    return {getLastRow:()=>a.length,getLastColumn:()=>Math.max(0,...a.map(x=>x.length)),deleteRow:r=>a.splice(r-1,1),
      getRange(r,c,h=1,w=1){
        return {getValues:()=>Array.from({length:h},(_,i)=>Array.from({length:w},(_,j)=>a[r-1+i]?.[c-1+j]??'')),
          setValues(values){assert.equal(values.length,h);values.forEach((v,i)=>{assert.equal(v.length,w);a[r-1+i]??=[]; v.forEach((x,j)=>a[r-1+i][c-1+j]=x)});return this},
          setValue(v){return this.setValues([[v]])},setNumberFormat(){return this},
          clearContent(){return this.setValues(Array.from({length:h},()=>Array(w).fill('')))}
        }
      }
    };
  }
  const ctx=vm.createContext({
    SpreadsheetApp:{getActiveSpreadsheet:()=>ss}, Utilities:{formatDate:()=> '2026-12-28 15:00'},
    PropertiesService:{getScriptProperties:()=>({getProperty:k=>props.get(k),setProperty:(k,v)=>props.set(k,v)})},
    LockService:{getScriptLock:()=>({tryLock:()=>true,releaseLock(){}})},
    ContentService:{MimeType:{JSON:'json'},createTextOutput:s=>({setMimeType:()=>s})}
  });
  vm.runInContext(server,ctx,{timeout:3000});
  const {SHEETS,HEADERS}=vm.runInContext('({SHEETS,HEADERS})',ctx);
  for (const [k,v] of Object.entries(HEADERS))data[SHEETS[k]]=[Array.from(v)];
  ctx.writeCanonicalData_(ss,stateToSheetPayload(initial));
  data[SHEETS.nove].push(...pending);
  const api={data,ctx,props,ss,log:[],reqs:[],events:[],before:null,inbox:data[SHEETS.nove],archive:data[SHEETS.archiv]};
  globalThis.fetch=async (url,options)=>{
    assert.equal(url,'https://test.invalid/');
    const req=JSON.parse(options.body);api.log.push(req.action);api.reqs.push(req);
    if(api.before)await api.before(req);
    const raw=ctx.doPost({postData:{contents:options.body}});
    api.events.push(JSON.parse(raw));return {text:async()=>raw};
  };
  t.after(()=>{globalThis.fetch=originalFetch});
  return api;
}
// Ovladač aplikace běží nad minimálním modelem DOM. Nepřidáváme žádné prvky do zdrojového kódu.
// Tento test nenahrazuje vizuální kontrolu v mobilním prohlížeči.
async function ui(t, initial=createEmptyState()){
  const handlers={}, elements={}, store=new Map([['spinlab_v2_state',JSON.stringify(initial)]]);
  const dom=id=>elements[id]??={innerHTML:'',textContent:'',open:false,dataset:{},scrollTop:0,showModal(){this.open=true},close(){this.open=false},querySelector(){return null},append(){},addEventListener(){}};
  const globals={
    navigator:{onLine:false},
    document:{documentElement:dom('doc'),body:dom('body'),getElementById:id=>id==='timer'&&!dom('modal').innerHTML.includes('id="timer"')?null:dom(id),
      addEventListener:(type,fn)=>handlers[type]=fn,querySelector:()=>dom('meta')},
    window:{location:{hash:''},scrollTo(){}},
    localStorage:{getItem:k=>store.get(k),setItem:(k,v)=>store.set(k,v)},
    setInterval(){},setTimeout(){},clearTimeout(){}
  };
  for (const [k,v] of Object.entries(globals)){
    const old=Object.getOwnPropertyDescriptor(globalThis,k);
    Object.defineProperty(globalThis,k,{value:v,configurable:true,writable:true});
    t.after(()=>{if(old)Object.defineProperty(globalThis,k,old);else delete globalThis[k]});
  }
  await import('./js/app.js?scenario='+encodeURIComponent(t.name));
  return {
    setValue:(id,v)=>{dom(id).value=v},
    click:a=>handlers.click({target:{closest:()=>({dataset:{a}})}}),
    input:(id,value,dataset={})=>handlers.input({target:{id,value,dataset}}),
    restore:obj=>handlers.change({target:{id:'restore',files:[{text:async()=>JSON.stringify(obj)}],dataset:{}}}),
    read:()=>JSON.parse(store.get('spinlab_v2_state')),
    modal:()=>dom('modal').innerHTML,
    toast:()=>dom('toast').textContent
  };
}

const tick=()=>new Promise(r=>setImmediate(r));
const rec=(arr,id)=>arr.find(x=>x.id===id);
const tr=(s,id='TR0007')=>rec(s.trainings,id);
const row=(a,name,id)=>a.data[name].find(r=>r[0]===id);
const rg=(a,id='H0015')=>row(a,'Hodnocení',id);
const rt=(a,id='TR0007')=>row(a,'Tréninky',id);
const pair=async()=>{
  const r=await syncWithSheet(online(createEmptyState(),0));
  assert.equal(r.conflict,false,'První načtení');return r.state;
};
async function hold(t){
  const a=simulate(t); const s=await pair();a.inbox.push(...matrix(fix));
  const result=await syncWithSheet(s);
  assert.equal(result.pendingReviews.length,1);assert.equal(grade(result.state),3);
  return [a,result.state];
}

const countTr=a=>a.data['Tréninky'].slice(1).filter(r=>!!r[0]).length;
const save90=u=>['new','mins:90','saveentry'].forEach(u.click);
const clickWait=async(u,cmd)=>{u.click(cmd);await tick()};
const restore=async(u,backup)=>{await u.restore(backup);if(u.modal().includes('yesrestore'))u.click('yesrestore');await tick()};
const backup=s=>{const x=structuredClone(s);x.sync.token='';return x};
const sync=async u=>{u.click('settings');await clickWait(u,'sync')};
const queueFix2=()=>{const r=matrix(fix)[0];r[2]='H0014';r[10]='Cvičení';r[11]='5';r[13]='V drilu se podařilo.';return r};
function loseReply(action){
  const wrapped=globalThis.fetch;
  globalThis.fetch=async(...args)=>{
    const res=await wrapped(...args);
    if(JSON.parse(args[1].body).action===action){
      globalThis.fetch=wrapped;
      return {text:async()=>{throw Error('ztracená odpověď')}};
    }
    return res;
  };
  return ()=>{globalThis.fetch=wrapped};
}

const visible=a=>a.data['Tréninky'].slice(1).filter(x=>x[0]).map(x=>[x[0],x[1],x[2],+x[6]]);
const merge=async u=>{await sync(u);if(u.modal().includes('safemerge'))await clickWait(u,'safemerge')};
function enter(u,rating=false){
  u.click('new');u.input('ld','2026-12-20');u.input('lpart','Odpoledne');u.input('lm','90');
  if(rating){u.click('addtopic:FH3');u.input('','3',{r:0,k:'grade'})}
  u.click('saveentry');
}
function second(u){u.click('new');u.input('ld','2026-12-21');u.click('mins:60');u.click('saveentry')}
async function pilot(t){const a=simulate(t,createEmptyState(true));return [a,await ui(t,await pair())]}
test('01 • Telefon offline + dopoledne Gemini. Po dvou cyklech jsou na obou stranách dva tréninky s vlastními známkami',async t=>{
  const [a,u]=await pilot(t);enter(u,true);
  a.inbox.push(...matrix(dec).slice(0,3));await sync(u);await sync(u);const x=await pair();
  const day=x.trainings.filter(x=>x.date==='2026-12-20');
  assert.equal(day.length,2,JSON.stringify(visible(a)));
  assert.equal(new Set(day.map(x=>x.id)).size,2);assert.ok(day.every(x=>/^TR\d{4}$/.test(x.id)));
  const details=day.map(tr=>[tr.partOfDay,tr.minutes,x.ratings.filter(h=>h.trainingId===tr.id).map(h=>[h.topicCode,h.grade]).sort()]).sort();
  assert.deepEqual(details,[['Dopoledne',120,[['BH3',4],['PR1',3]]],['Odpoledne',90,[['FH3',3]]]]);
  assert.equal(a.archive.length-1,3);assert.equal(a.inbox.length,1);assert.equal(u.read().sync.dirty,false);
});
test('02 • Ruční změna jiného řádku nemusí blokovat schválení známky',async t=>{
  const [a,s]=await hold(t),u=await ui(t,s);rg(a,'H0012')[6]=5;
  u.click('reviews');await clickWait(u,'approve:0');await sync(u);const x=await pair();
  assert.equal(rec(x.ratings,'H0012').grade,5);assert.equal(grade(x),2);assert.equal(a.inbox.length,1);
  const op=a.reqs.filter(r=>r.action==='commit_inbox').at(-1);assert.deepEqual(op.ops.map(o=>o.id),['H0015']);
});
test('03 • Ruční změna cíle mezi načtením a odesláním vyvolá konflikt, nedojde ani k dílčímu přepisu',async t=>{
  const a=simulate(t);const s=await pair();tr(s).minutes=99;rec(s.ratings,'H0015').grade=1;s.sync.dirty=true;
  a.before=req=>{if(req.action==='push')rg(a)[6]=5};
  const r=await syncWithSheet(s);assert.ok(r.conflict);assert.equal(+rt(a)[6],120);assert.equal(+rg(a)[6],5);
});
test('04 • Ztracená odpověď a opakování beze změny zachovají jednu kopii',async t=>{
  const [a,u]=await pilot(t);enter(u,true);
  const reset=loseReply('push');await sync(u);reset();assert.equal(countTr(a),7);
  await merge(u);await sync(u);assert.equal(countTr(a),7);
  const fresh=await pair();assert.equal(fresh.ratings.length,12);assert.equal(u.read().sync.dirty,false);
});
test('05 • Po ztracené odpovědi přibude v mobilu další zápis. První trénink se nesmí vytvořit podruhé',async t=>{
  const [a,u]=await pilot(t);enter(u);
  const reset=loseReply('push');await sync(u);reset();assert.equal(countTr(a),7);
  second(u);await merge(u);await sync(u);
  const days=visible(a).filter(r=>r[1]>='2026-12-20');
  assert.deepEqual(days.map(r=>r[1]).sort(),['2026-12-20','2026-12-21'],JSON.stringify(days));
});
for(const [id,title] of [['06','Vrácení po přidělení serverového ID'],['07','Obnova zálohy pořízené před synchronizací']]){
  test(id+' • '+title+' nezdvojí již odeslaný trénink',async t=>{
    const [a,u]=await pilot(t);enter(u,true);const old=backup(u.read());
    await sync(u);assert.equal(countTr(a),7);u.click('settings');
    if(id==='07')await restore(u,old);else if(u.modal().includes('undosync'))u.click('undosync');
    await merge(u);await sync(u);assert.equal(countTr(a),7);assert.equal((await pair()).ratings.length,12);
  });
}
test('08 • Úprava 120 → 105 → 110 → 105 během jedné minuty je nová operace',async t=>{
  const a=simulate(t);let s=await pair();
  for(const n of [105,110,105]){
    tr(s).minutes=n;tr(s).updatedAt='2026-12-29 08:15';s.sync.dirty=true;
    const r=await syncWithSheet(s);s=r.state;assert.equal(r.conflict,false);
    assert.equal(+rt(a)[6],n,'Trénink má '+rt(a)[6]+' min, server označil požadavek za opakovaný = '+Boolean(a.events.at(-1).idempotent));
    assert.equal(tr(s).minutes,n);
  }
});
test('09 • Selhání druhého listu po zápisu tréninku a následný pokus zachovají jedinou jednotku i vazbu',async t=>{
  const [a,u]=await pilot(t);enter(u,true);
  const get=a.ss.getSheetByName;let failed=false;
  a.ss.getSheetByName=name=>{
    const sheet=get(name);if(name!=='Hodnocení'||!sheet)return sheet;
    const range=sheet.getRange;sheet.getRange=(...args)=>{
      const target=range(...args),write=target.setValues;
      target.setValues=function(values){if(!failed){failed=true;throw Error('Pokusný výpadek při zápisu hodnocení')}return write.call(this,values)};
      return target;
    };return sheet;
  };
  await sync(u);assert.ok(failed,'Po změně způsobu zápisu uprav bod vložení chyby.');a.ss.getSheetByName=get;
  await merge(u);await sync(u);
  assert.equal(countTr(a),7,'Po opakování jsou v historii '+JSON.stringify(visible(a).slice(6)));
  const x=await pair();assert.equal(x.ratings.length,12);assert.equal(x.ratings.at(-1).trainingId,x.trainings[0].id);
});
function older(t){
  const init=createEmptyState(true);
  if(existsSync(new URL('Code_386d3b5.gs',import.meta.url)))return simulate(t,init,[],src('Code_386d3b5.gs'));
  const a=simulate(t,init);const model=globalThis.fetch;
  globalThis.fetch=async (url,opt)=>{
    const req=JSON.parse(opt.body);delete req.ops;delete req.batchOpId;
    const r=await model(url,{...opt,body:JSON.stringify(req)});const result=JSON.parse(await r.text());
    delete result.freshData;delete result.idMap;delete result.capabilities;delete result.coachEnabled;delete result.coachModel;
    if(req.action==='pull'||req.action==='ping')result.version=2;
    return {text:async()=>JSON.stringify(result)};
  };return a;
}
test('10 • Aktualizovaný telefon a starý Apps Script. Zápis musí být uložen nebo zůstat neodeslaný.',async t=>{
  const a=older(t),u=await ui(t,online(createEmptyState(),0));
  await sync(u);if(u.read().trainings.length===0){assert.ok(!a.log.includes('push'));return}
  enter(u);await sync(u);const after=u.read();await sync(u);
  assert.ok(countTr(a)===7||(u.read().sync.dirty&&u.read().trainings.length===7),
    `Po 1. Sync mobil ${after.trainings.length}, dirty=${after.sync.dirty}. Po 2. Sync mobil ${u.read().trainings.length}, sešit ${countTr(a)}.`);
});
test('11 • Starý Apps Script nesmí vyřídit frontu bez uložení nové jednotky do historie',async t=>{
  const a=older(t);a.inbox.push(...matrix(dec).slice(0,3));
  const u=await ui(t,online(createEmptyState(),0));await sync(u);await sync(u);
  assert.ok((rt(a)&&rg(a,'H0012')&&rg(a,'H0013'))||a.inbox.length===4,
    `Historie ${countTr(a)}, ve frontě ${a.inbox.length-1}, archiv ${a.archive.length-1}, v telefonu ${u.read().trainings.length}.`);
});

async function manualConflict(t){
  const init=createEmptyState(true);const af={...tr(ready(),'TR0008'),id:'TR0007',minutes:90,source:'Aplikace'};
  init.trainings.push(af);const a=simulate(t,init);const u=await ui(t,await pair());
  a.inbox.push(...matrix(dec).slice(0,3));await sync(u);
  const reviewIndex=u.read().sync.pendingReviews.findIndex(x=>x.id==='TR0007');
  assert.ok(reviewIndex>=0);await clickWait(u,'approve:'+reviewIndex);
  assert.equal(rt(a,'TR0007')[2],'Odpoledne');assert.equal(rt(a,'TR0008')?.[2],'Dopoledne');
  return [a,u];
}
test('12 • Po kolizi v hlavním listu navazují ručně schválené známky na přečíslované dopoledne',async t=>{
  const [a,u]=await manualConflict(t);
  for(const id of ['H0012','H0013']){
    const i=u.read().sync.pendingReviews.findIndex(x=>x.id===id);
    if(i>=0)await clickWait(u,'approve:'+i);
  }
  await sync(u);assert.deepEqual(['H0012','H0013'].map(id=>rg(a,id)?.[1]),['TR0008','TR0008']);
});
test('13 • Pokud mezi schválením tréninku a jeho známek přijde další Sync, přečíslování se neztratí',async t=>{
  const [a,u]=await manualConflict(t);u.click('close');await sync(u);
  const refs=['H0012','H0013'].map(id=>rg(a,id)?.[1]||u.read().sync.pendingReviews.find(x=>x.id===id)?.proposed?.trainingId);
  assert.deepEqual(refs,['TR0008','TR0008'],'Odkazy po novém Sync '+refs+' v hlavním listu '+['H0012','H0013'].map(id=>rg(a,id)?.[1]));
});
test('14 • Úprava poznámky musí zůstat uložená i při chybě v délce stejného tréninku',async t=>{
  const a=simulate(t);const s=await pair();rt(a)[6]=1500;
  tr(s).notes='Druhý bekhend do sítě';s.sync.dirty=true;
  const r=await syncWithSheet(s);if(r.conflict)return;
  const x=await syncWithSheet(r.state);
  assert.ok(x.conflict||tr(x.state)?.notes==='Druhý bekhend do sítě',
    `Po dvou cyklech místní poznámka zmizela. Telefon označil odeslání za dokončené = ${!r.state.sync.dirty}`);
});
test('15 • Ruční změna v cílovém řádku druhé opravy během rozhodování nesmí být přepsána.',async t=>{
  const a=simulate(t);const first=await pair();a.inbox.push(...matrix(fix),queueFix2());
  const s=(await syncWithSheet(first)).state;assert.deepEqual(s.sync.pendingReviews.map(r=>r.id),['H0015','H0014']);
  const u=await ui(t,s);u.click('reviews');rg(a,'H0014')[6]=1;
  await clickWait(u,'reject:0');assert.equal(+rg(a,'H0014')[6],1);
  const still=u.read().sync.pendingReviews[0];
  if(still?.id==='H0014'&&still.diffs?.some(d=>String(d.before)==='4'))await clickWait(u,'approve:0');
  assert.equal(+rg(a,'H0014')[6],1,'Původní náhled 4 → 5 přepsal novou ruční hodnotu 1.');
});
// Hlasová odpověď je předem daná. Testujeme tok dat od návrhu k zápisu. Žádné skutečné audio ani API.
async function suggest(u,rows){
  const f=globalThis.fetch;
  globalThis.fetch=async (url,options)=>{
    if(JSON.parse(options.body).action!=='coach')return f(url,options);
    return {text:async()=>JSON.stringify({ok:true,reply:'Návrh',rows})};
  };
  u.click('coach');u.setValue('coach_input','Vyhodnoť trénink');await clickWait(u,'coachsend');
  globalThis.fetch=f;assert.match(u.modal(),/coachapply/);await clickWait(u,'coachapply');
}
const coachFix={Akce:'Oprava',Typ:'Hodnocení',ID:'H0015',ID_vazby:'TR0008',Datum:'2026-12-20',Kód_tématu:'BH3',Situace:'Zápas',Známka:'2'};
test('16 • Návrh trenéra potvrzený před další synchronizací se uloží k zápasu, cvičení zůstane beze změny',async t=>{
  const a=simulate(t),u=await ui(t,await pair());await suggest(u,[coachFix]);
  assert.equal(grade(u.read()),3);assert.equal(u.read().sync.pendingReviews.length,1);
  await clickWait(u,'approve:0');await sync(u);
  assert.deepEqual([+rg(a)[6],+rg(a,'H0014')[6],a.inbox.length-1],[2,4,0]);
});
test('17 • Nerozhodnutá místní oprava z hlasového trenéra musí přežít načtení sešitu',async t=>{
  const a=simulate(t),u=await ui(t,await pair());await suggest(u,[coachFix]);
  assert.equal(u.read().sync.pendingReviews[0].id,'H0015');u.click('close');await sync(u);
  assert.equal(+rg(a)[6],3);
  assert.ok(u.read().sync.pendingReviews.some(x=>x.id==='H0015'),'Nerozhodnutý návrh zmizel po načtení prázdné vzdálené fronty.');
});
test('18 • Bezchybná dávka trenéra z aplikace se po přenosu objeví jen jednou',async t=>{
  const [a,u]=await pilot(t);
  const rows=matrix(dec).slice(0,3).map(r=>Object.fromEntries(a.inbox[0].map((key,i)=>[key,r[i]||''])));
  await suggest(u,rows);await sync(u);await sync(u);
  const x=await pair();assert.equal(x.trainings.length,7);assert.equal(x.ratings.length,13);
  assert.equal(rec(x.ratings,'H0012').trainingId,'TR0007');assert.equal(tr(x).minutes,120);
});
test('19 • Při pomalém přenosu přibude v mobilu druhý trénink. Oba se uloží přesně jednou.',async t=>{
  const [a,u]=await pilot(t);enter(u,true);
  const started=Promise.withResolvers(),wait=Promise.withResolvers();
  a.before=async req=>{if(req.action==='push'){started.resolve();await wait.promise}};
  u.click('sync');await started.promise;second(u);
  wait.resolve();await tick();a.before=null;await merge(u);await sync(u);
  assert.deepEqual(visible(a).slice(6).map(r=>[r[1],r[3]]).sort(),[['2026-12-20',90],['2026-12-21',60]]);
  const x=await pair();assert.equal(x.ratings.length,12);assert.equal(x.ratings.at(-1).trainingId,x.trainings.find(t=>t.date==='2026-12-20').id);
});
test('20 • Dva různé místní tréninky před připojením. Po dalším Sync už bez zápisu.',async t=>{
  const [a,u]=await pilot(t);enter(u,true);u.click('new');u.input('ld','2026-12-20');u.input('lpart','Dopoledne');
  u.click('mins:60');u.click('addtopic:BH3');u.input('','4',{r:0,k:'grade'});u.click('saveentry');
  await sync(u);a.log.length=0;await sync(u);
  assert.deepEqual(a.log,['pull']);const x=await pair();
  const day=x.trainings.filter(tr=>tr.date==='2026-12-20');assert.equal(day.length,2);
  assert.deepEqual(day.map(r=>[r.partOfDay,r.minutes,x.ratings.find(h=>h.trainingId===r.id)?.topicCode]).sort(),
    [['Dopoledne',60,'BH3'],['Odpoledne',90,'FH3']]);
});

import { coachRowsToInboxFormat } from './js/coach.js';
// Regrese nejnovější úpravy 2579ff1. Posíláme výsledek ze skutečného Code.gs do zpracování v telefonu.
function fromCoach(a,s,rows){
  const cleaned=a.ctx.sanitizeCoachRows_(rows);
  const rec=reconcileInbox(s,coachRowsToInboxFormat(cleaned));
  return {cleaned,rec};
}
test('21 • V plánu se pokyn pro sparinga zachová v poznámce i při vyplněné původní poznámce',t=>{
  const s=ready(),a=simulate(t,s);
  const {cleaned,rec}=fromCoach(a,s,[{Akce:'Nový',Typ:'Plán',ID:'P0002',Datum:'2026-12-30',Část_dne:'Dopoledne',Minuty:'10',Kód_tématu:'FH3',ID_bloků:'T1-05',Poznámka:'Bez zásobníku.',Pro_sparinga:'Začni do FH, potom volná dohra.',Zápasy:'Ano',Známka:'4'}]);
  assert.equal(cleaned[0].Pro_sparinga,'');assert.equal(cleaned[0].Známka,'');assert.equal(cleaned[0].Zápasy,'');
  assert.equal(rec.autoAccepted.length,1);const p=rec.nextState.prepared.find(p=>p.id==='P0002');
  assert.match(p.sparringHint,/Bez zásobníku/);assert.match(p.sparringHint,/Začni do FH, potom volná dohra/);
});
test('22 • Podíl 50 % zůstane u tréninku a nepropíše se do hodnocení ani problému',t=>{
  const s=createEmptyState(true),a=simulate(t,s);
  const rows=matrix(dec).map(r=>Object.fromEntries(a.inbox[0].map((k,i)=>[k,r[i]||''])));
  for(const x of rows)if(x.Typ!=='Trénink')Object.assign(x,{Pro_sparinga:'50%',Minuty:'120',Zápasy:'Ano',Část_dne:'Ráno'});
  const {cleaned,rec}=fromCoach(a,s,rows);
  for(const x of cleaned)if(x.Typ!=='Trénink')assert.deepEqual([x.Pro_sparinga,x.Minuty,x.Zápasy,x.Část_dne],['','','','']);
  assert.equal(rec.autoAccepted.length,7);assert.equal(tr(rec.nextState).share,50);assert.equal(tr(rec.nextState,'TR0008').share,40);
  assert.equal(grade(rec.nextState),3);assert.equal(rec.nextState.problems.find(p=>p.id==='PR0003').firstTrainingId,'TR0008');
});
test('23 • Text místo procent u tréninku nevytvoří falešný podíl a hodnota nad 100 % nejde přímo do historie',t=>{
  const s=createEmptyState(true),a=simulate(t,s);
  const base={Akce:'Nový',Typ:'Trénink',ID:'TR0007',Datum:'2026-12-20',Část_dne:'Dopoledne',Minuty:'90'};
  const x=fromCoach(a,s,[{...base,Pro_sparinga:'blokovat'}]);assert.equal(x.cleaned[0].Pro_sparinga,'');assert.equal(tr(x.rec.nextState).share,'');
  const y=fromCoach(a,s,[{...base,Pro_sparinga:'120%'}]);assert.equal(y.rec.autoAccepted.length,0);assert.equal(y.rec.needsReview.length,1);
});
