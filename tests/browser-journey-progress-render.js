// Synthetic in-memory data only; no production account or mutations.
async page => {
  const errors=[]; page.on('pageerror',e=>errors.push(e.message));
  await page.goto('http://127.0.0.1:3399/');
  const result=await page.evaluate(() => {
    habits=[{id:'synthetic-habit',name:'Тест',goal:{type:'check'},schedule:[0,1,2,3,4,5,6],
      history:{'2026-01-01':true,'2026-01-02':'skip','2026-01-03':'min'},counts:{}}];
    goals=[
      {id:'finished',name:'Завершённый',steps:2,startedAt:'2026-01-01',habitIds:['synthetic-habit']},
      {id:'manual',name:'Ручной',progress:30},
      {id:'in-progress',name:'Текущий',steps:10,startedAt:'2026-01-01',habitIds:['synthetic-habit']},
      {id:'other',name:'Второй',steps:20,startedAt:'2026-01-01',habitIds:['synthetic-habit']}
    ];
    profile.activeGoal='in-progress';
    renderGoals();
    const ids=(list,attr)=>[...document.querySelectorAll(`#${list} [data-${attr}]`)].map(b=>b.dataset[attr]);
    const groups={others:ids('goal-list','gselect'),finished:ids('finished-list','gresult'),manual:document.querySelectorAll('#manual-list .manual-goal').length};
    const before=document.querySelector('[data-gselect="other"] small').textContent;
    habits[0].history['2026-01-04']=true; renderGoals();
    const after=document.querySelector('[data-gselect="other"] small').textContent;
    return {groups,active:activeJourney().id,before,after};
  });
  const ok=JSON.stringify(result.groups)===JSON.stringify({others:['other'],finished:['finished'],manual:1})
    && result.active==='in-progress' && result.before.includes('2 из 20') && result.after.includes('3 из 20');
  if(!ok||errors.length) throw Error(JSON.stringify({result,errors}));
  return {ok:true,...result};
}
