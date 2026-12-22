const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const vm=require('node:vm');
test('Mini App: готовность до загрузки SDK, повтор при зависании, восстановление',async()=>{
 const {launchCode,launchHtml,launchHash}=await import('../backend/lib/telegram-launch.js');
 const {securityHeaders}=await import('../backend/lib/http-security.js');
 const headers={};
 securityHeaders({path:'/tg/'},{set:(k,v)=>headers[k]=v},()=>{});
 assert.equal(launchHash,createHash('sha256').update(launchHtml.match(/<script>([\s\S]*?)<\/script>/)[1]).digest('base64'));
 assert.ok(headers['Content-Security-Policy'].includes("script-src 'self' 'sha256-"+launchHash+"';"));
 const events=[],box={remove(){this.gone=true}},message={},retry={hidden:true};
 let timeout, reload=0, cleared=false;
 const ctx={document:{getElementById:id=>({'tg-launch':box,'tg-launch-message':message,'tg-launch-retry':retry})[id]},
  setTimeout:(f,ms)=>{assert.equal(ms,10000);timeout=f;return 1},clearTimeout:()=>{cleared=true},
  location:{reload:()=>reload++},TelegramWebviewProxy:{postEvent:(e)=>events.push(e)}};
 ctx.window=ctx;
 vm.runInNewContext(launchCode,ctx);
 assert.equal(events[0],'web_app_ready');
 timeout();assert.equal(retry.hidden,false);assert.match(message.textContent,/TG-BOOT/);
 retry.onclick();assert.equal(reload,1);
 ctx.disbitLaunchDone();assert.ok(cleared && box.gone);
});

test('Mini App: страницы уведомлений, локальный SDK, стили и скрипты приложения',async t=>{
 const {spawn}=require('node:child_process');
 const {join}=require('node:path');
 const {setTimeout:pause}=require('node:timers/promises');
 const port=String(30000+process.pid%20000);
 const child=spawn(process.execPath,[join(__dirname,'telegram-fixture.mjs')],{
   env:{PATH:process.env.PATH,HOME:process.env.HOME,PORT:port},stdio:['ignore','ignore','inherit']
 });
 t.after(()=>child.kill());
 const root='http://127.0.0.1:'+port;
 let home;
 for(let i=0;i<80 && !home;i++){
   await pause(100);
   home=await fetch(root).catch(()=>null);
 }
 assert.ok(home?.ok);
 assert.doesNotMatch(await home.text(),/id="tg-launch"/);
 const redirect=await fetch(root+'/tg?startapp=pn_x',{redirect:'manual'});
 assert.equal(redirect.headers.get('location'),'/tg/?startapp=pn_x');
 for(const suffix of ['','?startapp=pn_x','?startapp=day_2026-12-19']){
   const response=await fetch(root+'/tg/'+suffix);
   assert.ok(response.ok);
   assert.equal(response.headers.get('cache-control'),'no-store');
   const html=await response.text();
   const order=['id="tg-launch"','vendor/telegram-web-app.js','platform-telegram.js','rel="stylesheet"'].map(x=>html.indexOf(x));
   assert.ok(order.every((x,i)=>x>=0 && (!i || x>order[i-1])));
   const code=html.match(/<script>([\s\S]*?)<\/script>/)[1];
   assert.ok(response.headers.get('content-security-policy').includes('sha256-'+createHash('sha256').update(code).digest('base64')));
   if(suffix) continue;
   const scripts=[...html.matchAll(/<script[^>]*\bsrc="([^"]+)"/g)].map(m=>m[1]);
   assert.ok(scripts.length>=17);
   for(const src of scripts){
     const url=new URL(src,response.url);
     assert.equal(url.origin,root);
     const asset=await fetch(url);
     assert.ok(asset.ok,src);
     assert.match(asset.headers.get('content-type'),/javascript/);
     await asset.arrayBuffer();
   }
 }
});
