import test from 'node:test';
import assert from 'node:assert/strict';
import { createEmptyState, extractCanonicalSnapshot, stateToSheetPayload, computePayloadHashes } from '../js/state.js';
import { mergeStatesThreeWay } from '../js/sync.js';

for (const hashes of [false,true]) test('First sync preserves both V-01 exercises and references, hashes=' + hashes, () => {
  const local = createEmptyState(true), remote = createEmptyState(true);
  for (const [s,name] of [[local,'BH'],[remote,'FH']]) {
    s.blocks.push({ id:'V-01', name, custom:true, active:true, plan:'VLASTNI' });
    s.problems.push({id:'PR0200', finding:name, drills:['V-01']});
    s.prepared.push({id:'P0200', name, blockIds:['V-01']});
    s.trainings.push({id:'TR0200', name, played:[{id:'V-01'}],counts:[['V-01',4,6]]});
    s.customPlans.push({id:'m20', name,list:[{id:'V-01',minutes:10}]});
  }
  local.marks=['V-01'];
  const lastWrittenHashes=hashes ? computePayloadHashes(stateToSheetPayload(remote)) : null;
  const {mergedState:s}=mergeStatesThreeWay(local,remote,{unionOnly:true,lastWrittenHashes});
  const bh=s.blocks.find(b=>b.name==='BH' && b.custom).id;
  assert.notEqual(bh,'V-01');
  assert.equal(s.blocks.find(b=>b.id==='V-01').name,'FH');
  assert.deepEqual(s.marks,[bh]);
  for(const [name,id] of [['BH',bh],['FH','V-01']]) {
    assert.equal(s.prepared.find(p=>p.name===name).blockIds[0],id);
    assert.equal(s.problems.find(p=>p.finding===name).drills[0],id);
    assert.equal(s.customPlans.find(p=>p.name===name).list[0].id,id);
    assert.equal(s.trainings.find(x=>x.name===name).played[0].id,id);
    assert.equal(s.trainings.find(x=>x.name===name).counts[0][0],id);
  }
  assert.equal(local.marks[0],'V-01');
});

test('Two edits to the same training note still require a decision',()=>{
  const local=createEmptyState(true), baseSnapshot=extractCanonicalSnapshot(local), remote=structuredClone(local);
  local.trainings[0].notes='BH';
  remote.trainings[0].notes='FH';
  const merge=mergeStatesThreeWay(local,remote,{baseSnapshot});
  assert.ok(merge.fieldConflicts.some(c=>c.id===local.trainings[0].id && c.field==='notes'));
});

test('Dvě zařízení přidají různé V-01 od společné revize',()=>{
 const local=createEmptyState(true), remote=structuredClone(local), baseSnapshot=extractCanonicalSnapshot(local);
 for(const [s,name] of [[local,'BH'],[remote,'FH']]){
   s.blocks.push({id:'V-01',plan:'VLASTNI',name,custom:true,active:true,minutes:10});
 }
 const hashes=computePayloadHashes(stateToSheetPayload(remote));
 const {mergedState,fieldConflicts}=mergeStatesThreeWay(local,remote,{baseSnapshot,lastWrittenHashes:hashes,currentHashes:hashes});
 assert.ok(fieldConflicts.length>0 || (mergedState.blocks.some(x=>x.name==='FH')&&mergedState.blocks.some(x=>x.name==='BH')));
});
