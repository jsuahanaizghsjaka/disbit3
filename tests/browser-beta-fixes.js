// Core daily flow on the isolated fixture server (port 3337): form, marathon, one-tap marks, counter.
async page => {
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  const assert=(ok,message)=>{if(!ok)throw Error(message);};
  await page.goto('http://127.0.0.1:3337');
  await page.evaluate(()=>{
    localStorage.clear();localStorage.setItem('disbit_intro_v1','1');
    localStorage.setItem('disbit_token_v1','1'.repeat(64));localStorage.setItem('disbit_owner_v1','beta_tester');
    localStorage.setItem('disbit_auth_user_v1',JSON.stringify({id:1,login:'beta_tester',emailVerified:true}));
  });
  await page.reload();await page.waitForFunction(()=>myLogin==='beta_tester'&&habits.length>=3);
  await page.setViewportSize({width:390,height:844});

  // A promise without money is saved with an ordinary press.
  await page.click('#btn-add');await page.click('#create-promise');
  assert(await page.locator('#f-min').isVisible(),'Minimum hidden');
  await page.click('#btn-save');
  assert(await page.locator('#f-name').getAttribute('aria-invalid')==='true'&&await page.locator('#add-overlay').isVisible(),'Empty name must be marked');
  await page.fill('#f-name','Тихая прогулка');await page.fill('#f-min','Выйти на пять минут');
  await page.screenshot({path:'test-results/beta-form-mobile.png'});
  await page.click('#btn-save');
  await page.waitForFunction(()=>habits.some(h=>h.name==='Тихая прогулка'));
  await page.locator('#add-overlay').waitFor({state:'hidden'});

  // Two marathons: ready lengths and a custom one.
  await page.click('#dock [data-screen="marathon"]');
  for(const [name,id,steps] of [['Пустынный путь с очень длинным названием марафона','beta-check',7],['Водный маршрут','beta-count',45]]) {
    await page.setViewportSize({width:id==='beta-check'?320:390,height:844});
    await page.click('#btn-goal-add');
    await page.click('#g-save');
    assert(await page.locator('#g-name').getAttribute('aria-invalid')==='true','Empty goal must be marked');
    await page.fill('#g-name',name);await page.check(`#goal-habit-list [value="${id}"]`);
    if(steps===7) await page.click('[data-steps="7"]');
    else { await page.click('[data-steps="custom"]');await page.fill('#g-steps',String(steps)); }
    await page.click('#g-save');await page.locator('#goal-overlay').waitFor({state:'hidden'});
    assert(await page.evaluate(([name,steps])=>goals.some(g=>g.name===name&&g.steps===steps),[name,steps]),'Marathon not saved: '+name);
    const notice=page.locator('.toast');
    assert(await notice.evaluate(el=>el.getBoundingClientRect().bottom<=document.querySelector('#dock').getBoundingClientRect().top),'toast overlaps dock');
  }
  assert(await page.locator('#walker .walker-card:visible').count()===1,'One scene expected');
  assert(await page.locator('#goal-list [data-gselect]').count()===await page.evaluate(()=>goals.length-1),'Other marathons must be rows: '+await page.locator('#goal-list').innerText()+JSON.stringify(await page.evaluate(()=>goals)));
  await page.screenshot({path:'test-results/beta-marathons-mobile.png'});
  await page.click('#open-avatar');
  await page.locator('#gear-picker [data-gear="cap"]').click();
  assert(await page.locator('.traveler-cap').count()>0,'Cap drawing missing');
  await page.evaluate(()=>openDaySheet(dateKey(addDays(new Date(),-1))));
  assert(await page.locator('#day-body button').count()===0,'Past controls exposed');
  await page.evaluate(()=>closeSheet('day-overlay'));

  // One tap marks the day; the proof is not requested without money; undo is offered.
  await page.click('#dock [data-screen="today"]');
  await page.click('[data-check="beta-check"]');
  await page.waitForFunction(()=>isDoneToday(habits.find(h=>h.id==='beta-check')));
  assert(await page.locator('#proof-overlay').isHidden(),'Proof requested without a money hold');
  await page.locator('.toast button').click();
  await page.waitForFunction(()=>!isDoneToday(habits.find(h=>h.id==='beta-check')));
  await page.click('[data-check="beta-check"]');
  await page.waitForFunction(()=>isDoneToday(habits.find(h=>h.id==='beta-check'))&&!pendingHabitMarks.size);
  await page.reload();await page.waitForFunction(()=>habits.some(h=>h.id==='beta-check')&&myLogin==='beta_tester'&&!supportSyncBusy);
  assert(await page.evaluate(()=>isDoneToday(habits.find(h=>h.id==='beta-check'))),'Completion lost on reload');
  assert(await page.evaluate(()=>habits.find(h=>h.name==='Тихая прогулка').min==='Выйти на пять минут'),'Minimum lost on reload');
  assert(await page.evaluate(()=>goals.length===2),'Marathons lost on reload');

  // Counter: incomplete before its target, done at the target.
  const plus=page.locator('.habit[data-hid="beta-count"] .count-stepper button').last();
  const target=await page.evaluate(()=>habits.find(h=>h.id==='beta-count').goal.target);
  await plus.click();
  await page.waitForFunction(()=>habits.find(h=>h.id==='beta-count').counts[TODAY]===1);
  assert(await page.evaluate(()=>!isDoneToday(habits.find(h=>h.id==='beta-count'))),'Counter done too early');
  for(let i=1;i<target;i++) await plus.click();
  await page.waitForFunction(()=>isDoneToday(habits.find(h=>h.id==='beta-count')));
  for(const width of [320,390,1280]) {
    await page.setViewportSize({width,height:900});
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'Horizontal overflow '+width);
  }
  await page.screenshot({path:'test-results/beta-dashboard-desktop.png'});
  assert(!errors.length,'Browser errors: '+errors.join('; '));
  return {passed:true,errors};
}
