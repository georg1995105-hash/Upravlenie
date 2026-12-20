"use strict";
const assert=require("node:assert/strict");
const {createFixture}=require(process.argv[2]);

async function check(){
 const t=createFixture();
 assert.deepEqual(await t.status(),{enabled:true,items:[]});
 assert.equal((await t.start({address:"198.51.100.1"})).reason,"case01");
 assert.equal((await t.start({address:"192.0.2.10",desiredPort:40221})).reason,"case02");
 const start=await t.start({address:"192.0.2.10"});
 assert.equal(start.port,40220);
 assert.equal((await t.start({address:"192.0.2.10"})).id,start.id);
 assert.equal((await t.start({address:"192.0.2.10",desiredPort:40224})).reason,"case03");
 assert.equal((await t.status()).items[0].stage,"prepare");
 assert.equal((await t.status()).items[0].state,"active");
 const last=(await t.status()).items;
 assert.equal(last.length,1); assert.equal(last[0].state,"ready"); assert.equal(last[0].stage,"done");
 t.setUnavailable(true);
 await assert.rejects(()=>t.status()); await assert.rejects(()=>t.start({address:"192.0.2.10"}));
 t.setUnavailable(false);
 assert.equal((await t.status()).items[0].state,"ready");
 const u=createFixture();
 await u.start({address:"192.0.2.11",desiredPort:40224});
 await u.status(); await u.status();
 const end=(await u.status()).items[0];
 assert.equal(end.state,"stopped"); assert.equal(end.reason,"case12"); assert.equal(end.port,40224);
}
check().then(()=>console.log("synthetic QA fixture: input, duplicate, stale, ready and rollback passed"),
 ()=>(console.error("synthetic QA fixture checks failed"),process.exitCode=1));
