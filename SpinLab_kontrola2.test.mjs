// SpinLab • druhé kolo nezávislých testů • výchozí revize 374e89b.
// Vývojář uloží tento text vedle index.html pod jménem SpinLab_kontrola2.test.mjs.
// Z kořene projektu v Node 24 spustí node --test SpinLab_kontrola2.test.mjs
// Testovací data jsou pouze v paměti. Bez přístupu k účtu Google. Používá zjednodušený model DOM a Sheets.
// Očekávání v testech chrání původní data. Selhání ukáže konkrétní odchylku od očekávání.
import {mergeStatesThreeWay} from './js/sync.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { createEmptyState, stateToSheetPayload } from './js/state.js';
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
const dirty=s=>{s.sync.dirty=true;return s};
const pair=async()=>{
  const r=await syncWithSheet(online(createEmptyState(),0));
  assert.equal(r.conflict,false,'První načtení');return r.state;
};
const setMinutes=s=>{tr(s).minutes=110;dirty(s)};
async function hold(t){
  const a=simulate(t); const s=await pair();a.inbox.push(...matrix(fix));
  const result=await syncWithSheet(s);
  assert.equal(result.pendingReviews.length,1);assert.equal(grade(result.state),3);
  return [a,result.state];
}
test('01 • Další čtení bez změn nic nezapisuje a ponechá obě jednotky z 20. 12.',async t=>{
  const a=simulate(t);let s=await pair();a.log.length=0;
  for(let i=0;i<3;i++){const res=await syncWithSheet(s); assert.equal(res.conflict,false);s=res.state}
  assert.deepEqual(a.log,['pull','pull','pull']);
  assert.deepEqual(s.trainings.filter(x=>x.date==='2026-12-20').map(x=>x.id),['TR0008','TR0007']);
  assert.equal(s.ratings.length,15);
});
test('02 • Nezávislé změny ve stejném řádku Tréninky přežijí i nové načtení',async t=>{
  const a=simulate(t),s=await pair();setMinutes(s);rt(a)[10]='ruční poznámka v sešitu';
  const r=await syncWithSheet(s);assert.equal(r.conflict,false);
  const x=await pair();assert.equal(tr(x).minutes,110);assert.equal(tr(x).notes,'ruční poznámka v sešitu');
});
test('03 • Podíly 0, 1, 25, 50, 75, 99 a 100 % v nové instalaci odpovídají telefonu',async t=>{
  simulate(t);const s=await pair();const pct=[0,1,25,50,75,99,100];
  const ids=pct.map((n,i)=>{s.trainings[i].share=n;return s.trainings[i].id});
  assert.equal((await syncWithSheet(dirty(s))).conflict,false);
  const x=await pair();assert.deepEqual(ids.map(id=>tr(x,id).share),pct);
});
test('04 • Změna v Hodnocení těsně před běžným push je chráněná',async t=>{
  const a=simulate(t);const s=await pair();setMinutes(s);
  a.before=req=>{if(req.action==='push')rg(a)[6]=2};
  const r=await syncWithSheet(s);assert.ok(r.conflict||grade(r.state)===2);
  assert.equal(+rg(a)[6],2);
});
test('05 • Při automatickém převzetí hlasové dávky přežije ruční úprava staršího tréninku',async t=>{
  const a=simulate(t,createEmptyState(true));const s=await pair();a.inbox.push(...matrix(dec));
  a.before=req=>{if(req.action==='commit_inbox')rt(a,'TR0006')[6]=95};
  const r=await syncWithSheet(s);
  assert.equal(+rt(a,'TR0006')[6],95,`Ruční změna 100 → 95 min. Výsledek ${rt(a,'TR0006')[6]}, konflikt ${r.conflict}, převzato ${r.autoAccepted.length}`);
});
for (const [id,choice] of [['06','approve'],['07','reject']]) {
  test(id+' • Čekající H0015 a souběžná změna H0012 v sešitu • '+choice,async t=>{
    const [a,s]=await hold(t);rg(a,'H0012')[6]=5;
    const {nextState,archiveEntry}=applyReviewDecision(s,s.sync.pendingReviews[0],choice);
    const r=await commitReviewToSheet(nextState,archiveEntry);
    assert.equal(+rg(a,'H0012')[6],5,`Ruční změna H0012 ze 4 na 5 se ztratila. Uloženo ${r.synced}, H0015 nyní ${rg(a)[6]}`);
    if(r.synced)assert.equal(+rg(a)[6],choice==='approve'?2:3);
  });
}
test('08 • Po úpravě návrhu v Nové_záznamy se stará verze nesmí schválit',async t=>{
  const [a,s]=await hold(t);a.inbox[1][11]='1';
  const {nextState,archiveEntry}=applyReviewDecision(s,s.sync.pendingReviews[0],'approve');
  const r=await commitReviewToSheet(nextState,archiveEntry);
  assert.ok(r.conflict&&!r.synced);assert.equal(+rg(a)[6],3);assert.equal(a.inbox.length,2);
});
test('09 • Oprava známky s konfliktem nesmí projít oklikou přes další Sync',async t=>{
  const [a,s]=await hold(t);const u=await ui(t,s);a.inbox[1][11]='1';
  u.click('approve:0');await tick();assert.ok(a.events.at(-1).conflict);assert.equal(+rg(a)[6],3);
  u.click('sync');await tick();
  assert.equal(+rg(a)[6],3,'Původní návrh na 2 server odmítl. Další Sync ho nesmí přesto poslat jako místní změnu.');
});
test('10 • Ručně zadaná chybná známka se při jiné změně neztratí před vyřešením',async t=>{
  const a=simulate(t),s=await pair();rg(a)[6]=7;setMinutes(s);
  const r=await syncWithSheet(s);assert.ok(r.conflict||r.pendingReviews.length);
  assert.equal(String(rg(a)[6]),'7','Aplikace má dát prostor k opravě původní buňky před jejím přepsáním.');
});
test('11 • Ruční odstranění tréninku při ponechaných vazbách vyžaduje kontrolu',async t=>{
  const a=simulate(t),s=await pair();
  const tab=a.data['Tréninky'];tab.splice(tab.indexOf(rt(a,'TR0008')),1);
  const r=await syncWithSheet(s);
  const lost=r.state.ratings.filter(h=>!tr(r.state,h.trainingId)).map(h=>h.id);
  assert.ok(r.conflict||r.pendingReviews.length||!lost.length,'Osiřelá hodnocení bez upozornění '+lost);
});
test('12 • Chybějící archiv nesmí dovolit, aby zmizel jediný původní hlasový zápis',async t=>{
  const a=simulate(t,createEmptyState(true));const s=await pair();a.inbox.push(...matrix(dec));delete a.data['Archiv_zápisů'];
  try{await syncWithSheet(s)}catch{}
  const saved=[...a.inbox.slice(1),...(a.data['Archiv_zápisů']||[]).slice(1)];
  assert.ok(matrix(dec).every(r=>saved.some(x=>x[2]===r[2])),'Zdrojové řádky nejsou ani ve frontě, ani v archivu.');
});

