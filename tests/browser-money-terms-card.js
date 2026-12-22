// A promise without accepted money terms says so plainly; money is switched on only
// through the form with an explicit consent (tests/money-live-fixture.mjs on :3421).
async page => {
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('http://localhost:3421/');
  await page.evaluate(() => { localStorage.clear(); localStorage.setItem('disbit_intro_v1', '1');
    localStorage.setItem('disbit_token_v1', '1'.repeat(64)); localStorage.setItem('disbit_owner_v1', 'payer');
    localStorage.setItem('disbit_auth_user_v1', JSON.stringify({ id: 1, login: 'payer', emailVerified: true })); });
  await page.goto('http://localhost:3421/?account=1');
  await page.waitForFunction(() => wallet?.payments?.live === true && habits.some(h => h.id === 'run'));
  const result = {};
  await page.click('[data-stats="run"]');
  await page.waitForSelector('#hstat-overlay:not([hidden])');
  result.saysNoMoney = (await page.textContent('#hstat-body')).includes('без денег');
  await page.click('#hstat-edit');
  await page.waitForSelector('#add-overlay:not([hidden])');
  await page.click('#money-step summary');
  result.consentNeeded = await page.evaluate(() => !document.getElementById('money-terms').hidden && !document.getElementById('f-money-accept').checked);
  await page.fill('#f-amount', '150');
  result.stillOff = (await page.textContent('#money-step-state')).includes('Нужно согласие');
  await page.check('#f-money-accept');
  await page.evaluate(() => submitHabit());   // the real button needs a press-and-hold
  await page.waitForFunction(() => (wallet?.terms || []).some(t => t.habitId === 'run' && t.amount === 15000), null, { timeout: 8000 });
  await page.evaluate(() => openHabitStats('run'));
  await page.waitForTimeout(400);
  result.showsAccepted = (await page.textContent('#hstat-body')).replace(/\s+/g, ' ').includes('150 ₽ за пропуск');
  if (Object.values(result).some(v => !v) || errors.length) throw Error(JSON.stringify({ result, errors, body: await page.textContent('#hstat-body') }));
  return result;
}
