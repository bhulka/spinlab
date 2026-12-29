// SpinLab • pátá kontrola • revize 788c475 • Node.js 24
// Do kořene jako SpinLab_kontrola5.test.mjs. Spuštění z kořene aplikace
// node --test --test-timeout=10000 SpinLab_kontrola5.test.mjs
// Vše probíhá lokálně. Testy používají skutečnou logiku klienta a Code.gs a náhrady služeb z kontroly č. 4.
// Pro přesné zkoušky starých verzí přidej Code_386d3b5.gs a Code_2579ff1.gs (apps-script/Code.gs dané revize).
// Bez souboru se příslušný test přeskočí. Pro samotné testy není nutný žádný účet ani připojení k síti.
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
const clickWait=async(u,cmd)=>{u.click(cmd);await tick()};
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
async function pilot(t){const a=simulate(t,createEmptyState(true));return [a,await ui(t,await pair())]}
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
const withOld=(v,name,fn)=>test(name,{skip:existsSync(new URL('Code_'+v+'.gs',import.meta.url))?false:'Chybí Code_'+v+'.gs'},t=>fn(t,src('Code_'+v+'.gs')));
const change=(u,id,mins)=>{u.click('edit:'+id);u.input('lm',String(mins));u.click('saveentry');assert.equal(tr(u.read(),id)?.minutes,mins)};
const lost=async t=>{
  const [a,u]=await pilot(t);enter(u,true);const id=u.read().trainings[0].id;assert.match(id,/^L-TR-/);
  const reset=loseReply('push');await sync(u);reset();
  assert.equal(countTr(a),7);assert.equal(+rt(a)[6],90);assert.equal(u.read().sync.dirty,true);return [a,u,id];
};
function interceptOnce(a,name,method,run){
  const read=a.ss.getSheetByName;let n=0;
  a.ss.getSheetByName=key=>{
    const sh=read(key);if(!sh||key!==name)return sh;
    const get=sh.getRange;
    sh.getRange=(...args)=>{
      const range=get(...args),original=range[method];
      range[method]=function(...values){
        if(!n++){return run(()=>original.apply(this,values))}
        return original.apply(this,values);
      };
      return range;
    };return sh;
  };
  return ()=>{a.ss.getSheetByName=read;assert.ok(n>0,'Kontrolní bod zápisu nenastal')};
}

