// Серверные приёмки ТЗ от 22.12.2026: минимум и удержание, приглашение без денег,
// связь по id, заявки, страница 404. Свой сервер и своя база, без сети.
const {test,before,after}=require('node:test');
const assert=require('node:assert/strict');
const {spawn}=require('node:child_process');
const path=require('node:path');
const A='1'.repeat(64),B='2'.repeat(64),C='3'.repeat(64);
const origin='http://127.0.0.1:3441';
let server;
const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Moscow'}).format(new Date());
const call=async(method,route,body,token=A)=>{
  const r=await fetch(origin+'/api'+route,{method,headers:{'Content-Type':'application/json',Authorization:'Bearer '+token,'X-Time-Zone':'Europe/Moscow'},body:body===undefined?undefined:JSON.stringify(body)});
  const text=await r.text();return {status:r.status,body:text?JSON.parse(text):null};
};
before(async()=>{
  server=spawn(process.execPath,[path.join(__dirname,'fixture-server.mjs')],{env:{...process.env,PORT:'3441'},stdio:['ignore','pipe','pipe']});
  await new Promise((resolve,reject)=>{const t=setTimeout(()=>reject(Error('startup')),15000);
    server.stdout.on('data',d=>{if(String(d).includes('localhost:3441')){clearTimeout(t);resolve();}});server.once('exit',()=>reject(Error('exit')));});
});
after(()=>server?.kill());

test('приглашение показывает условия, деньги другу не переносит, связь переживает переименование',async()=>{
  await call('POST','/habits',{id:'pair-a',name:'Бег утром',min:'10 минут',schedule:[0,2,4],goal:{type:'count',target:3,unit:'км'},stake:{mode:'money',amount:100,recipient:'creators'}});
  const {body:{code}}=await call('POST','/invites',{habitId:'pair-a'});
  const preview=(await call('GET','/invites/'+code,undefined,B)).body;
  assert.deepEqual([preview.schedule,preview.goal,preview.min],[[0,2,4],{type:'count',target:3,unit:'км'},'10 минут']);
  const accepted=await call('POST',`/invites/${code}/accept`,{},B);
  assert.equal(accepted.status,200);assert.equal(accepted.body.habit.stake.amount,0);
  const mine=accepted.body.habit;
  assert.equal((await call('PUT','/habits/'+mine.id,{...mine,name:'Пробежка'},B)).status,200);
  assert.equal((await call('PUT',`/habits/${mine.id}/day/${today}`,{done:true,count:3},B)).status,200);
  const friend=(await call('GET','/friends')).body.friends.find(f=>f.login==='beta_friend');
  assert.equal(friend.linked['pair-a'].name,'Пробежка');
  assert.equal(friend.linked['pair-a'].today,true);
  assert.equal(friend.linked['pair-a'].week,1);
  assert.equal(friend.linked['pair-a'].last7.at(-1),true);
});

test('удаление друга снимает совместность у обоих, старая копия её не возвращает',async()=>{
  const theirs=(await call('GET','/habits',undefined,B)).body.find(h=>h.buddy==='beta_tester');
  assert.equal((await call('DELETE','/friends/beta_friend')).status,200);
  for(const token of [A,B])assert.ok((await call('GET','/habits',undefined,token)).body.every(h=>!h.buddy));
  await call('PUT','/habits/'+theirs.id,theirs,B);
  assert.equal((await call('GET','/habits',undefined,B)).body.find(h=>h.id===theirs.id).buddy,'');
  assert.equal((await call('POST','/invites',{habitId:'pair-a'})).status,201,'нового друга можно позвать');
});

test('отправленная заявка видна отправителю и отзывается',async()=>{
  assert.equal((await call('POST','/friends',{login:'skip_buyer'})).status,202);
  assert.deepEqual((await call('GET','/friends')).body.outgoing,[{login:'skip_buyer'}]);
  assert.deepEqual((await call('GET','/friends',undefined,C)).body.incoming,[{login:'beta_tester'}]);
  assert.equal((await call('DELETE','/friends/skip_buyer')).status,200);
  assert.deepEqual((await call('GET','/friends')).body.outgoing,[]);
  assert.deepEqual((await call('GET','/friends',undefined,C)).body.incoming,[]);
});

test('дата создания: будущее обрезается до сегодня, правка её не меняет',async()=>{
  const made=(await call('POST','/habits',{id:'future',name:'Завтра',createdAt:'2099-01-01'})).body;
  assert.equal(made.createdAt,today);
  await call('PUT','/habits/future',{...made,createdAt:'2020-01-01'});
  assert.equal((await call('GET','/habits')).body.find(h=>h.id==='future').createdAt,today);
});

test('неверный адрес показывает свою страницу, api отвечает JSON',async()=>{
  const page=await fetch(origin+'/net-takoy');
  assert.equal(page.status,404);assert.match(await page.text(),/Такой страницы нет/);
  assert.equal((await call('GET','/net-takoy')).status,404);
});
