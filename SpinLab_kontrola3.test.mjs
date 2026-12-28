// SpinLab • třetí kontrola • výchozí revize 386d3b5
// Vývojář uloží tento text do kořene projektu vedle index.html jako SpinLab_kontrola3.test.mjs.
// Ověřeno v Node.js 24 příkazem node --test --test-timeout=10000 SpinLab_kontrola3.test.mjs
// Testy používají model Google Tabulek a DOM z druhého auditu. Data zůstávají v paměti.
// Připojení k účtu ani síť nejsou nutné. Červený test představuje rozdíl oproti očekávání.
// Pouze provozní scénáře, zdrojový kód kontrolované aplikace zůstává beze změn.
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

for (const [number,choice] of [['01','approve'],['02','reject']]) {
  test(number+' • Nový místní trénink při čekající opravě přežije '+(choice==='approve'?'schválení':'zamítnutí')+' a dvě další synchronizace',async t=>{
    const [a,s]=await hold(t);const u=await ui(t,s);save90(u);
    assert.equal(u.read().trainings.length,9);assert.equal(u.read().sync.dirty,true);
    const beforeIds=new Set(a.data['Tréninky'].slice(1).map(r=>r[0]).filter(Boolean));
    u.click('reviews');await clickWait(u,choice+':0');
    const before=u.read().sync.dirty;
    await sync(u);await sync(u);
    const latest=u.read();const expected=choice==='approve'?2:3;
    const mintedId=latest.trainings.find(x=>!beforeIds.has(x.id))?.id;
    assert.equal(grade(latest),expected);assert.equal(a.inbox.length,1);
    assert.match(mintedId||'',/^TR\d{4}$/,'Server má přidělit kanonické ID.');
    assert.deepEqual([tr(latest,mintedId)?.minutes,+rt(a,mintedId)?.[6]],[90,90],
      `Po rozhodnutí dirty=${before}, v telefonu ${latest.trainings.length}, v sešitu ${countTr(a)} tréninků, chybí ${mintedId}.`);
  });
}
test('03 • Zamítnutí první a schválení druhé hlasové opravy musí zachovat nezávislou známku ze sešitu',async t=>{
  const a=simulate(t);const first=await pair();a.inbox.push(...matrix(fix),queueFix2());
  const s=(await syncWithSheet(first)).state;assert.deepEqual(s.sync.pendingReviews.map(r=>r.id),['H0015','H0014']);
  const u=await ui(t,s);u.click('reviews');rg(a,'H0012')[6]=5;
  await clickWait(u,'reject:0');assert.equal(+rg(a,'H0012')[6],5);
  if(u.read().sync.pendingReviews[0]?.id==='H0014')await clickWait(u,'approve:0');
  assert.equal(+rg(a,'H0012')[6],5,'Druhé rozhodnutí přepsalo nezávislé dopolední hodnocení ze 5 zpět na 4.');
  assert.equal(+rg(a)[6],3);
});
test('04 • Souběžná úprava při schvalování: nesouvisející řádek přežije a kolize stejného řádku se zastaví až do nového načtení',async t=>{
  const [a,s]=await hold(t),u=await ui(t,s);rg(a,'H0012')[6]=5;rg(a,'H0015')[6]=4;
  u.click('reviews');await clickWait(u,'approve:0');
  assert.equal(+rg(a,'H0012')[6],5);assert.equal(+rg(a)[6],4);assert.equal(grade(u.read()),3);
  u.click('close');await sync(u);assert.equal(u.read().sync.pendingReviews[0]?.id,'H0015');
  await clickWait(u,'approve:0');await sync(u);
  assert.deepEqual([+rg(a,'H0012')[6],+rg(a)[6],a.inbox.length-1,a.archive.length-1],[5,2,0,1]);
});
test('05 • Ruční oprava během přenosu samotné čekající položky zůstane při následném rozhodnutí zachovaná',async t=>{
  const a=simulate(t);const s=await pair();a.inbox.push(...matrix(fix));
  a.before=req=>{if(req.action==='commit_inbox'&&!req.data)rt(a)[6]=95};
  const r=await syncWithSheet(s);a.before=null;
  if(!r.conflict&&r.pendingReviews.length){
    const u=await ui(t,r.state);u.click('reviews');await clickWait(u,'approve:0');
  }
  assert.equal(+rt(a)[6],95,'Aktuální otisk tabulky byl přijat bez odpovídajících dat.');
});
test('06 • Neplatná známka 7 se nesmí vymazat při automatickém přijetí nové hlasové dávky',async t=>{
  const a=simulate(t,createEmptyState(true));const s=await pair();
  rg(a,'H0001')[6]=7;a.inbox.push(...matrix(dec));
  const r=await syncWithSheet(s);
  assert.equal(String(rg(a,'H0001')[6]),'7',`Původní hodnota se změnila na „${rg(a,'H0001')[6]}“. Přijato ${r.autoAccepted.length}, ke kontrole ${r.pendingReviews.length}.`);
});
test('07 • Schválení jedné platné opravy nevyprázdní jinou buňku označenou ke kontrole',async t=>{
  const a=simulate(t),s=await pair();rg(a,'H0012')[6]=7;a.inbox.push(...matrix(fix));
  const r=await syncWithSheet(s);
  if(!r.conflict){
    const u=await ui(t,r.state);u.click('reviews');const i=r.pendingReviews.findIndex(x=>x.id==='H0015');
    if(i>=0&&u.modal().includes('approve:'+i))await clickWait(u,'approve:'+i);
  }
  assert.equal(String(rg(a,'H0012')[6]),'7','Při potvrzení odpolední známky byla vyprázdněna dopolední známka.');
});
test('08 • Při obnovení zálohy pilotu zůstává ostrý sešit prázdný',async t=>{
  const a=simulate(t,createEmptyState()),s=await pair();const u=await ui(t,s);
  u.click('yesloadpilot');const b=backup(u.read());assert.equal(b.sync.pilotLocalOnly,true);
  u.click('yesclearhistory');await sync(u);assert.equal(countTr(a),0);
  await restore(u,b);await sync(u);
  assert.equal(countTr(a),0,'Po obnově zálohy už neplatí ochrana lokálního pilotu.');
});
test('09 • Obnova starší zálohy stejného sešitu nevytvoří druhou kopii již opraveného tréninku',async t=>{
  const a=simulate(t);const s=await pair();const b=backup(s);
  rt(a)[6]=105;const updated=(await syncWithSheet(s)).state;assert.equal(tr(updated).minutes,105);
  const u=await ui(t,updated);await restore(u,b);await sync(u);
  const rows=a.data['Tréninky'].filter(x=>x[1]==='2026-12-20'&&x[2]==='Dopoledne');
  assert.equal(rows.length,1,'Jedna jednotka má v sešitu více kopií '+rows.map(x=>x[0]+' '+x[6]+' min'));
});
test('10 • Vrácení pozdější synchronizace a nový Sync nezdvojí zápasovou známku',async t=>{
  const a=simulate(t),s=await pair();rg(a)[6]=2;
  const r=await syncWithSheet(s);assert.equal(grade(r.state),2);
  const u=await ui(t,r.state);u.click('settings');
  if(u.modal().includes('undosync'))u.click('undosync');
  await sync(u);
  const grades=a.data['Hodnocení'].filter(h=>h[1]==='TR0008'&&h[3]==='BH3'&&h[5]==='Zápas');
  assert.equal(grades.length,1,'Odpolední BH v zápase je v sešitu dvakrát '+grades.map(h=>h[0]+' známka '+h[6]));
});