test('01 • Nový skript potvrzuje API a podporu řádků v ping i pull',async t=>{
  const a=simulate(t);
  for(const action of ['ping','pull']){
    const res=JSON.parse(a.ctx.doPost({postData:{contents:JSON.stringify({action,token:'mock'})}}));
    assert.ok(res.ok);assert.ok(res.version>=3);assert.equal(res.capabilities.rowOps,true);assert.equal(res.capabilities.serverIds,true);
  }
});
for(const [v,n] of [['2579ff1','02'],['386d3b5','03']]){
  withOld(v,n+' • Již spárovaný telefon s rozepsaným tréninkem nesmí při připojení k '+v+' odeslat nepodporované změny',async(t,server)=>{
    const [,u]=await pilot(t);enter(u,true);
    const old=simulate(t,createEmptyState(true),matrix(dec).slice(0,3),server);
    await sync(u);await sync(u);const x=u.read();
    assert.deepEqual(old.log,['pull','pull']);assert.equal(countTr(old),6);assert.equal(old.inbox.length,4);assert.equal(old.archive.length,1);
    assert.equal(x.sync.dirty,true);assert.equal(x.trainings.length,7);assert.equal(x.ratings.length,12);
  });
}
test('04 • Ztráta odpovědi a oprava délky v telefonu ještě před opakováním',async t=>{
  const [a,u,id]=await lost(t);change(u,id,105);
  await merge(u);await sync(u);const x=u.read();assert.equal(countTr(a),7);
  assert.ok(+rt(a)[6]===105||(x.sync.dirty&&x.trainings.some(z=>z.minutes===105&&z.date==='2026-12-20')),
    'Po změně 90 → 105 je v listu '+rt(a)[6]+', v telefonu '+x.trainings[0].minutes+', dirty='+x.sync.dirty);
});
test('05 • Po ztracené odpovědi lze přidat další téma k témuž tréninku',async t=>{
  const [a,u,id]=await lost(t);u.click('edit:'+id);u.click('addtopic:BH3');u.input('','4',{r:1,k:'grade'});u.click('saveentry');
  await merge(u);await sync(u);const x=await pair();assert.equal(countTr(a),7);
  assert.deepEqual(x.ratings.filter(h=>h.trainingId==='TR0007').map(h=>[h.topicCode,h.grade]).sort(),[['BH3',4],['FH3',3]]);
});
test('06 • Výpadek při formátování procent po zápisu tréninku nesmí vyrobit dvě kopie',async t=>{
  const [a,u]=await pilot(t);enter(u,true);
  const reset=interceptOnce(a,'Tréninky','setNumberFormat',()=>{throw Error('Chyba při formátování')});
  await sync(u);reset();assert.equal(countTr(a),7);assert.equal(u.read().sync.dirty,true);
  await merge(u);await sync(u);
  assert.equal(countTr(a),7,JSON.stringify(visible(a).slice(6)));assert.equal(rg(a,'H0012')[1],'TR0007');
});
test('07 • Stejný výpadek při úplně prvním pokusu o zápis hodnot se po opakování zotaví',async t=>{
  const [a,u]=await pilot(t);enter(u,true);
  const reset=interceptOnce(a,'Tréninky','setValues',()=>{throw Error('Chyba před zápisem')});
  await sync(u);reset();assert.equal(countTr(a),6);assert.equal(u.read().sync.dirty,true);
  await merge(u);await sync(u);assert.equal(countTr(a),7);assert.equal(rg(a,'H0012')[1],'TR0007');
});
test('08 • Editace stejného záznamu během pomalého odesílání telefonu',async t=>{
  const [a,u]=await pilot(t);enter(u,true);const id=u.read().trainings[0].id;
  const started=Promise.withResolvers(),wait=Promise.withResolvers();
  a.before=async req=>{if(req.action==='push'){started.resolve();await wait.promise}};
  u.click('sync');await started.promise;change(u,id,105);wait.resolve();await tick();a.before=null;
  await merge(u);await sync(u);assert.equal(countTr(a),7);assert.equal(+rt(a)[6],105);assert.equal(rg(a,'H0012')[1],'TR0007');
});
test('09 • Oprava od trenéra po dvou načteních nezměněných dat zůstane právě jednou a lze ji schválit',async t=>{
  const a=simulate(t),u=await ui(t,await pair());await suggest(u,[coachFix]);
  u.click('close');await sync(u);await sync(u);assert.equal(u.read().sync.pendingReviews.length,1);
  await clickWait(u,'approve:0');await sync(u);assert.equal(+rg(a)[6],2);assert.equal(+rg(a,'H0014')[6],4);
  assert.equal(u.read().sync.pendingReviews.length,0);
});
test('10 • Při ruční změně známky nesmí stará karta místního trenéra přepsat změnu bez nového náhledu',async t=>{
  const a=simulate(t),u=await ui(t,await pair());await suggest(u,[coachFix]);u.click('close');
  rg(a)[6]=5;await sync(u);assert.equal(grade(u.read()),5);
  const review=u.read().sync.pendingReviews.find(x=>x.id==='H0015');
  assert.ok(review,'Návrh musí zůstat k posouzení.');
  if(review.diffs.some(x=>x.field==='grade'&&String(x.before)==='3')){
    await clickWait(u,'approve:0');await sync(u);
    assert.equal(+rg(a)[6],5,'Zastaralý místní náhled 3 → 2 přepsal ruční známku 5.');
  }else assert.ok(review.diffs.some(x=>x.field==='grade'&&String(x.before)==='5'));
});
test('11 • Příchozí doplnění poznámky do řádku s chybnou délkou nesmí být archivováno bez uložení',async t=>{
  const a=simulate(t),s=await pair();rt(a)[6]=1500;const header=a.data['Tréninky'][0],idx=header.indexOf('Poznámka');
  assert.ok(idx>=0);rt(a)[idx]='';
  const note='Druhý míč končil v síti',incoming=matrix(dec)[0];incoming[0]='Oprava';incoming[6]='';incoming[13]=note;
  a.inbox.push(incoming);let r=await syncWithSheet(s);
  if(!r.conflict)r=await syncWithSheet(r.state);
  assert.ok(rt(a)[idx]===note||a.inbox.length>1,'Poznámka v sešitu = '+JSON.stringify(rt(a)[idx])+', ve frontě '+(a.inbox.length-1)+', arch. '+(a.archive.length-1)+', v mobilu '+JSON.stringify(tr(r.state)?.notes));
});


