// First run: three screens, a visible «Далее», then registration (local fixture only).
async page => {
  const assert=(ok,msg)=>{if(!ok)throw Error(msg)};
  const errors=[]; page.on('pageerror',e=>errors.push(e.message));
  const root='http://127.0.0.1:3470';
  const step=()=>page.locator('#intro').getAttribute('data-step');
  const fresh=async hash=>{
    await page.goto(root+'/#register');
    await page.evaluate(()=>{localStorage.clear();sessionStorage.clear()});
    await page.goto(root+'/'+hash); await page.reload();
    await page.locator('#intro:not([hidden])').waitFor();
  };
  await page.setViewportSize({width:390,height:844});
  await fresh('');
  assert(await page.locator('.intro-step').count()===3,'Intro must have three screens');
  assert(await step()==='welcome','Wrong first screen');
  await page.click('#intro-next'); assert(await step()==='cost','Next failed');
  assert((await page.locator('.intro-step:not([hidden])').innerText()).includes('Минимум спасает день'),'Price screen must explain the minimum');
  await page.keyboard.press('ArrowLeft'); assert(await step()==='welcome','Back by keyboard failed');
  await page.keyboard.press('ArrowRight'); await page.keyboard.press('ArrowRight'); assert(await step()==='journey','Forward by keyboard failed');
  assert((await page.locator('#intro-next').innerText())==='Дать слово и начать','Last action label');
  await page.waitForTimeout(500); await page.screenshot({path:'test-results/intro-last.png'});
  await page.click('#intro-next');
  await page.locator('#auth-overlay:not([hidden])').waitFor();
  assert(await page.locator('#auth-overlay').getAttribute('data-view')==='register','Registration missing');
  assert(await page.evaluate(()=>profile.intro.pledged&&localStorage.getItem('disbit_intro_v1')==='1'),'Pledge not saved');
  await page.goto(root+'/'); assert(await page.locator('#intro').isHidden(),'Intro repeats');
  for(const hash of ['#register','#register-email','#login']){
    await fresh(hash);
    await page.keyboard.press('Tab');
    assert(await page.evaluate(()=>['intro-next','intro-skip'].includes(document.activeElement.id)),'Controls not keyboard reachable');
    await page.click('#intro-skip');
    await page.locator('#intro').waitFor({state:'hidden'});
    assert(await page.evaluate(()=>localStorage.getItem('disbit_intro_v1')==='1' && !profile.intro.pledged),'Skip must not give a pledge');
  }
  await page.goto(root+'/intro-preview.html');
  await page.locator('#intro:not([hidden])').waitFor();
  await page.emulateMedia({reducedMotion:'reduce'});
  for(const [width,height] of [[320,568],[320,640],[360,800],[390,844],[844,390],[1280,900]]){
    await page.setViewportSize({width,height});
    await page.keyboard.press('ArrowLeft'); await page.keyboard.press('ArrowLeft');
    for(let i=0;i<3;i++){
      assert(await page.locator('#intro').evaluate(e=>e.scrollWidth<=e.clientWidth+1),'Horizontal overflow '+width+' screen '+i);
      await page.locator('#intro-next').scrollIntoViewIfNeeded();
      assert(await page.locator('#intro-next').evaluate(e=>{const r=e.getBoundingClientRect();return r.top>=0&&r.bottom<=innerHeight+1}),'Button clipped '+width+' screen '+i);
      if(i<2) await page.keyboard.press('ArrowRight');
    }
  }
  const context=await page.context().browser().newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
  try {
    const mobile=await context.newPage();
    await mobile.goto(root+'/intro-preview.html'); await mobile.locator('#intro:not([hidden])').waitFor();
    const cdp=await context.newCDPSession(mobile);
    await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:330,y:420}]});
    for(const x of [250,170,90]) await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x,y:420}]});
    await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
    assert(await mobile.locator('#intro').getAttribute('data-step')==='cost','Swipe failed');
    await mobile.reload(); await mobile.locator('#intro:not([hidden])').waitFor(); // raw CDP touches and taps do not mix
    await mobile.tap('#intro-next');
    await mobile.tap('#intro-next');
    await mobile.waitForFunction(()=>document.getElementById('intro').dataset.step==='journey');
    await mobile.tap('#intro-next');
    await mobile.waitForURL('**/#register');
  } finally { await context.close(); }
  assert(errors.length===0,errors.join('\n'));
  return {screens:3,next:true,skip:true,swipe:true,keyboard:true,errors:0};
}
