import test from 'node:test';
import assert from 'node:assert/strict';
import {nextCopy,copyChosen} from '../src/subscriptionCopy.mjs';
test('each tap requests only its chosen record',async()=>{
 const ids=[], got=[]; const read=async(op,method,body)=>{ids.push([op,method,body]);return {url:'https://fixture.invalid/'+op.split('=').at(-1)}};
 for(const id of [11,12]) assert.equal(await copyChosen(id,nextCopy(),()=>true,read,v=>got.push(v)),true);
 assert.deepEqual(ids,[['subscriptionLink&id=11','GET',null],['subscriptionLink&id=12','GET',null]]);
 assert.deepEqual(got,['https://fixture.invalid/11','https://fixture.invalid/12']);
});
test('late response for A cannot overwrite B',async()=>{
 let finish;const out=[]; const a=copyChosen(11,nextCopy(),()=>true,()=>new Promise(r=>finish=r),v=>out.push(v));
 await copyChosen(12,nextCopy(),()=>true,async()=>({url:'https://fixture.invalid/b'}),v=>out.push(v));finish({url:'https://fixture.invalid/a'});
 assert.equal(await a,false);assert.deepEqual(out,['https://fixture.invalid/b']);
});
test('invisible screen, invalid ID, absent link and denied read never copy',async()=>{
 const write=()=>assert.fail('never copy');const read=async()=>({url:'https://fixture.invalid/a'});assert.equal(await copyChosen(11,nextCopy(),()=>false,read,write),false);
 await assert.rejects(copyChosen('11&id=12',nextCopy(),()=>true,()=>assert.fail('never read'),write));
 await assert.rejects(copyChosen(11,nextCopy(),()=>true,async()=>({}),write));
 await assert.rejects(copyChosen(11,nextCopy(),()=>true,()=>Promise.reject(Error('denied')),write));
});
