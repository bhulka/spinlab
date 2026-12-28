// SpinLab 7af377c • nezávislé regresní testy. Vlož vedle index.html a spusť node --test SpinLab_audit.test.mjs.
// Bez závislostí, účtu a síťového provozu. Ověřeno v Node 24. Chybný stav má za následek červený test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync, existsSync } from 'node:fs';
import { createEmptyState, stateToSheetPayload, sheetPayloadToState } from './js/state.js';
import { syncWithSheet,commitReviewToSheet } from './js/sync.js';
import { parseTsvInbox,applyReviewDecision,reconcileInbox } from './js/reconcile.js';
import { SAMPLE_DEC20_STEP1_TSV as dec, SAMPLE_DEC20_STEP2_FIX_TSV as fix } from './js/default-data.js';
import { getMoves } from './js/diagrams.js';
const src = p => readFileSync(new URL(p,import.meta.url),'utf8');
const ready=()=>reconcileInbox(createEmptyState(true),parseTsvInbox(dec)).nextState;
const grade=s=>s.ratings.find(x=>x.id==='H0015')?.grade;
const online=(s,revision=1)=>{Object.assign(s.sync,{url:'https://test.invalid/',token:'mock',revision}); return s};
const matrix=tsv=>parseTsvInbox(tsv).map(x=>x.cells.slice(0,19));
const originalFetch=globalThis.fetch;
function simulate(t, initial=ready(), pending=[]) {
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
  vm.runInContext(src('apps-script/Code.gs'),ctx,{timeout:3000});
  const {SHEETS,HEADERS}=vm.runInContext('({SHEETS,HEADERS})',ctx);
  for (const [k,v] of Object.entries(HEADERS))data[SHEETS[k]]=[Array.from(v)];
  ctx.writeCanonicalData_(ss,stateToSheetPayload(initial));
  data[SHEETS.nove].push(...pending);
  const api={data,ctx,props,ss,log:[],events:[],before:null,inbox:data[SHEETS.nove],archive:data[SHEETS.archiv]};
  globalThis.fetch=async (url,options)=>{
    assert.equal(url,'https://test.invalid/');
    const req=JSON.parse(options.body);api.log.push(req.action);
    if(api.before)await api.before(req);
    const raw=ctx.doPost({postData:{contents:options.body}});
    api.events.push(JSON.parse(raw));return {text:async()=>raw};
  };
  t.after(()=>{globalThis.fetch=originalFetch});
  return api;
}
test('Kontrola modelu • dvě jednotky, archiv a oprava jednoho hodnocení', async t=>{
  const a=simulate(t,createEmptyState(true),matrix(dec));
  const first=await syncWithSheet(online(createEmptyState()));
  assert.equal(first.autoAccepted.length,7);assert.equal(a.archive.length,8);assert.equal(a.inbox.length,1);
  a.inbox.push(...matrix(fix));
  const review=await syncWithSheet(first.state);
  assert.equal(review.pendingReviews.length,1);assert.equal(grade(review.state),3);
  const {nextState,archiveEntry}=applyReviewDecision(review.state,review.pendingReviews[0],'approve');
  const result=await commitReviewToSheet(nextState,archiveEntry);
  assert.equal(result.synced,true);assert.equal(a.inbox.length,1);
  const s=(await syncWithSheet(result.state)).state;
  assert.equal(grade(s),2);assert.equal(s.ratings.find(r=>r.id==='H0012').grade,4);
});
test('Ruční změna v sešitu se při čistém mobilu převezme',async t=>{
  const a=simulate(t);a.data['Hodnocení'].find(x=>x[0]==='H0015')[6]=2;
  const res=await syncWithSheet(online(ready()));assert.equal(grade(res.state),2);
});
test('Ruční změna známky v sešitu přežije nesouvisející úpravu v mobilu nebo dojde ke konfliktu',async t=>{
  const a=simulate(t);const s=online(ready());
  a.data['Hodnocení'].find(x=>x[0]==='H0015')[6]=2;
  s.trainings.find(x=>x.id==='TR0007').minutes=110;s.sync.dirty=true;
  const res=await syncWithSheet(s);
  assert.equal(+a.data['Hodnocení'].find(x=>x[0]==='H0015')[6],2,'Sešit ztratil ruční opravu. Pořadí volání '+a.log);
  if(!res.conflict)assert.equal(grade(res.state),2);
});
test('Při prvním připojení mobil s jedním záznamem nesmaže existujících osm tréninků',async t=>{
  const a=simulate(t);const s=online(createEmptyState(),0);s.sync.dirty=true;
  s.trainings=[{id:'TR0009',date:'2026-12-28',name:'Dnes',minutes:90}];await syncWithSheet(s);
  assert.equal(a.data['Tréninky'].filter(x=>/^TR000[1-8]$/.test(x[0])).length,8,'Původní záznamy v sešitu po prvním spojení');
});
test('Konflikt při potvrzení dávky zůstane viditelný',async t=>{
  const a=simulate(t,createEmptyState(true),matrix(dec));
  a.before=req=>{if(req.action==='commit_inbox')a.ctx.bumpRevision_()};
  const res=await syncWithSheet(online(createEmptyState(true)));
  assert.equal(a.events.at(-1).conflict,true);
  assert.ok(res.conflict && !res.autoAccepted?.length,'Server hlásil konflikt, klient přesto přijal '+res.autoAccepted?.length+' řádků');
});
test('Úprava minut ve vstupním řádku mezi čtením a potvrzením se nesmí ztratit',async t=>{
  const a=simulate(t,createEmptyState(true),matrix(dec));
  a.before=req=>{if(req.action==='commit_inbox')a.inbox.find(x=>x[2]==='TR0007')[6]='105'};
  const res=await syncWithSheet(online(createEmptyState(true)));
  const actual=a.data['Tréninky'].find(x=>x[0]==='TR0007')?.[6];
  assert.ok(res.conflict||a.inbox.some(x=>x[2]==='TR0007')||+actual===105,'Historie '+actual+' min, archiv '+a.archive.find(x=>x[2]==='TR0007')?.[6]+' min');
});
test('Odlišné ID mezi čtením a potvrzením nesmí zapsat původní trénink do historie',async t=>{
  const a=simulate(t,createEmptyState(true),matrix(dec).slice(0,1));
  a.before=req=>{if(req.action==='commit_inbox')a.inbox[1][2]='TR0098'};
  await syncWithSheet(online(createEmptyState(true)));
  assert.equal(a.data['Tréninky'].some(x=>x[0]==='TR0007'),false,'Zapsáno i přes přeskočený řádek '+a.events.at(-1).skippedRows);
});
test('Při ztrátě spojení v průběhu přenosu lze přenos opakovat bez duplikace',async t=>{
  const a=simulate(t,createEmptyState(true),matrix(dec));const s=online(createEmptyState(true));
  a.before=req=>{if(req.action==='commit_inbox')throw Error('offline')};
  await assert.rejects(syncWithSheet(s),/offline/);assert.equal(s.trainings.length,6);a.before=null;
  const again=await syncWithSheet(s);assert.equal(again.state.trainings.length,8);
  assert.equal(a.archive.length,8);
});
test('Podíl 1 % zůstane po přenosu 1 %',async t=>{
  simulate(t);const s=online(ready());s.trainings.find(r=>r.id==='TR0007').share=1;s.sync.dirty=true;
  assert.equal((await syncWithSheet(s)).state.trainings.find(r=>r.id==='TR0007').share,1);
});
test('Nová instalace offline má v seznamu všechny importované moduly',()=>{
 const cache=vm.runInNewContext(src('sw.js')+'\nAPP_ASSETS',{self:{addEventListener(){}}});
 const deps=new Set([...src('js/app.js').matchAll(/from ['"]\.\/([^'"]+\.js)['"]/g)].map(m=>'./js/'+m[1]));
 assert.deepEqual([...deps].filter(x=>!cache.includes(x)),[]);
});