test('13 • Konflikt dvou známek lze vyřešit volbou Mobil bez dalších změn',async t=>{
  const a=simulate(t),s=await pair();rec(s.ratings,'H0015').grade=1;dirty(s);rg(a)[6]=2;
  const u=await ui(t,s);u.click('sync');await tick();assert.match(u.modal(),/Konflikt polí/);
  u.click('fc:0:local');u.click('applyfc');await tick();assert.equal(+rg(a)[6],1);assert.equal(grade(u.read()),1);
});
test('14 • Volba jedné známky nesmí přepsat změny vzniklé, když byl otevřen dialog',async t=>{
  const a=simulate(t),s=await pair();rec(s.ratings,'H0015').grade=1;dirty(s);rg(a)[6]=2;
  const u=await ui(t,s);u.click('sync');await tick();assert.match(u.modal(),/Konflikt polí/);
  rt(a)[6]=103;u.click('fc:0:local');u.click('applyfc');await tick();
  assert.equal(+rt(a)[6],103,'Během rozhodování se změnily minuty u jiného tréninku.');
});
test('15 • Volba smazání hodnocení při souběžné editaci má být respektována',async t=>{
  const a=simulate(t),s=await pair();s.ratings=s.ratings.filter(h=>h.id!=='H0015');dirty(s);rg(a)[6]=2;
  const u=await ui(t,s);u.click('sync');await tick();assert.match(u.modal(),/Konflikt polí/);
  u.click('fc:0:local');u.click('applyfc');await tick();
  assert.equal(!!rg(a),false,'Po výběru Mobil (smazáno) zůstal řádek H0015 v sešitu.');
});
test('16 • Automatické sloučení změn při rozdílné revizi nevytvoří druhou kopii tréninku',async t=>{
  const a=simulate(t),s=await pair();setMinutes(s);rt(a)[10]='Změna na druhé straně';a.ctx.bumpRevision_();
  const u=await ui(t,s);u.click('sync');await tick();assert.doesNotMatch(u.modal(),/Zkusit sloučit/);
  assert.equal(Number(rt(a)[6]),110);assert.equal(rt(a)[10],'Změna na druhé straně');
  const same=a.data['Tréninky'].filter(x=>x[1]==='2026-12-20'&&x[2]==='Dopoledne');
  assert.equal(same.length,1,'Jedno dopoledne uloženo jako '+same.map(x=>x[0]+' '+x[6]+' min'));
});
test('17 • Přidání nového tréninku zachová vlastní sloupec u správného ID',async t=>{
  const a=simulate(t),s=await pair();const table=a.data['Tréninky'];
  const col=table[0].length;table[0][col]='Moje značka';rt(a,'TR0008')[col]='Jen odpoledne';
  s.trainings.unshift({...tr(s),id:'TR0009',date:'2026-12-27'});const r=await syncWithSheet(dirty(s));
  if(!r.conflict)assert.equal(rt(a,'TR0008')[col],'Jen odpoledne','Značku má '+table.find(x=>x[col]==='Jen odpoledne')?.[0]);
});
test('18 • Při prvním spojení nově přidělené ID nekoliduje s dalším místním tréninkem',async t=>{
  const a=simulate(t);const s=online(createEmptyState(),0);const basis=tr(ready());
  s.trainings=[{...basis,id:'TR0009',date:'2026-12-28'},{...basis,id:'TR0008',date:'2026-12-25'}];
  const r=await syncWithSheet(dirty(s));if(r.conflict)return;
  const ids=a.data['Tréninky'].slice(1).map(x=>x[0]).filter(Boolean);
  assert.equal(new Set(ids).size,10,'Výsledný seznam ID '+ids);
});
test('19 • Při přidělení nových ID zůstane příprava navázaná na svůj trénink a problém',()=>{
  const remote=ready(),s=createEmptyState();const basis=tr(remote,'TR0008');
  s.prepared=[{...remote.prepared[0],name:'Moje příprava',trainingId:'TR0008',problemId:'PR0003',status:'Odehraný'}];
  s.trainings=[{...basis,prepId:'P0001',name:'Moje jednotka',date:'2026-12-26'}];
  s.problems=[{...rec(remote.problems,'PR0003'),finding:'Můj problém',createdDate:'2026-12-26'}];
  s.ratings=[{...rec(remote.ratings,'H0015'),date:'2026-12-26',grade:5}];
  const r=mergeStatesThreeWay(s,remote,{unionOnly:true});if(r.fieldConflicts.length)return;
  const x=r.mergedState,p=x.prepared.find(p=>p.name==='Moje příprava'),m=x.trainings.find(t=>t.name==='Moje jednotka');
  const pr=x.problems.find(p=>p.finding==='Můj problém'),h=x.ratings.find(h=>h.date==='2026-12-26');
  assert.deepEqual([m.prepId,pr.firstTrainingId,h.trainingId],[p.id,m.id,m.id]);
  assert.deepEqual([p.trainingId,p.problemId],[m.id,pr.id]);
});
test('20 • Poškozená záloha se správnou verzí nesmí vyprázdnit lokální historii',async t=>{
  const u=await ui(t,ready());await u.restore({version:2,trainings:'poškozený obsah',ratings:[]});
  if(u.modal().includes('yesrestore'))u.click('yesrestore');
  assert.equal(u.read().trainings.length,8,'Verze 2 bez pole tréninků byla přijata.');
});
test('21 • Obnova starší lokální zálohy bez souhlasu nesmaže novější záznamy v sešitu',async t=>{
  const a=simulate(t,createEmptyState(true));const first=await pair();
  const old=structuredClone(first);old.sync.token='';assert.equal(old.trainings.length,6);
  a.inbox.push(...matrix(dec));const second=await syncWithSheet(first);
  assert.equal(second.state.trainings.length,8);const u=await ui(t,second.state);
  await u.restore(old);u.click('yesrestore');assert.equal(u.read().trainings.length,6);
  u.click('sync');await tick();
  const ids=a.data['Tréninky'].slice(1).map(x=>x[0]).filter(Boolean);
  assert.equal(ids.length,8,'Po lokální obnově v sešitu zbývá '+ids);
});
test('22 • Vrácení prvního načtení do prázdného telefonu nesmí při další synchronizaci vyprázdnit sešit',async t=>{
  const a=simulate(t);const s=await pair();assert.equal(s.trainings.length,8);
  const u=await ui(t,s);u.click('undosync');await tick();u.click('sync');await tick();
  const ids=a.data['Tréninky'].slice(1).map(x=>x[0]).filter(Boolean);
  assert.equal(ids.length,8,'Po vrácení prvního načtení a dalším Sync zbývá v sešitu '+ids.length+' tréninků.');
});