async function collision(t) {
  const init=createEmptyState(true);
  init.trainings.push({...tr(ready(),'TR0008'),id:'TR0007',minutes:90,source:'Aplikace'});
  const a=simulate(t,init),u=await ui(t,await pair());
  a.inbox.push(...matrix(dec).slice(0,3));await sync(u);
  assert.equal(rt(a)[2],'Odpoledne');assert.equal(a.inbox.length,4);assert.equal(rg(a,'H0012'),undefined);
  assert.deepEqual(u.read().sync.pendingReviews.map(r=>r.id),['TR0007','H0012','H0013']);
  return [a,u];
}
test('12 • Po schválení dopoledne a ztrátě odpovědi se obě známky po dalším přenosu uloží k dopoledni',async t=>{
  const [a,u]=await collision(t);const reset=loseReply('commit_inbox');await clickWait(u,'approve:0');reset();
  assert.equal(rt(a,'TR0008')?.[2],'Dopoledne');await sync(u);await sync(u);
  assert.equal(countTr(a),8);assert.deepEqual(['H0012','H0013'].map(id=>rg(a,id)?.[1]),['TR0008','TR0008']);
});
test('13 • Zamítnutí konfliktního dopoledne nesmí automaticky připojit jeho známky k odpoledni',async t=>{
  const [a,u]=await collision(t);await clickWait(u,'reject:0');u.click('close');await sync(u);await sync(u);
  assert.equal(countTr(a),7);
  const links=['H0012','H0013'].map(id=>rg(a,id)?.[1]||'');
  assert.ok(!links.includes('TR0007'),'Dopolední známky byly bez schválení zapsány k odpoledni '+JSON.stringify(links));
});
test('14 • Potvrzení známky před vyřešením konfliktu jejího tréninku nesmí propojit dvě různé jednotky',async t=>{
  const [a,u]=await collision(t);
  if(u.modal().includes('approve:1'))await clickWait(u,'approve:1');
  assert.notEqual(rg(a,'H0012')?.[1],'TR0007','Dopolední hodnocení bylo uloženo ke stávajícímu odpolednímu tréninku.');
});
test('15 • Změna známky přímo ve frontě před přečíslováním nesmí být přepsána pomocí starého náhledu',async t=>{
  const [a,u]=await collision(t);
  const h=a.inbox.find(r=>r[2]==='H0012');assert.equal(+h[11],4);h[11]='1';
  await clickWait(u,'approve:0');const revs=u.read().sync.pendingReviews;
  const i=revs.findIndex(x=>x.id==='H0012');const stale=revs[i]?.proposed?.grade===4;
  if(stale&&u.modal().includes('approve:'+i))await clickWait(u,'approve:'+i);
  const live=rg(a,'H0012');
  assert.ok(!live||+live[6]===1,'Změna ve frontě na 1, po schválení starého návrhu má historie '+live?.[6]+', archiv '+a.archive.find(r=>r[2]==='H0012')?.[11]);
});
test('16 • Nový trénink při pomalém schvalování opravy ze sešitu musí přežít včetně vlastní známky',async t=>{
  const [a,s]=await hold(t),u=await ui(t,s);const started=Promise.withResolvers(),wait=Promise.withResolvers();
  a.before=async req=>{if(req.action==='commit_inbox'){started.resolve();await wait.promise}};
  u.click('reviews');u.click('approve:0');await started.promise;u.click('close');
  u.click('new');u.input('ld','2026-12-22');u.click('mins:60');u.click('addtopic:FH3');u.input('','4',{r:0,k:'grade'});u.click('saveentry');
  wait.resolve();await tick();a.before=null;await merge(u);await sync(u);
  const x=await pair(),day=x.trainings.filter(z=>z.date==='2026-12-22');assert.equal(day.length,1);assert.equal(day[0].minutes,60);
  assert.equal(x.ratings.find(h=>h.trainingId===day[0].id)?.grade,4);assert.equal(grade(x),2);
});
test('17 • Po synchronizaci s nerozhodnutým trenérem lze nezávisle schválit opravu ze sešitu',async t=>{
  const a=simulate(t),u=await ui(t,await pair());await suggest(u,[coachFix]);u.click('close');a.inbox.push(queueFix2());await sync(u);
  const revs=u.read().sync.pendingReviews;assert.equal(revs.length,2);
  const target=revs.findIndex(x=>x.id==='H0014');assert.ok(target>=0);await clickWait(u,'approve:'+target);await sync(u);
  assert.equal(+rg(a,'H0014')[6],5);assert.equal(+rg(a)[6],3);assert.equal(u.read().sync.pendingReviews.length,1);
  assert.equal(u.read().sync.pendingReviews[0].id,'H0015');assert.equal(a.inbox.length,1);
});
withOld('386d3b5','18 • Schválení návrhu uloženého v telefonu před aktualizací nesmí být archivováno bez zápisu u starého skriptu',async(t,server)=>{
  // Připravíme dříve uloženou kartu pro skutečný starý server včetně jeho řádku, otisku a revize.
  const a=simulate(t,ready(),matrix(fix),server);const pull=a.ctx.handlePull_(a.ss);
  const s=online(ready(),pull.revision);const r=reconcileInbox(s,JSON.parse(JSON.stringify(pull.inbox)));
  const held=a.ctx.handleCommitInbox_(a.ss,{baseRevision:pull.revision,archiveRows:[],holdRows:r.holdRows});
  assert.ok(held.ok);s.sync.revision=held.revision;
  s.sync.pendingReviews=r.needsReview.map(({expectedRowHash,...oldCard})=>oldCard);
  s.sync.currentHashes=pull.currentHashes;s.sync.sheetHash=pull.sheetHash;
  assert.equal(s.sync.pendingReviews.length,1);assert.equal(s.sync.pendingReviews[0].fromTsv,false);
  const u=await ui(t,s);u.click('reviews');if(u.modal().includes('approve:0'))await clickWait(u,'approve:0');
  assert.ok(+rg(a)[6]===2||a.inbox.length===2,'List '+rg(a)[6]+', telefon '+grade(u.read())+', fronta '+(a.inbox.length-1)+', archiv '+(a.archive.length-1));
});
import {allocateId} from './js/state.js';
test('19 • Ztráta odpovědi po větším offline přenosu 16 tréninků se třemi hodnoceními',async t=>{
  const a=simulate(t,createEmptyState(true));const s=await pair();const sample=ready();
  const ids=new Set();
  for(let i=1;i<=16;i++){
    const date='2027-01-'+String(i).padStart(2,'0'),id=allocateId(s,'TR');ids.add(id);
    s.trainings.push({...tr(sample),id,date,source:'Aplikace'});
    for(const code of ['BH3','PR1','FH3']){
      const hid=allocateId(s,'H');ids.add(hid);
      s.ratings.push({...rec(sample.ratings,'H0012'),id:hid,trainingId:id,date,topicCode:code,source:'Aplikace'});
    }
  }
  assert.equal(ids.size,64);s.sync.dirty=true;const u=await ui(t,s);
  const reset=loseReply('push');await sync(u);reset();assert.equal(countTr(a),22);assert.equal(a.data['Hodnocení'].length-1,59);
  await merge(u);await sync(u);const x=await pair();
  const actual=[x.trainings.length,x.ratings.length];assert.deepEqual(actual,[22,59],'Po druhém pokusu je počet tréninků a známek '+actual);
  for(const z of x.trainings.filter(z=>z.date.startsWith('2027-01')))assert.equal(x.ratings.filter(h=>h.trainingId===z.id).length,3);
});
test('20 • Hlasová dávka se sedmi záznamy se po ztrátě odpovědi při archivaci zpracuje jen jednou',async t=>{
  const [a,u]=await pilot(t);a.inbox.push(...matrix(dec));
  const reset=loseReply('commit_inbox');await sync(u);reset();await sync(u);await sync(u);
  const x=u.read();assert.equal(x.trainings.length,8);assert.equal(x.ratings.length,15);assert.equal(x.problems.length,3);
  assert.equal(a.archive.length-1,7);assert.equal(a.inbox.length-1,0);assert.equal(grade(x),3);
  assert.equal(rec(x.problems,'PR0003').firstTrainingId,'TR0008');
});