// Ovladač aplikace běží nad minimálním modelem DOM. Nepřidáváme žádné prvky do zdrojového kódu.
// Tento test nenahrazuje vizuální kontrolu v mobilním prohlížeči.
async function ui(t, initial=createEmptyState()){
  const handlers={}, elements={}, store=new Map([['spinlab_v2_state',JSON.stringify(initial)]]);
  const dom=id=>elements[id]??={innerHTML:'',textContent:'',open:false,dataset:{},scrollTop:0,showModal(){this.open=true},close(){this.open=false},querySelector(){return null},append(){},addEventListener(){}};
  const globals={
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
    click:a=>handlers.click({target:{closest:()=>({dataset:{a}})}}),
    input:(id,value,dataset={})=>handlers.input({target:{id,value,dataset}}),
    restore:obj=>handlers.change({target:{id:'restore',files:[{text:async()=>JSON.stringify(obj)}],dataset:{}}}),
    read:()=>JSON.parse(store.get('spinlab_v2_state')),
    modal:()=>dom('modal').innerHTML,
    toast:()=>dom('toast').textContent
  };
}
test('Rychlý zápis bez témat má tři stisky',async t=>{
  const u=await ui(t);
  ['new','mins:90','saveentry'].forEach(u.click);
  assert.equal(u.read().trainings[0].minutes,90);
  assert.equal(u.read().ratings.length,0);
});
test('Náš modelový zápis • 90 minut, půlka pro sparinga, tři oddělené známky',async t=>{
  const u=await ui(t);
  ['new','mins:90','addtopic:FH3','addtopic:BH3','split:1'].forEach(u.click);
  u.input('ls','50');
  ['3','4','2'].forEach((value,i)=>u.input('',value,{r:i,k:'grade'}));
  u.click('saveentry');
  const log=u.read(); assert.equal(log.trainings[0].share,50);assert.equal(log.trainings[0].matches,'Ano');
  assert.deepEqual(log.ratings.map(r=>[r.topicCode,r.context,r.grade]),[['FH3','',3],['BH3','Cvičení',4],['BH3','Zápas',2]]);
});
test('Zahájení T1 bez pokusů a výběru témat nesmí vykázat témata jako odcvičená',async t=>{
  const u=await ui(t);
  ['start:T1','end','finish','mins:30','saveentry'].forEach(u.click);
  const x=u.read();
  assert.equal(x.trainings[0]?.minutes,30);
  assert.deepEqual(x.ratings.map(r=>r.topicCode),[]);
});
test('Cvičení zadané pouze názvem 2× FH, 2× BH nesmí dostat nesouvisející nákres BH3',async t=>{
  const u=await ui(t);
  u.click('newblock');u.input('eb_name','2× FH, 2× BH');u.click('saveblock');
  const x=u.read().blocks.find(b=>b.id==='V-01');
  assert.equal(x.name,'2× FH, 2× BH');
  const hits=getMoves(x).filter(m=>+m[2]===1).map(m=>+m[0]);
  assert.ok(!hits.length||hits.join(',')==='2,2,0,0','Údery hráče zleva 0=BH, 2=FH. Vykresleno '+hits+' / téma '+x.topicCode);
});
test('Po odstranění tréninku nesmí v problému zbýt neplatný odkaz',async t=>{
  const u=await ui(t,ready());u.click('yesdelete:TR0008');
  const x=u.read();const dangling=x.problems.filter(p=>p.firstTrainingId&&!x.trainings.some(a=>a.id===p.firstTrainingId));
  assert.deepEqual(dangling.map(p=>[p.id,p.firstTrainingId]),[]);
});
test('Obnova zálohy původního prototypu zachová trénink',async t=>{
  const u=await ui(t);
  const old={version:1,theme:'light',current:'T1',custom:[],marks:[],done:[],active:null,logs:[{id:'xx1',date:'2026-12-20',minutes:90,share:50,matches:'Ano',name:'Původní deník',notes:'',partner:'',ratings:[],played:[],counts:[]}]};
  await u.restore(old);assert.match(u.modal(),/1 trénink/);u.click('yesrestore');
  assert.equal(u.read().trainings.length,1);
});
test('Vyčištění lokální historie nesmí zrušit tréninky v tabulce při následném uložení nového tréninku',async t=>{
  const a=simulate(t);const s=ready();const u=await ui(t,s);
  u.click('yesclearhistory');u.click('new');u.click('mins:90');u.click('saveentry');
  const local=online(u.read());await syncWithSheet(local);
  assert.ok(a.data['Tréninky'].some(x=>x[0]==='TR0008'),'Dřívější TR0008 zmizel');
});
test('Obnova a přenos • vlastní sestava má být dostupná i v čisté instalaci po načtení z Tabulky',()=>{
  const state=createEmptyState();state.customPlans=[{id:'myplan',name:'Moje sestava',list:[{id:'T1-02',minutes:11}]}];
  const clean=sheetPayloadToState(stateToSheetPayload(state),createEmptyState());
  assert.deepEqual(clean.customPlans,state.customPlans);
});
test('Pět tréninků, 41 bloků, 27 témat, obrázky pro oba tréninky mimo stůl',async()=>{
  const {FIGURES}=await import('./js/default-data.js');
  const {getPlanById}=await import('./js/ui-views.js');
  const s=createEmptyState();
  assert.equal(s.blocks.length,41);assert.equal(s.topics.length,27);
  for(const name of ['T1','T2','T3'])assert.equal(getPlanById(s,name).list.reduce((v,b)=>v+b.minutes,0),90);
  const off=s.blocks.filter(b=>['A','B'].includes(b.plan));
  assert.equal(off.length,15);
  for(const b of off)assert.ok(FIGURES[b.id]);
  for(const name of ['A','B'])assert.ok(existsSync(new URL('./assets/poster'+name+'.png',import.meta.url)));
});