test('11 • Síť vypadne před schválením, po obnovení lze totéž rozhodnutí bezpečně zopakovat',async t=>{
  const [a,s]=await hold(t);const u=await ui(t,s);u.click('reviews');
  a.before=req=>{if(req.action==='commit_inbox')throw Error('offline')};
  await clickWait(u,'approve:0');assert.equal(grade(u.read()),3);assert.equal(u.read().sync.pendingReviews.length,1);
  assert.equal(+rg(a)[6],3);assert.equal(a.inbox.length,2);
  a.before=null;await clickWait(u,'approve:0');await sync(u);
  assert.equal(grade(u.read()),2);assert.equal(a.archive.length-1,1);assert.equal(a.inbox.length-1,0);
});
// Odpověď nedorazí, ale změna je již na serveru. Před dalším přenosem obnovíme původní model sítě.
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
test('12 • Ztracená odpověď po zpracování sedmi řádků nevytvoří po dalším Sync duplikáty',async t=>{
  const a=simulate(t,createEmptyState(true));const s=await pair();a.inbox.push(...matrix(dec));
  const reset=loseReply('commit_inbox');await assert.rejects(syncWithSheet(s),/ztracená/);reset();
  assert.equal(a.archive.length-1,7);assert.equal(countTr(a),8);
  const x=await syncWithSheet(s);assert.equal(x.conflict,false);assert.equal(x.state.trainings.length,8);
  assert.equal(x.state.ratings.length,15);assert.equal(x.state.problems.length,3);assert.equal(a.inbox.length-1,0);
  assert.equal(a.archive.length-1,7);
});
test('13 • Ztracená odpověď po uložení tréninku a opakované sloučení zachovají právě jednu kopii',async t=>{
  const a=simulate(t),s=await pair();const u=await ui(t,s);save90(u);
  const reset=loseReply('push');await sync(u);reset();assert.equal(countTr(a),9);
  await sync(u);if(u.modal().includes('safemerge'))await clickWait(u,'safemerge');
  const x=u.read();assert.equal(x.sync.dirty,false);
  assert.deepEqual([x.trainings.length,countTr(a),+rt(a,'TR0009')?.[6]],[9,9,90]);
});
test('14 • Nový místní zápis uložený během pomalého schvalování nesmí po příchodu odpovědi zmizet',async t=>{
  const [a,s]=await hold(t),u=await ui(t,s);
  const gate=Promise.withResolvers(),entered=Promise.withResolvers();
  a.before=async req=>{if(req.action==='commit_inbox'){entered.resolve();await gate.promise}};
  u.click('reviews');u.click('approve:0');await entered.promise;
  u.click('close');save90(u);const written=u.read().trainings.length;
  gate.resolve();await tick();a.before=null;
  assert.equal(written,9,'Pokud se ukládání nově blokuje, ověř stav tlačítek ručně.');
  assert.equal(u.read().trainings.length,9,'Telefon měl 9 záznamů, po odpovědi o schválení zbylo 8.');
  await sync(u);assert.equal(countTr(a),9);
});
async function collision(t){
  const a=simulate(t,createEmptyState(true));const s=await pair();const u=await ui(t,s);
  u.click('new');u.input('ld','2026-12-20');u.input('lpart','Odpoledne');u.click('mins:90');u.click('saveentry');
  const added=u.read().trainings.find(x=>x.date==='2026-12-20'&&x.partOfDay==='Odpoledne');
  assert.equal(added?.partOfDay,'Odpoledne');assert.equal(added?.minutes,90);
  // Sparing diktuje dopoledne (TR0007), zatímco odpojený telefon má lokální návrh (L-TR-...) na odpoledne.
  a.inbox.push(...matrix(dec).slice(0,3));await sync(u);
  return [a,u];
}
test('15 • Telefon a Gemini přidělily různým jednotkám stejné ID. Dopolední známky nesmí přejít k odpolednímu tréninku.',async t=>{
  const [a,u]=await collision(t);
  const attached=a.data['Hodnocení'].filter(h=>['H0012','H0013'].includes(h[0])&&rt(a,h[1])?.[2]==='Odpoledne');
  assert.equal(attached.length,0,'K odpoledni se přiřadily '+attached.map(r=>r[0])+' a ke kontrole čeká '+u.read().sync.pendingReviews.map(r=>r.id));
});
test('16 • Potvrzení kolidujícího tréninku musí uchovat oba časy pod odlišnými ID nebo přenos zastavit',async t=>{
  const [a,u]=await collision(t);const item=u.read().sync.pendingReviews.findIndex(x=>x.id==='TR0007');
  if(item>=0&&u.modal().includes('approve:'+item))await clickWait(u,'approve:'+item);
  const list=a.data['Tréninky'].filter(x=>x[1]==='2026-12-20');
  assert.equal(new Set(list.map(x=>x[0])).size,list.length,'Duplicitní klíč v historii '+list.map(x=>x[0]+' '+x[2]));
  const local=u.read().trainings.filter(x=>x.date==='2026-12-20');
  const uncommitted=u.read().sync.dirty&&local.some(x=>x.partOfDay==='Odpoledne'&&x.minutes===90);
  assert.ok(uncommitted||list.some(x=>x[2]==='Odpoledne'&&+x[6]===90),'Ztratilo se 90 minut odpoledne. Uloženo '+list.map(x=>x[0]+' '+x[2]+' '+x[6]+' min')+' • mobil '+local.map(x=>x.partOfDay+' '+x.minutes));
  const morningPending=a.inbox.some(r=>r[2]==='TR0007');
  assert.ok(morningPending||list.some(x=>x[2]==='Dopoledne'&&+x[6]===120),
    'Dopoledne už není ve frontě a v historii chybí.');
});
test('17 • Po synchronizaci dopolední jednotky může uživatel přidat odpoledne bez kolize',async t=>{
  const a=simulate(t,createEmptyState(true));const s=await pair();a.inbox.push(...matrix(dec).slice(0,3));
  const r=await syncWithSheet(s);assert.equal(r.autoAccepted.length,3);const u=await ui(t,r.state);
  u.click('new');u.input('ld','2026-12-20');u.input('lpart','Odpoledne');u.click('mins:90');u.click('saveentry');await sync(u);
  assert.equal(countTr(a),8);assert.equal(rt(a,'TR0008')?.[2],'Odpoledne');assert.equal(rg(a,'H0012')[1],'TR0007');
});
test('18 • Platná záloha se stejnou historií a opakovaná synchronizace nemění počty ani ID',async t=>{
  const a=simulate(t),s=await pair(),u=await ui(t,s);await restore(u,backup(s));await sync(u);await sync(u);
  const x=u.read();assert.deepEqual([countTr(a),x.trainings.length,x.ratings.length,x.problems.length],[8,8,15,3]);
  assert.equal(grade(x),3);assert.equal(rec(x.problems,'PR0003').firstTrainingId,'TR0008');
});

