const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const source=file=>fs.readFileSync(path.join(__dirname,'../frontend',file),'utf8');
const script=source('script.js');
function section(start,stop,src=script){
 const i=src.indexOf(start),j=src.indexOf(stop,i+1);
 assert.ok(i>=0 && j>i,start);return src.slice(i,j);
}
class Clock extends Date{constructor(...a){super(...(a.length?a:[2026,11,21,12]));}}
function setup(){
 const ctx=vm.createContext({Date:Clock,authToken:'qa',clientTimeZone:'Europe/Moscow',habits:[],goals:[]});
 vm.runInContext([
 section('function dateKey(', 'const SKIPS_KEY'),
 section('function habitPausedOn(', 'let pendingArchive',source('path-archive.js')),
 section('function isFlexible(', 'async function setDayMark('),
 section('function isMarathon(', 'function walkerFigure(')
 ].join('\n'),ctx);
 const h={id:'a',goal:{type:'check'},history:{},counts:{},createdAt:'2026-12-10',schedule:[0,1,2,3,4,5,6]};
 ctx.habits.push(h);return [ctx,h];
}
test('marathon: 100% only at the actual finish for all allowed lengths',()=>{
 const [c]=setup();
 for(let n=1;n<=999;n++){
  assert.equal(c.routePercent(n,n),100);
  assert.equal(c.routePercent(n+1,n),100);
  assert.ok(c.routePercent(n-1,n)<100);
 }
 assert.equal(c.routePercent(199,200),99);
 assert.equal(c.routePercent(998,999),99);
});
test('marathon: past and future, duplicate dates, skip, minimum and undo',()=>{
 const [c,h]=setup(),g={startedAt:'2026-12-19',habitIds:['a','a'],steps:2};
 h.history={'2026-12-18':true,'2026-12-19':'skip','2026-12-20':'min','2026-12-22':true};
 assert.equal(c.stepsDone(g),1);assert.equal(c.goalPct(g),50);
 h.history['2026-12-21']=true;assert.equal(c.goalPct(g),100);
 h.history['2026-12-21']=false;assert.equal(c.stepsDone(g),1);
 h.goal={type:'count',target:3};h.counts['2026-12-21']=2;assert.equal(c.stepsDone(g),1);
 h.counts['2026-12-21']=3;assert.equal(c.stepsDone(g),2);
 g.habitIds=[];assert.equal(c.stepsDone(g),0);
});
test('streak: open day, grace, reset, minimum, pause and undo',()=>{
 const [c,h]=setup();h.history={'2026-12-17':true,'2026-12-18':true,'2026-12-20':'min'};
 assert.equal(c.computeStreak(h),3);assert.equal(c.computeBestStreak(h),3);
 delete h.history['2026-12-20'];assert.equal(c.computeStreak(h),0);assert.equal(c.computeBestStreak(h),2);
 h.history['2026-12-19']='skip';assert.equal(c.computeStreak(h),2);
 h.history['2026-12-21']=true;assert.equal(c.computeStreak(h),3);
 delete h.history['2026-12-19'];h.archivePeriods=[{from:'2026-12-19',to:'2026-12-21'}];assert.equal(c.computeStreak(h),3);
});
test('weekly streak: optional days are neutral, two required misses break streak',()=>{
 const [c,h]=setup();h.createdAt='2026-12-14';h.weekTarget=2;h.history={'2026-12-14':true};
 assert.equal(c.computeStreak(h),1);
 h.weekTarget=3;assert.equal(c.computeStreak(h),0);
});
test('marathon flame: only the best linked streak, responds to undo and unlink',()=>{
 const [c,h]=setup(),g={steps:10,habitIds:['a','b']};
 h.history={'2026-12-21':true};
 const b={...h,id:'b',history:{'2026-12-19':true,'2026-12-20':true,'2026-12-21':true}};
 c.habits.push(b,{...b,id:'outside',history:{...b.history,'2026-12-18':true}});
 assert.equal(c.marathonStreak(g),3);
 delete b.history['2026-12-21'];assert.equal(c.marathonStreak(g),2);
 g.habitIds=['a'];assert.equal(c.marathonStreak(g),1);
 g.habitIds=[];assert.equal(c.marathonStreak(g),0);
});