test('Současnou zálohu v2 lze obnovit včetně vlastního plánu a vazeb',async t=>{
  const u=await ui(t);
  const x=ready();x.customPlans=[{id:'myplan',name:'Moje sestava',list:[{id:'T1-02',minutes:11}]}];
  await u.restore(x);u.click('yesrestore');const y=u.read();
  assert.equal(grade(y),3);assert.equal(y.trainings.length,8);assert.equal(y.problems.length,3);assert.deepEqual(y.customPlans,x.customPlans);
});
test('Ruční hodnocení mimo stupnici v hlavním listu se nesmí bez upozornění přenést',async t=>{
  const a=simulate(t);a.data['Hodnocení'].find(x=>x[0]==='H0015')[6]=7;
  const r=await syncWithSheet(online(ready()));
  assert.ok(r.conflict||r.pendingReviews?.length||grade(r.state)!==7,'Neplatná známka 7 se dostala do místního deníku');
});
test('Při načítání sešit nepřepíše trénink právě uložený v aplikaci',async t=>{
  const a=simulate(t,createEmptyState());
  let started,proceed;const entered=new Promise(resolve=>started=resolve);const gate=new Promise(resolve=>proceed=resolve);
  a.before=async req=>{if(req.action==='pull'){started();await gate}};
  const u=await ui(t,online(createEmptyState()));
  u.click('sync');await entered;
  u.click('new');u.click('mins:90');u.click('saveentry');
  const before=u.read().trainings.length;
  proceed();await new Promise(r=>setImmediate(r));
  assert.equal(before,1,'Je-li zápis během přenosu nově zablokován, uprav kontrolu vstupu.');
  assert.equal(u.read().trainings.length,1,'Po návratu odpovědi na čtení zmizel nově uložený trénink');
});
test('Odlišná nenulová revize brání přepsání tabulky',async t=>{
 const a=simulate(t);a.ctx.bumpRevision_();const s=online(ready());s.sync.dirty=true;
 assert.equal((await syncWithSheet(s)).conflict,true);
});
test('Při aktivaci offline verze se nesmaže cizí mezipaměť stejného hostitele',async()=>{
  const listeners={},deleted=[];
  const ctx=vm.createContext({self:{addEventListener:(k,fn)=>listeners[k]=fn,clients:{claim(){}}},caches:{keys:async()=>['jina-aplikace-v1'],delete:async k=>deleted.push(k)}});
  vm.runInContext(src('sw.js'),ctx);
  let p;listeners.activate({waitUntil(value){p=value}});await p;
  assert.deepEqual(deleted,[]);
});
test('Kontrola rozsahu grafiky • postup od celé výměny k prvnímu úderu',async()=>{
 const {renderGraphic}=await import('./js/diagrams.js');
 const block=createEmptyState().blocks.find(b=>b.id==='T1-02');
 assert.equal((renderGraphic(block,-1).match(/<circle/g)||[]).length,4);
 assert.equal((renderGraphic(block,0).match(/<circle/g)||[]).length,1);
});

