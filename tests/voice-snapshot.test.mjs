import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {gzipSync,gunzipSync} from 'node:zlib';
import {createEmptyState,stateToSheetPayload} from '../js/state.js';
const code=readFileSync(new URL('../apps-script/Code.gs',import.meta.url),'utf8');
const blob=b=>({getBytes:()=>Buffer.from(b),getDataAsString:()=>Buffer.from(b).toString()});
function init(){
 const p=new Map([['other','untouched']]),triggers=[],sheets={};
 const props={getProperties:()=>Object.fromEntries(p),getProperty:k=>p.get(k),setProperty:(k,v)=>p.set(k,v),getKeys:()=>[...p.keys()],deleteProperty:k=>p.delete(k),setProperties:obj=>Object.entries(obj).forEach(([k,v])=>{assert.ok(v.length<9000);p.set(k,v)})};
 const ss={getSpreadsheetTimeZone:()=>'Europe/Prague',getSheetByName:n=>({getLastRow:()=>sheets[n].length,getLastColumn:()=>sheets[n][0].length,getRange:()=>({getValues:()=>structuredClone(sheets[n])})})};
 const ctx=vm.createContext({
 SpreadsheetApp:{getActiveSpreadsheet:()=>ss,getUi:()=>({showModalDialog(){}})},
 HtmlService:{createHtmlOutput:()=>({setHeight(){}})},
 Utilities:{getUuid:()=>crypto.randomUUID(),newBlob:blob,gzip:b=>blob(gzipSync(b.getBytes())),ungzip:b=>blob(gunzipSync(b.getBytes())),base64Encode:v=>v.toString('base64'),base64Decode:v=>Buffer.from(v,'base64')},
 PropertiesService:{getUserProperties:()=>props,getScriptProperties:()=>({getProperty:()=> 'mobile'})},
 LockService:{getScriptLock:()=>({waitLock(){},releaseLock(){}})},
 ScriptApp:{getProjectTriggers:()=>triggers,newTrigger:name=>({timeBased:()=>({everyMinutes:n=>({create(){assert.equal(n,5);triggers.push({getHandlerFunction:()=>name})}})})}),deleteTrigger:t=>triggers.splice(triggers.indexOf(t),1)},
 ContentService:{MimeType:{JSON:'json'},createTextOutput:s=>({setMimeType:()=>s})}
 });
 vm.runInContext(code,ctx);
 const {SHEETS,HEADERS}=vm.runInContext('({SHEETS,HEADERS})',ctx);
 for(const [k,rows] of Object.entries(stateToSheetPayload(createEmptyState(true)))){
   const h=[...HEADERS[k],'Soukromé'];sheets[SHEETS[k]]=[h,...rows.map(r=>h.map(f=>['Sparing','Soukromé'].includes(f)?'NEODESLAT':(r[f]??'')))];
 }
 sheets.Profil.push(['tajne','','','NEODESLAT']);
 const original=JSON.stringify(sheets);
 ctx.spinlabHlasZapnout();
 assert.equal(JSON.stringify(sheets),original);
 const key=p.get('SPINLAB_VOICE_1_key');
 const post=body=>JSON.parse(ctx.doPost({postData:{contents:JSON.stringify(body)}}));
 const snap=(voiceKey=key)=>post({action:'voice_snapshot_v1',voiceKey});
 return {ctx,p,triggers,sheets,post,snap,key};
}
test('Jeden spouštěč, žádné zápisy do sešitu, odvolání klíče',()=>{
 const {ctx,triggers,p,snap,key}=init();ctx.spinlabHlasZapnout();assert.equal(triggers.length,1);assert.equal(p.get('SPINLAB_VOICE_1_key'),key);
 assert.ok(snap().data.treninky.length);ctx.spinlabHlasVypnout();assert.equal(snap().ok,false);assert.equal(triggers.length,0);assert.deepEqual([...p],[['other','untouched']]);
});
test('Oddělené klíče telefonu a hlasu',()=>{
 const {key,snap,post}=init();assert.equal(snap('mobile').ok,false);assert.equal(snap('0'.repeat(64)).ok,false);
 assert.equal(post({action:'push',token:key}).ok,false);
});
test('Nezahrnuje ostatní sloupce, sparinga a cizí údaje profilu',()=>{
 const {snap}=init();assert.ok(snap().data.profil.length);assert.ok(!JSON.stringify(snap()).includes('NEODESLAT'));
});
test('Vadné záhlaví nepřepíše poslední přehled, další obnova načte změnu',()=>{
 const {sheets,ctx,snap}=init(),before=snap();
 sheets.Cíle[0][0]='chyba';assert.throws(()=>ctx.spinlabHlasObnovit());assert.deepEqual(snap(),before);
 sheets.Cíle[0][0]='ID';sheets.Tréninky[1][5]='nový název';ctx.spinlabHlasObnovit();assert.equal(snap().data.treninky[0].Název,'nový název');
});

test('Obnova uklidí staré bloky, chybný klíč neprozradí stav zámku',()=>{
  const {ctx,p,snap}=init();
  const prefix='SPINLAB_VOICE_1_'+p.get('SPINLAB_VOICE_1_active');
  p.set(prefix+'24','unused');
  ctx.spinlabHlasObnovit();
  ctx.spinlabHlasObnovit();
  assert.ok(!p.has(prefix+'24'));
  p.delete(prefix+'0');
  assert.equal(snap().error,'voice_storage');
  ctx.LockService.getScriptLock=()=>({waitLock(){throw Error('timeout')}});
  assert.equal(snap().error,'voice_busy');
  assert.equal(snap('b'.repeat(64)).error,'voice_unavailable');
});
