// Phase 00.2: abstract transaction/reader model, not a real database test.
import assert from 'node:assert/strict';

function legacyModel(){
  let next=99, cursor=99;
  const committed=[],seen=[];
  const begin=id=>({id,seq:++next});
  const commit=tx=>committed.push(tx);
  const pull=()=>{
    const rows=committed.filter(r=>r.seq>cursor).sort((a,b)=>a.seq-b.seq);
    for(const row of rows){seen.push(row.id);cursor=row.seq;}
    return rows.map(r=>r.id);
  };
  return {begin,commit,pull,seen};
}
const legacy=legacyModel();
const a=legacy.begin('A'),b=legacy.begin('B');
legacy.commit(b);
assert.deepEqual(legacy.pull(),['B']);
legacy.commit(a);
assert.deepEqual(legacy.pull(),[]);
assert.deepEqual(legacy.seen,['B']);

// Candidate abstract contract: per-owner writer holds a lock through commit
// or rollback; revision is part of transactional state, not a free sequence.
function serializedModel(){
  const owners=new Map();
  const get=owner=>{
    if(!owners.has(owner))owners.set(owner,{revision:0,pending:null,events:[]});
    return owners.get(owner);
  };
  return {
    begin(owner,id){
      const s=get(owner);
      if(s.pending)return null;
      return s.pending={owner,id,revision:s.revision+1};
    },
    finish(tx,commit){
      const s=get(tx.owner);
      assert.equal(s.pending,tx);
      if(commit){s.revision=tx.revision;s.events.push({...tx});}
      s.pending=null;
    },
    pull(owner,after=0){return get(owner).events.filter(e=>e.revision>after);}
  };
}
const model=serializedModel();
const first=model.begin('owner-A','A');
assert.equal(model.begin('owner-A','B'),null);
const other=model.begin('owner-B','other');
model.finish(other,true);
assert.deepEqual(model.pull('owner-A'),[]);
assert.deepEqual(model.pull('owner-B').map(e=>e.id),['other']);
model.finish(first,true);
assert.deepEqual(model.pull('owner-A').map(e=>e.id),['A']);
const second=model.begin('owner-A','B');
model.finish(second,true);
assert.deepEqual(model.pull('owner-A',1).map(e=>e.id),['B']);
const aborted=model.begin('owner-A','aborted');
model.finish(aborted,false);
const retry=model.begin('owner-A','retry');
assert.equal(retry.revision,3);
model.finish(retry,true);
assert.deepEqual(model.pull('owner-A',2).map(e=>e.id),['retry']);
console.log('CONNECTED_SYNC_ORDER_MODEL_PASS: reproduced lost legacy record; abstract serialized owner model preserves order, rollback and isolation.');