test('19 • Jedna chyba zápisu do listu Tréninky nesmí vyprázdnit dříve potvrzenou historii',async t=>{
  const a=simulate(t),s=await pair();tr(s).minutes=105;s.sync.dirty=true;
  const getSheet=a.ss.getSheetByName;let failed=false;
  a.ss.getSheetByName=name=>{
    const ws=getSheet(name);if(name!=='Tréninky'||!ws)return ws;
    const getRange=ws.getRange;
    ws.getRange=(...args)=>{
      const range=getRange(...args);const set=range.setValues;
      range.setValues=function(values){
        // Jednou odmítneme uložení skutečných hodnot. Samostatné clearContent se provede obvyklým způsobem.
        if(!failed&&values.some(row=>row.some(v=>v!==''&&v!=null))){
          failed=true;throw Error('Simulovaná chyba zápisu do listu Tréninky');
        }
        return set.call(this,values);
      };
      return range;
    };
    return ws;
  };
  try{await syncWithSheet(s)}catch(e){assert.match(e.message,/Simulovaná chyba/)}
  assert.equal(failed,true,'Po změně způsobu zápisu uprav místo simulace výpadku.');
  assert.equal(countTr(a),8,'Po úspěšném vyprázdnění a následné chybě zápisu zbývá v modelu '+countTr(a)+' z 8 tréninků.');
});
test('20 • Běžné pořadí při návratu z haly. Nejdřív odeslat, potom vyřídit opravu, znovu načíst.',async t=>{
  const a=simulate(t),s=await pair();const u=await ui(t,s);save90(u);
  a.inbox.push(...matrix(fix));await sync(u);
  assert.equal(countTr(a),9);assert.equal(u.read().sync.pendingReviews.length,1);
  await clickWait(u,'reject:0');await sync(u);
  const x=await pair();assert.equal(x.trainings.length,9);assert.equal(tr(x,'TR0009').minutes,90);
  assert.equal(grade(x),3);assert.equal(a.inbox.length,1);assert.equal(a.archive.length,2);
});