import {renderGraphic} from './js/diagrams.js';
import {renderHome} from './js/ui-views.js';
test('23 • Načtení pilotních dat jen lokálně nesmí bez souhlasu poslat ukázky do prázdného ostrého sešitu',async t=>{
  const a=simulate(t,createEmptyState()),s=await pair();const u=await ui(t,s);
  u.click('loadpilot');assert.match(u.modal(),/jen lokálně/);u.click('yesloadpilot');
  assert.equal(u.read().trainings.length,6);
  u.click('sync');await tick();
  const ids=a.data['Tréninky'].slice(1).map(x=>x[0]).filter(Boolean);
  assert.equal(ids.length,0,'Do ostrého sešitu se dostaly pilotní tréninky '+ids);
});
test('24 • Změna identity sešitu při stejné revizi nesmí smazat místní kopii bez souhlasu',async t=>{
  const a=simulate(t);a.ss.getId=()=> 'Puvodni';const s=await pair();
  assert.equal(s.sync.sheetId,'Puvodni');assert.equal(s.trainings.length,8);
  a.ss.getId=()=> 'Jiny';a.ctx.writeCanonicalData_(a.ss,stateToSheetPayload(createEmptyState()));
  const r=await syncWithSheet(s);
  assert.ok(r.conflict||r.pendingReviews?.length||r.state.trainings.length===8,
    `Po změně ID na ${r.state.sync.sheetId} je v telefonu ${r.state.trainings.length} tréninků.`);
});
test('25 • Vlastní cvičení „2xFh, 2xBh“ projde z formuláře přes sešit do čisté instalace bez vymyšlených návratů',async t=>{
  simulate(t,createEmptyState());const s=await pair();const u=await ui(t,s);
  u.click('newblock');u.input('eb_name','2xFh, 2xBh');u.click('saveblock');
  u.click('sync');await tick();const x=await pair();const b=x.blocks.find(b=>b.name==='2xFh, 2xBh');
  assert.ok(b);assert.equal(getMoves(b).length,0);assert.match(renderGraphic(b),/FH → FH → BH → BH/);
});
test('26 • Cíle C1 a C3 a všech 15 ilustrací A/B jsou dostupné i po načtení ze sešitu',async t=>{
  simulate(t);const s=await pair(),home=renderHome(s,{});
  for(const id of ['C1','C3'])assert.ok(home.includes(rec(s.goals,id).title));
  const blocks=s.blocks.filter(b=>/^[AB]-/.test(b.id));assert.equal(blocks.length,15);
  for(const b of blocks){
    const ref='poster'+b.plan;assert.ok(renderGraphic(b).includes('href="#'+ref+'"'),b.id);
    assert.ok(src('index.html').includes('id="'+ref+'"'));const buf=readFileSync(new URL('./assets/'+ref+'.png',import.meta.url));
    assert.deepEqual([buf.readUInt32BE(16),buf.readUInt32BE(20)],[1024,1536]);
  }
});
test('27 • Počáteční přehled a jednotlivé kroky všech předdefinovaných výměn odpovídají počtu úderů',()=>{
  let checked=0;
  for(const b of createEmptyState().blocks){
    const m=getMoves(b);if(!m.length||!b.minutes)continue;checked++;
    const all=renderGraphic(b);assert.equal((all.match(/class="shotNumber /g)||[]).length,m.length,b.id);
    assert.ok(!all.includes('aria-current="step"'));
    m.forEach((v,i)=>{const html=renderGraphic(b,i);
      assert.equal((html.match(/aria-current="step"/g)||[]).length,1,b.id);
      assert.equal((html.match(/class="shot mutedshot"/g)||[]).length,m.length-1,b.id);
      assert.doesNotMatch(html,/NaN|undefined/);
    });
  }
  assert.ok(checked>0);
});
test('28 • Simulovaná instalace a offline načtení HTML, všech modulů, ikon, fontů i obou plakátů',async()=>{
  const base='https://test.invalid/spinlab/',events={},saved=new Map(),key=x=>new URL(x?.url||x,base).href;
  const store={async addAll(paths){for(const p of paths){
    const bytes=readFileSync(new URL(p==='./'?'./index.html':p,import.meta.url));assert.ok(bytes.length);saved.set(key(p),bytes);
  }}};
  const self={location:new URL(base+'sw.js'),addEventListener:(k,fn)=>events[k]=fn,skipWaiting(){},clients:{claim(){}}};
  const caches={open:async()=>store,keys:async()=>[],match:async req=>saved.get(key(req))};
  vm.runInNewContext(src('sw.js'),{self,caches,URL,fetch:async()=>{throw Error('offline')}});
  let response;for(const e of ['install','activate']){events[e]({waitUntil:p=>response=p});await response}
  const assets=['./','./index.html','./manifest.webmanifest','./css/styles.css','./assets/posterA.png','./assets/posterB.png',
    './assets/icon.svg',...JSON.parse(src('manifest.webmanifest')).icons.map(x=>x.src),
    ...[...src('css/styles.css').matchAll(/url\(['"]?([^'")]+\.woff2?)/g)].map(m=>new URL(m[1],base+'css/').href),
    './js/app.js',...[...src('js/app.js').matchAll(/from ['"]\.\/([^'"]+\.js)['"]/g)].map(m=>'./js/'+m[1])];
  for(const path of [...assets,'./?otevrit=trenink']){
    response=null;events.fetch({request:{url:key(path),method:'GET',mode:path.includes('?')?'navigate':'same-origin'},respondWith:p=>response=p});
    assert.ok((await response)?.length,path);
  }
  response=null;events.fetch({request:{url:key('./sync'),method:'POST'},respondWith:p=>response=p});assert.equal(response,null);
});
test('29 • Pilotní příprava P0001 neslibuje pevný cyklus po zatlačení trávou',()=>{
  const p=rec(createEmptyState(true).prepared,'P0001');assert.ok(p.blockIds.includes('T1-05'));
  assert.doesNotMatch(p.sparringHint,/→\s*znovu čop/i);
});
test('30 • Ukázky přímo z listu Instrukce_Gemini vedou na správný trénink, problém a přípravu. Změna známky čeká.',t=>{
  const a=simulate(t,createEmptyState(true));
  const format={};for(const fn of ['setBackground','setFontColor','setFontWeight','setWrap','setVerticalAlignment'])format[fn]=()=>format;
  let rows;
  a.ss.insertSheet=()=>({getRange:()=>({...format,setValues:v=>{rows=v}}),setColumnWidth(){},setFrozenRows(){}});
  a.ss.toast=()=>{};a.ctx.vytvoritInstrukceGemini();
  const headers=rows.filter(x=>/^[A-S]$/.test(x[0])).map(x=>x[1]);
  assert.deepEqual(Array.from(headers),a.inbox[0]);
  const examples=rows.map(r=>r[2]).filter(s=>/^(Nový|Oprava) \|/.test(s));assert.equal(examples.length,5);
  const tsv=examples.map(s=>s.split('|').map(z=>z.trim()).join('\t')).join('\n');
  const parsed=parseTsvInbox(tsv),pilot=createEmptyState(true);
  const added=reconcileInbox(pilot,parsed.slice(0,3));
  assert.equal(added.autoAccepted.length,3);
  const later=reconcileInbox(added.nextState,parsed.slice(3));
  assert.equal(later.autoAccepted[0]?.id,'P0002');assert.equal(later.needsReview[0]?.id,'H0015');
  const r=reconcileInbox(pilot,parsed);
  assert.equal(r.autoAccepted.length,4,JSON.stringify(r.needsReview.map(x=>[x.id,x.reasons])));assert.equal(r.needsReview.length,1);assert.equal(r.needsReview[0].id,'H0015');
  const x=r.nextState;assert.equal(grade(x),3);assert.equal(tr(x,'TR0008').minutes,120);
  assert.equal(rec(x.problems,'PR0003').firstTrainingId,'TR0008');assert.equal(rec(x.prepared,'P0002').problemId,'PR0003');
});

test('31 • První čtení v čisté aplikaci nesmí svévolně změnit znění instrukce B-03 v sešitu',async t=>{
  // Kratší verze je v generátoru sešitu 374e89b. Načítáme ji z řádku pro B-03, pokud existuje.
  const source=src('sheets/generate_sheets.py').match(/^\s*(\["B-03",.*\]),?\s*$/m)?.[1];
  const initial=createEmptyState();
  const text=source?JSON.parse(source.replace(/PLAN_NAMES\["B"\]/g,'"B"'))[10]:'Vlastní verze zadání pro B-03';
  rec(initial.blocks,'B-03').hint=text;
  const a=simulate(t,initial);const r=await syncWithSheet(online(createEmptyState(),0));
  assert.equal(row(a,'Plány','B-03')[10],text,`Čistá aplikace. Akce ${a.log}, konflikt ${r.conflict}.`);
});
test('32 • Rychlý zápis 90 min, 50 % pro sparinga, FH a rozdělené BH po synchronizaci do nového telefonu',async t=>{
  const a=simulate(t,createEmptyState()),s=await pair();const u=await ui(t,s);
  ['new','mins:90','addtopic:FH3','addtopic:BH3','split:1'].forEach(u.click);
  u.input('ls','50');['3','4','2'].forEach((value,i)=>u.input('',value,{r:i,k:'grade'}));
  u.click('saveentry');u.click('sync');await tick();
  const x=await pair();assert.equal(x.trainings.length,1);const item=x.trainings[0];
  assert.deepEqual([item.minutes,item.share,item.matches],[90,50,'Ano']);assert.equal(+rt(a,item.id)[7],0.5);
  assert.deepEqual(x.ratings.map(h=>[h.trainingId,h.topicCode,h.context,h.grade]),[
    [item.id,'FH3','',3],[item.id,'BH3','Cvičení',4],[item.id,'BH3','Zápas',2]
  ]);
});
