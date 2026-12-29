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

// SpinLab • šestá kontrola • výpadky zápisu v revizi 2530e8a
// Simulace převzata z páté kontroly. Bez přístupu ke skutečným datům.
for (const [i,table,after] of [
  ['01','treninky',false],['02','treninky',true],
  ['03','hodnoceni',false],['04','hodnoceni',true]
]) {
  test('6.'+i+' • '+table+' • výpadek '+(after?'po zápisu do registru':'před zápisem do registru'),async t=>{
    const [a,u]=await pilot(t);
    const originalCount=countTr(a), originalRatings=a.data['Hodnocení'].filter(r=>r[0]).length;
    enter(u,true);
    const registry='_SpinLab_Drafts';
    if (!a.ss.getSheetByName(registry)) {
      a.ss.insertSheet(registry).getRange(1,1,1,4).setValues([['Draft_ID','Tabulka','Kanonicke_ID','Hash']]);
    }
    const lookup=a.ss.getSheetByName;
    let hit=false;
    a.ss.getSheetByName=name=>{
      const sh=lookup(name);
      if(name!==registry||!sh)return sh;
      const get=sh.getRange;
      sh.getRange=(...args)=>{
        const range=get(...args), write=range.setValues;
        range.setValues=rows=>{
          if(!hit && rows.some(r=>r[1]===table)){
            hit=true;
            if(after)write.call(range,rows);
            throw Error('Simulovaný výpadek registru '+table);
          }
          return write.call(range,rows);
        };
        return range;
      };
      return sh;
    };
    try {await sync(u)} finally {a.ss.getSheetByName=lookup}
    assert.ok(hit,'Bod výpadku nebyl dosažen. Po změně způsobu zápisu uprav simulaci.');
    assert.equal(u.read().sync.dirty,true,'Chyba nesmí zahodit lokální změny.');
    await merge(u);await sync(u);await sync(u);
    const details=()=>JSON.stringify({treninky:visible(a).slice(originalCount),
      znamky:a.data['Hodnocení'].filter(r=>r[0]).slice(originalRatings).map(r=>r.slice(0,2)),
      dirty:u.read().sync.dirty});
    assert.equal(countTr(a),originalCount+1,details());
    assert.equal(a.data['Hodnocení'].filter(r=>r[0]).length,originalRatings+1,details());
    assert.equal(rg(a,'H0012')?.[1],'TR0007',details());
    assert.equal(+rt(a)[6],90);
    assert.equal(u.read().sync.dirty,false,details());
    const clean=await pair();
    assert.equal(clean.trainings.length,originalCount+1);
    assert.equal(clean.ratings.filter(r=>r.trainingId==='TR0007').length,1);
  });
}
test('6.05 • Po ztracené odpovědi a opakování se stejnou délkou se trénink ani známka nezdvojí',async t=>{
  const [a,u]=await lost(t);
  await merge(u);await sync(u);
  assert.equal(countTr(a),7);
  const x=await pair();
  assert.equal(x.ratings.filter(h=>h.trainingId==='TR0007').length,1);
  assert.equal(tr(x).minutes,90);
});
test('6.06 • Výpadek před zápisem hodnocení po dokončeném zápisu tréninku',async t=>{
  const [a,u]=await pilot(t);enter(u,true);
  const reset=interceptOnce(a,'Hodnocení','setValues',()=>{throw Error('Chyba zápisu známky')});
  try {await sync(u)} finally {reset()}
  assert.equal(countTr(a),7);assert.equal(u.read().sync.dirty,true);
  await merge(u);await sync(u);
  assert.equal(countTr(a),7);
  const x=await pair();
  assert.deepEqual(x.ratings.filter(h=>h.trainingId==='TR0007').map(h=>[h.topicCode,h.grade]),[['FH3',3]]);
});