test('21 • Běžný deník po načtení do čisté aplikace. 90 minut, polovina pro sparinga, FH3, BH3 v drilu a v zápase zvlášť',async t=>{
  const [a,u]=await pilot(t);
  u.click('new');u.input('ld','2026-12-27');u.input('lpart','Odpoledne');u.input('lm','90');u.input('ls','50');
  u.input('lx','Ano');u.click('addtopic:FH3');u.input('','3',{r:0,k:'grade'});
  u.click('addtopic:BH3');u.input('','4',{r:1,k:'grade'});u.click('split:1');u.input('','2',{r:2,k:'grade'});
  u.input('','Druhý míč do sítě',{r:2,k:'note'});u.click('saveentry');
  await sync(u);await sync(u);const x=await pair(),day=x.trainings.find(z=>z.date==='2026-12-27');
  assert.equal(countTr(a),7);assert.deepEqual([day.minutes,day.share,day.matches],[90,50,'Ano']);
  assert.deepEqual(x.ratings.filter(h=>h.trainingId===day.id).map(h=>[h.topicCode,h.context,h.grade,h.note]).sort(),
    [['BH3','Cvičení',4,''],['BH3','Zápas',2,'Druhý míč do sítě'],['FH3','',3,'']]);
});
test('22 • Oprava chybné délky v Tabulkách odblokuje dříve pozastavenou poznámku v mobilu',async t=>{
  const a=simulate(t),u=await ui(t,await pair());const note='Druhý BH do sítě.';
  rt(a)[6]=1500;u.click('edit:TR0007');u.input('lz',note);u.click('saveentry');await sync(u);
  assert.equal(tr(u.read()).notes,note);assert.equal(u.read().sync.dirty,true);assert.equal(+rt(a)[6],1500);
  rt(a)[6]=120;await sync(u);await sync(u);const x=await pair();assert.equal(tr(x).notes,note);assert.equal(tr(x).minutes,120);
  assert.equal(u.read().sync.dirty,false);
});
test('23 • Bez vybraného sešitu musí nezapsaná data přežít selhání webového rozhraní',async t=>{
  const [a,u]=await pilot(t);enter(u,true);a.ctx.SpreadsheetApp.getActiveSpreadsheet=()=>null;await sync(u);
  assert.equal(u.read().trainings.length,7);assert.equal(u.read().ratings.length,12);
  assert.ok(u.read().sync.dirty||countTr(a)===7);
  a.ctx.SpreadsheetApp.getActiveSpreadsheet=()=>a.ss;await merge(u);await sync(u);
  assert.equal(countTr(a),7);assert.equal(rg(a,'H0012')[1],'TR0007');
});
test('24 • Výpadek při změně ID vazby v Nové_záznamy nesmí rozdělit známky ze stejné jednotky mezi tréninky',async t=>{
  const [a,u]=await collision(t);const original=a.ss.getSheetByName;let n=0;
  a.ss.getSheetByName=name=>{
    const sh=original(name);if(!sh||name!=='Nové_záznamy')return sh;
    const get=sh.getRange;
    sh.getRange=(...args)=>{
      const range=get(...args),sv=range.setValue;
      range.setValue=function(v){
        if(args[1]===4&&v==='TR0008'&&++n===2)throw Error('Pokusný výpadek při změně druhého odkazu');
        return sv.call(this,v);
      };return range;
    };return sh;
  };
  await clickWait(u,'approve:0');a.ss.getSheetByName=original;
  assert.equal(n,2,'Při změně strategie zápisu přizpůsob test novému bodu přerušení.');
  await sync(u);await sync(u);
  const links=['H0012','H0013'].map(id=>rg(a,id)?.[1]||'čeká');
  assert.ok(!links.includes('TR0007'),'Obě známky patří k dopoledni TR0008. Po opakování '+JSON.stringify(links));
});