test('Ruční schválení po automatické archivaci jiného řádku musí najít posunutou opravu',async t=>{
  const extra=['Nový','Trénink','TR0009','','2026-12-22','Večer','60'];
  while(extra.length<19)extra.push('');
  const a=simulate(t,ready(),[extra,...matrix(fix)]);
  const first=await syncWithSheet(online(ready()));
  assert.equal(first.autoAccepted.length,1);assert.equal(first.pendingReviews.length,1);
  const review=first.pendingReviews[0];
  const {nextState,archiveEntry}=applyReviewDecision(first.state,review,'approve');
  const ack=await commitReviewToSheet(nextState,archiveEntry);
  assert.ok(!ack.synced||a.inbox.length===1,'Klient potvrdil přenos, ale oprava H0015 zůstala v Nové_záznamy. Přeskočeno '+a.events.at(-1).skippedRows);
});
test('Přijetí ručně vložené opravy označí místní stav za změněný',async t=>{
  const u=await ui(t,ready());u.click('paste');u.click('sample2');u.click('runpaste');
  assert.equal(u.read().sync.pendingReviews.length,1);
  u.click('approve:0');await new Promise(r=>setImmediate(r));
  assert.equal(grade(u.read()),2);assert.equal(u.read().sync.dirty,true);
});
test('Změna stejného pole ve dvou místech nesmí tiše vybrat jednu hodnotu',async t=>{
  const a=simulate(t);const s=online(ready());a.data['Hodnocení'].find(x=>x[0]==='H0015')[6]=2;
  s.ratings.find(x=>x.id==='H0015').grade=4;s.sync.dirty=true;
  const r=await syncWithSheet(s);
  assert.ok(r.conflict||r.pendingReviews?.length,'3 → 2 v sešitu, 3 → 4 v telefonu, výsledkem je '+grade(r.state)+' bez dotazu');
});
test('T1-05 • předpis končí zatlačením trávou, další rotace není vynucena',()=>{
 const hits=getMoves(createEmptyState().blocks.find(b=>b.id==='T1-05'));
 assert.equal(hits.length,2);assert.match(hits[1][3],/není předepsaný/);
});

test('Ručně zadané vlastní schéma FH FH BH BH se při přenosu zachová',async t=>{
  simulate(t,createEmptyState());
  const s=online(createEmptyState());s.sync.dirty=true;
  const route=[2,2,0,0].flatMap(side=>[[1,side,0,'Sparing'],[side,1,1,'Hráč']]);
  s.blocks.push({id:'V-01',plan:'VLASTNI',name:'2× FH, 2× BH',minutes:10,topicCode:'',route,custom:true,active:true});
  await syncWithSheet(s);
  const remote=(await syncWithSheet(online(createEmptyState()))).state;
  assert.deepEqual(getMoves(remote.blocks.find(b=>b.id==='V-01')),route);
});
