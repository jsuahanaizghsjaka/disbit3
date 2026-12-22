// Итог прошедших дней строится по отметкам с сервера, а не по старой копии.
// Only the disposable localhost:3337 fixture.
async page => {
  const assert=(value,message)=>{if(!value)throw Error(message);};
  await page.goto('http://localhost:3337');
  await page.evaluate(()=>{
    localStorage.setItem('disbit_intro_v1','1');
    localStorage.setItem('disbit_owner_v1','beta_tester');
    localStorage.setItem('disbit_token_v1','1'.repeat(64));
    localStorage.setItem('disbit_auth_user_v1',JSON.stringify({id:1,login:'beta_tester',emailVerified:true}));
    const ago=n=>dateKey(addDays(new Date(),-n));
    const habit=(id,name)=>({id,name,icon:'svg:i-book',schedule:[0,1,2,3,4,5,6],createdAt:ago(5),history:{},counts:{},bit:0,min:'',goal:{type:'check',target:1,unit:''},stake:{mode:'none',amount:0}});
    localStorage.setItem(STORAGE_KEY,JSON.stringify([habit('seen','Отмечено на телефоне'),habit('lost','Пропущено')]));
    localStorage.setItem(SETTLED_KEY,ago(2));
  });
  const remote=await page.evaluate(()=>{
    const list=JSON.parse(localStorage.getItem(STORAGE_KEY));
    list.find(h=>h.id==='seen').history={[dateKey(addDays(new Date(),-1))]:true};return list;
  });
  await page.route(/\/habits\?includeArchived=1/,route=>route.fulfill({json:remote}));
  const errors=[];page.on('pageerror',e=>errors.push(e.stack));
  await page.reload();
  await page.locator('#settle-overlay').waitFor({state:'visible'}).catch(()=>{throw Error(errors.join('|').slice(0,400)||'no summary');});
  const text=await page.locator('#settle-body').innerText();
  assert(text.includes('Пропущено'),'Missed promise is absent: '+text);
  assert(!text.includes('Отмечено на телефоне'),'Marked promise is shown as missed: '+text);
  return {settle:'fresh marks'};
}
