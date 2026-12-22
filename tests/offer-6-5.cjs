const { test } = require('node:test');
const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const { readFileSync, mkdtempSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { randomUUID } = require('node:crypto');

let core, settlement;
const agreement={agreementVersion:'draft-qa',agreementHash:'a'.repeat(64)};

function consent(weekTarget=0) {
 return {rule:'full-v1',amount:2000,effectiveDay:weekTarget?'2026-10-12':'2026-10-02',weekTarget,
   goalType:'check',goalTarget:1,schedule:[0,1,2,3,4,5,6]};
}
async function fixture() {
  core ||= await import('../backend/lib/money-core.js');
  settlement ||= await import('../backend/lib/money-settlement.js');
  const db=new DatabaseSync(join(mkdtempSync(join(tmpdir(),'disbit-money-')),'db.sqlite'));
  db.exec('PRAGMA foreign_keys=ON');
  db.exec(readFileSync(join(__dirname,'../backend/db/schema.sql'),'utf8'));
  db.exec('ALTER TABLE users ADD COLUMN time_zone TEXT');
  if (!db.prepare('PRAGMA table_info(completions)').all().some(c=>c.name==='minimum')) db.exec('ALTER TABLE completions ADD COLUMN minimum INTEGER NOT NULL DEFAULT 0');
  db.exec("ALTER TABLE habits ADD COLUMN archive_periods TEXT NOT NULL DEFAULT '[]'");
  db.exec(`INSERT INTO users(id,login,email,pass_hash,pass_salt,time_zone)
    VALUES(1,'payer','payer@example.invalid','hash','salt','Europe/Moscow');
    INSERT INTO wallets(user_id,balance) VALUES(1,99999999);
    INSERT INTO habits(id,user_id,name,schedule,stake_mode,stake_amount,stake_recipient,created_day)
    VALUES('habit-1',1,'Promise','[0,1,2,3,4,5,6]','money',20,'creators','2026-10-01')`);
  return db;
}
function payment(intent, id='payment-12345678901234567890') {
  return { id, amount:{value:((intent.amount+(intent.fee||0))/100).toFixed(2),currency:'RUB'},
    metadata:{disbit_intent:intent.id},status:'succeeded',paid:true,test:false,
    confirmation:{confirmation_url:'https://yookassa.ru/confirm/test'} };
}
function fund(db, amount, id) {
  const intent=core.openMoneyPayment(db,{userId:1,amount});
  const object=payment(intent,id);
  core.attachProviderPayment(db,intent.id,object);
  core.confirmProviderPayment(db,object);
  return {intent,object};
}


// Characterization only. Clause 6.5 requires separate product review before any new debit.
test('diagnostic: minimum with a proof pass, compare with clause 6.5',async t=>{
 const db=await fixture();
 try{

  fund(db,10000,'payment-65656565656565656565');
  settlement.acceptMoneyTerms(db,{userId:1,habitId:'habit-1',...agreement,consent:consent(),now:new Date('2026-10-01T12:00:00Z')});
  db.exec("INSERT INTO completions(habit_id,day,done,minimum) VALUES('habit-1','2026-10-02',1,1); INSERT INTO proof_skips(user_id,habit_id,day,month) VALUES(1,'habit-1','2026-10-02','2026-10')");
  const result=core.settleMoneyPenalty(db,{userId:1,habitId:'habit-1',day:'2026-10-02',today:'2026-10-03'});
  t.diagnostic(JSON.stringify({reason:result.reason,balance:core.moneyBalance(db,1).balance}));
  assert.equal(result.status,'paid','clause 6.5: minimum alone does not waive the penalty');
 }finally{db.close();}
});

test('clause 6.5: weekly goal must distinguish minimum and full completion',async()=>{
 const db=await fixture();
 try{
  fund(db,10000,'payment-65656565656565656566');
  db.exec("UPDATE habits SET week_target=3 WHERE id='habit-1'");
  settlement.acceptMoneyTerms(db,{userId:1,habitId:'habit-1',...agreement,consent:consent(3),now:new Date('2026-10-06T12:00:00Z')});
  db.exec("INSERT INTO completions(habit_id,day,done,minimum) VALUES('habit-1','2026-10-12',1,1); INSERT INTO proof_skips(user_id,habit_id,day,month) VALUES(1,'habit-1','2026-10-12','2026-10')");
  const result=core.settleMoneyPenalty(db,{userId:1,habitId:'habit-1',day:'2026-10-16',today:'2026-10-17'});
  assert.equal(result.status,'paid','weekly minimum cannot replace a full mark');
  assert.equal(core.moneyBalance(db,1).balance,8000);
 }finally{db.close();}
});
test('legacy consent never changes for old days or after a repeat request',async()=>{
 const db=await fixture();
 try{
  fund(db,10000,'payment-65656565656565656567');
  const args={userId:1,habitId:'habit-1',...agreement,now:new Date('2026-10-01T12:00:00Z')};
  const old=settlement.acceptMoneyTerms(db,args);
  assert.equal(settlement.acceptMoneyTerms(db,{...args,consent:consent()}).id,old.id);
  assert.equal(db.prepare('SELECT minimum_rule FROM money_terms').get().minimum_rule,0);
  db.exec("INSERT INTO completions(habit_id,day,done,minimum) VALUES('habit-1','2026-10-02',1,1); INSERT INTO proof_skips(user_id,habit_id,day,month) VALUES(1,'habit-1','2026-10-02','2026-10')");
  assert.equal(core.settleMoneyPenalty(db,{userId:1,habitId:'habit-1',day:'2026-10-02',today:'2026-10-03'}).reason,'completed-or-skipped');
  assert.equal(core.moneyBalance(db,1).balance,10000);
 }finally{db.close();}
});
test('reject mismatched snapshots without accepting a condition',async()=>{
 const db=await fixture();
 try{
  for(const change of [{rule:'other'},{amount:1000},{effectiveDay:'2026-10-01'},{schedule:[0]},{goalType:'count'},{goalTarget:2},{weekTarget:3}]){
   assert.throws(()=>settlement.acceptMoneyTerms(db,{userId:1,habitId:'habit-1',...agreement,consent:{...consent(),...change},now:new Date('2026-10-01T12:00:00Z')}),/mismatch/);
  }
  assert.equal(db.prepare('SELECT count(*) n FROM money_terms').get().n,0);
 }finally{db.close();}
});

async function withDaily(t, amount=10000) {
  const db=await fixture();
  t.after(()=>db.close());
  if(amount) fund(db,amount);
  settlement.acceptMoneyTerms(db,{userId:1,habitId:'habit-1',...agreement,consent:consent(),now:new Date('2026-10-01T12:00:00Z')});
  return db;
}
const cutoff=new Date('2026-10-02T21:00:00Z');

test('snapshot changes only at account midnight and reflects an idempotent correction',async t=>{
  const db=await withDaily(t);
  const {moneySnapshot}=await import('../backend/lib/money-live.js');
  const snapshot=()=>moneySnapshot(db,1,{live:true});
  assert.deepEqual(settlement.settleClosedMoneyDays(db,{now:new Date(+cutoff-1)}),[]);
  assert.equal(snapshot().terms[0].lastDay,null);
  assert.equal(settlement.settleClosedMoneyDays(db,{now:cutoff})[0].status,'paid');
  assert.deepEqual(settlement.settleClosedMoneyDays(db,{now:cutoff}),[]);
  const paid=snapshot();
  assert.equal(paid.terms[0].lastResult,'paid');
  assert.equal(paid.terms[0].lastDay,'2026-10-02');
  assert.equal(paid.balance,8000);
  assert.equal(paid.charged,2000);
  const id=db.prepare('SELECT id FROM money_penalties').get().id;
  core.correctMoneyPenalty(db,id);
  assert.equal(core.correctMoneyPenalty(db,id).duplicate,true);
  const fixed=snapshot();
  assert.equal(fixed.balance,10000);
  assert.equal(fixed.charged,0);
  assert.equal(fixed.terms[0].lastResult,'corrected');
});

test('await moderation without advancing cursor, retry once, no later debt',async t=>{
  const db=await withDaily(t,0);
  const {moneyTerms}=await import('../backend/lib/money-live.js');
  db.exec("INSERT INTO proofs(user_id,habit_id,day,file,status) VALUES(1,'habit-1','2026-10-02','test.png','pending')");
  assert.equal(settlement.settleClosedMoneyDays(db,{now:cutoff})[0].reason,'proof-pending');
  assert.equal(moneyTerms(db,1)[0].lastDay,null);
  assert.equal(moneyTerms(db,1)[0].pendingDay,'2026-10-02');
  assert.equal(moneyTerms(db,1)[0].fullRequired,true);
  db.exec("UPDATE proofs SET status='rejected'");
  assert.equal(settlement.settleClosedMoneyDays(db,{now:cutoff})[0].status,'insufficient');
  assert.equal(moneyTerms(db,1)[0].lastResult,'insufficient');
  assert.equal(moneyTerms(db,1)[0].pendingDay,null);
  fund(db,10000);
  assert.deepEqual(settlement.settleClosedMoneyDays(db,{now:cutoff}),[]);
  assert.equal(core.moneyBalance(db,1).balance,10000);
});

test('worker isolates malformed account and refund preflight scopes to one user',async t=>{
  const db=await withDaily(t);
  db.exec(`INSERT INTO users(id,login,email,pass_hash,pass_salt,time_zone)
    VALUES(2,'other','other@example.invalid','hash','salt','Europe/Moscow');
    INSERT INTO habits(id,user_id,name,schedule,stake_mode,stake_amount,stake_recipient,created_day)
    VALUES('other',2,'Other','[0,1,2,3,4,5,6]','money',20,'creators','2026-10-01')`);
  settlement.acceptMoneyTerms(db,{userId:2,habitId:'other',...agreement,consent:consent(),now:new Date('2026-10-01T12:00:00Z')});
  db.exec("UPDATE habits SET archive_periods='invalid' WHERE user_id=1");
  assert.throws(()=>settlement.settleClosedMoneyDays(db,{now:cutoff,userId:1}),SyntaxError);
  const failed=[];
  const results=settlement.settleClosedMoneyDays(db,{now:cutoff,onAccountError:e=>failed.push(e)});
  assert.equal(failed.length,1);
  assert.deepEqual(results.map(r=>r.userId),[2]);
  assert.equal(core.moneyBalance(db,1).balance,10000);
  db.exec("UPDATE habits SET archive_periods='[]' WHERE user_id=1");
  assert.equal(settlement.settleClosedMoneyDays(db,{now:cutoff,userId:1})[0].status,'paid');
  assert.deepEqual(settlement.settleClosedMoneyDays(db,{now:cutoff}),[]);
});

test('first consent binds the previewed zone only after validation, including a date boundary',async t=>{
  const db=await fixture();
  t.after(()=>db.close());
  db.exec('UPDATE users SET time_zone=NULL WHERE id=1');
  const {moneySnapshot}=await import('../backend/lib/money-live.js');
  const zone='America/Los_Angeles';
  const saved=()=>db.prepare('SELECT time_zone FROM users WHERE id=1').get().time_zone;
  assert.equal(moneySnapshot(db,1,{},zone).accountZone,zone);
  assert.equal(moneySnapshot(db,1,{},'invalid/zone').accountZone,'Europe/Moscow');
  assert.equal(saved(),null);
  const input={userId:1,habitId:'habit-1',...agreement,proposedZone:zone,consent:{...consent(),accountZone:zone},now:new Date('2026-10-01T22:00:00Z')};
  assert.throws(()=>settlement.acceptMoneyTerms(db,{...input,proposedZone:'America/New_York'}),/Consent mismatch/);
  assert.equal(saved(),null);
  db.exec("CREATE TRIGGER reject_test BEFORE INSERT ON money_terms BEGIN SELECT RAISE(ABORT,'test rollback'); END");
  assert.throws(()=>settlement.acceptMoneyTerms(db,input),/test rollback/);
  assert.equal(saved(),null);
  db.exec('DROP TRIGGER reject_test');
  assert.equal(settlement.acceptMoneyTerms(db,input).effectiveDay,'2026-10-02');
  assert.equal(saved(),zone);
  assert.equal(moneySnapshot(db,1,{},'Europe/Moscow').accountZone,zone);
  assert.deepEqual(settlement.settleClosedMoneyDays(db,{now:new Date('2026-10-03T06:59:59Z')}),[]);
  assert.equal(settlement.settleClosedMoneyDays(db,{now:new Date('2026-10-03T07:00:00Z')})[0].day,'2026-10-02');
});

test('a stale pending proof cannot reserve funds after the archived day was settled',async t=>{
  const db=await withDaily(t);
  const {refundHold,moneyTerms}=await import('../backend/lib/money-live.js');
  db.exec("INSERT INTO proofs(user_id,habit_id,day,file,status) VALUES(1,'habit-1','2026-10-02','test.png','pending')");
  assert.equal(refundHold(db,1,'2026-10-03'),2000);
  db.prepare('UPDATE habits SET archive_periods=?').run(JSON.stringify([{from:'2026-10-02'}]));
  assert.equal(settlement.settleClosedMoneyDays(db,{now:cutoff})[0].reason,'archived');
  assert.equal(moneyTerms(db,1)[0].pendingDay,null);
  assert.equal(refundHold(db,1,'2026-10-03'),0);
  assert.equal(core.moneyBalance(db,1).balance,10000);
});

test('clause 6.7: technical failure pauses automatic debit for that day only',async t=>{
  const db=await withDaily(t);
  db.exec("INSERT INTO money_proof_incidents(terms_id,day,reason) SELECT id,'2026-10-02','file-store' FROM money_terms");
  assert.equal(settlement.settleClosedMoneyDays(db,{now:cutoff})[0].reason,'manual-review');
  assert.equal(core.moneyBalance(db,1).balance,10000);
  assert.deepEqual(settlement.settleClosedMoneyDays(db,{now:cutoff}),[]);
  const next=settlement.settleClosedMoneyDays(db,{now:new Date(+cutoff+86400000)});
  assert.equal(next[0].day,'2026-10-03');assert.equal(next[0].status,'paid');
  assert.equal(core.moneyBalance(db,1).balance,8000);
});
