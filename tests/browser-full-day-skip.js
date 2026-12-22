// All requests target the disposable localhost fixture and its test account.
async page => {
  const errors=[]; page.on('pageerror',e=>errors.push(e.message));
  await page.goto('http://127.0.0.1:3399/');
  await page.evaluate(()=>{localStorage.setItem('disbit_token_v1','a'.repeat(64));localStorage.setItem('disbit_intro_v1','1')});
  await page.reload();
  await page.waitForFunction(()=>authUser?.login==='tester'&&!supportSyncBusy);
  await page.evaluate(async()=>{
    for(const id of ['synthetic-day-a','synthetic-day-b']) {
      const created=await apiCallStrict('POST','/habits',{id,name:id,createdAt:TODAY,schedule:[0,1,2,3,4,5,6],goal:{type:'check'}});
      if(created.error) throw Error(created.error);
    }
    habits=await apiCallStrict('GET','/habits?includeArchived=1'); habits.forEach(migrate);
    switchScreen('today'); renderToday();
  });
  await page.click('#today-menu-btn'); await page.click('#today-skip');
  await page.locator('#confirm-dialog[open]').waitFor();
  const text=await page.textContent('#confirm-dialog');
  if(!text.includes('synthetic-day-a')||!text.includes('деньги не спишутся')) throw Error('Confirmation must name the promises: '+text);
  await page.click('#confirm-dialog [value="confirm"]');
  await page.waitForFunction(()=>habits.filter(h=>h.id.startsWith('synthetic-day')).every(h=>h.history[TODAY]==='skip'));
  const result=await page.evaluate(async()=>{
    const quota=await apiCallStrict('GET','/habits/skips/quota'), reloaded=await apiCallStrict('GET','/habits?includeArchived=1');
    return {used:quota.used,reloaded:['synthetic-day-a','synthetic-day-b'].map(id=>reloaded.find(h=>h.id===id)?.history[TODAY])};
  });
  if(result.used!==1||result.reloaded.some(x=>x!=='skip')||errors.length) throw Error(JSON.stringify({result,errors}));
  return {ok:true,...result};
}
