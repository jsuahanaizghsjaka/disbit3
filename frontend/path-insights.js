/* Visual spec 16–20. Derived views never change the underlying history. */
const calendarLabels = {done:'Всё выполнено', min:'Выполнен минимум', skip:'Пропуск дня', part:'Частично выполнено', fail:'Не выполнено', off:'Не запланировано', plain:'Ожидает выполнения', future:'Будущий день'};
function calendarStatus(d) {
  const key = dateKey(d), scheduled = habits.filter(h => h.createdAt <= key && isScheduledOn(h,d));
  if (key > TODAY) return 'future';
  if (!scheduled.length) return 'off';
  const covered = scheduled.every(h => doneOn(h,key) || isSkipOn(h,key));
  if (covered && scheduled.some(h => isSkipOn(h,key))) return 'skip';
  if (covered && scheduled.some(h => isMinOn(h,key))) return 'min';
  if (covered) return 'done';
  if (scheduled.some(h => doneOn(h,key) || isSkipOn(h,key))) return 'part';
  return key < TODAY && scheduled.some(h => isRequiredOn(h,d)) ? 'fail' : 'plain';
}
function calendarDayDescription(key) {
  const scheduled = habits.filter(h => h.createdAt <= key && isScheduledOn(h,keyToDate(key)));
  return `${formatDay(key)}: ${calendarLabels[calendarStatus(keyToDate(key))]}. Выполнено ${scheduled.filter(h=>doneOn(h,key)).length} из ${scheduled.length}; пропусков ${scheduled.filter(h=>isSkipOn(h,key)).length}.`;
}
function renderStatsText() {
  const monday = weekStartOf(new Date());
  const box=document.getElementById('heatmap-text');
  const pool=hmFilter==='all'?habits:habits.filter(h=>h.id===hmFilter);
  box.innerHTML=Array.from({length:HEATMAP_WEEKS*7},(_,i)=>{
    const d=addDays(monday,-7*(HEATMAP_WEEKS-1)+i), key=dateKey(d);
    if(key>TODAY) return '';
    const scheduled=pool.filter(h=>h.createdAt<=key && isScheduledOn(h,d));
    return `<li>${formatDay(key)}: ${scheduled.length ? `${scheduled.filter(h=>doneOn(h,key)).length} из ${scheduled.length}` : 'нет плана'}</li>`;
  }).join('');
}
let walletLoading=false, walletError='', walletRequest=0, topupBusy=false;
let topupUncertain=false, paymentReturnNotice='';
function paymentKey() { return `disbit-payment:${authUser?.id || authUser?.login || 'local'}`; }
function pendingPayment() { try { return JSON.parse(sessionStorage.getItem(paymentKey())); } catch { return null; } }
function operationStatus(op) {
  if(op.type==='charge'&&op.status==='failed'&&op.provider==='yookassa') return 'Не удержано: не хватило депозита';
  if(op.type==='refund'&&op.status==='pending') return 'Отправляется на карту';
  return ({done:'Проведено',succeeded:'Проведено',created:'Создано',pending:'Ожидает подтверждения',failed:'Не выполнено',partial:'Возвращено частично',cancelled:'Отменено',canceled:'Отменено'})[op.status] || 'Статус не получен';
}
// Live deposit through the Disbit YooKassa shop (server PAYMENTS_PROVIDER=yookassa).
function liveMoney() { return !!wallet?.payments?.live; }
function legalCurrent() { return wallet?.legal?.current!==false; }
function liveTopupKey() { return `disbit-live-topup:${authUser?.id || authUser?.login || 'local'}`; }
function liveTopupRequest() { try { return JSON.parse(localStorage.getItem(liveTopupKey())); } catch { return null; } }
function setLiveTopupRequest(value) { try { value?localStorage.setItem(liveTopupKey(),JSON.stringify(value)):localStorage.removeItem(liveTopupKey()); } catch {} }
let operationDateZone;
let operationDateFormatter;
function operationDate(value) {
  if(!value) return 'Дата не получена';
  const d=new Date(value.includes('T') ? value : value.replace(' ','T')+'Z');
  if (Number.isNaN(d.valueOf())) return 'Дата не получена';
  if (!operationDateFormatter || operationDateZone !== clientTimeZone) {
    operationDateZone = clientTimeZone;
    operationDateFormatter = new Intl.DateTimeFormat('ru-RU',{timeZone:clientTimeZone,day:'numeric',month:'long',year:'numeric',hour:'2-digit',minute:'2-digit'});
  }
  return operationDateFormatter.format(d);
}
function operationDay(value) { return operationDate(value).replace(/ \d{4} г\..*$/,''); }
function operationName(op) { return op.type==='topup'?'Пополнение':op.type==='charge'?'Удержание за пропуск':op.type==='refund'?'Возврат на карту':op.type==='correction'?'Возврат удержания':'Операция'; }
function operationSettled(op) { return op.status==='done'||op.status==='succeeded'; }
function operationAmount(op) {
  const amount=rub(Math.abs(op.amount));
  if(!operationSettled(op)) return amount;
  return `${op.amount>0?'+':op.amount<0?'−':''}${amount}`;
}
function operationAmountClass(op) { return !operationSettled(op)?'neutral':op.amount>0?'plus':''; }
function operationRow(op,index) {
  const name=op.meta?.name, day=/^\d{4}-\d{2}-\d{2}$/.test(op.meta?.day||'')?formatDayLong(op.meta.day).replace(/^[^,]+, /,''):'';
  const title=name||operationName(op);
  const about=name?(op.type==='charge'?`Пропуск ${day||operationDay(op.created_at)}`:`${operationName(op)}, ${operationDay(op.created_at)}`):operationDay(op.created_at);
  const state=operationSettled(op)?'':' · '+operationStatus(op);
  return `<button class="menu-row operation-row" type="button" data-operation="${index}"><span><b>${escapeHtml(title)}</b><small>${escapeHtml(about+state)}</small></span><span class="menu-value ledger-amount ${operationAmountClass(op)}">${operationAmount(op)}</span></button>`;
}
let operationHistory=[], operationHistoryOffset=0, operationHistoryHasMore=false;
let operationHistoryLoading=false, operationHistoryError='', operationHistoryRequest=0, operationHistorySandbox=false;
let operationHistoryRendered=0;
function renderOperationHistory() {
  const list=document.getElementById('operations-list'); if(!list) return;
  const signed=!!(API&&authToken);
  if(operationHistoryRendered>operationHistory.length) {
    list.replaceChildren(); operationHistoryRendered=0;
  }
  if(operationHistoryRendered<operationHistory.length) {
    list.insertAdjacentHTML('beforeend',operationHistory.slice(operationHistoryRendered)
      .map((op,index)=>operationRow(op,operationHistoryRendered+index)).join(''));
    operationHistoryRendered=operationHistory.length;
  }
  list.setAttribute('aria-busy',String(operationHistoryLoading));
  const state=!signed?'История доступна после входа.'
    :operationHistoryError|| (operationHistoryLoading?'Загружаем операции…'
      :operationHistory.length?'':'Операций пока нет.');
  document.getElementById('operations-state').textContent=state;
  const more=document.getElementById('operations-more');
  more.hidden=!signed||(!operationHistoryHasMore&&!operationHistoryError);
  more.disabled=operationHistoryLoading;
  more.textContent=operationHistoryError?'Повторить загрузку':'Показать ещё';
}
async function loadOperationHistory(reset=false) {
  if(reset) {
    operationHistoryRequest++;
    operationHistory=[]; operationHistoryOffset=0; operationHistoryHasMore=false;
    operationHistoryError=''; operationHistoryLoading=false;
    operationHistorySandbox=!!wallet?.sandbox?.available;
  }
  if(!API||!authToken||operationHistoryLoading) { renderOperationHistory(); return; }
  const request=++operationHistoryRequest, token=authToken;
  operationHistoryLoading=true; operationHistoryError=''; renderOperationHistory();
  const result=await apiCallStrict('GET',`/wallet/history?offset=${operationHistoryOffset}`);
  if(request!==operationHistoryRequest||token!==authToken) return;
  operationHistoryLoading=false;
  if(result.error||!Array.isArray(result.history)) operationHistoryError=result.error||'Не удалось загрузить историю. Повтори попытку.';
  else {
    const known=new Set(operationHistory.map(op=>String(op.id)));
    for(const op of result.history) if(!known.has(String(op.id))) {
      operationHistory.push(op); known.add(String(op.id));
    }
    operationHistoryOffset=result.offset;
    operationHistoryHasMore=!!result.hasMore;
    operationHistorySandbox=!!result.sandbox;
  }
  renderOperationHistory();
}
function resetDepositView() {
  walletRequest++;
  refundBusy=false;
  const refund=document.getElementById('refund-amount');
  if(refund){ refund.value='';refund.removeAttribute('aria-invalid'); }
  const status=document.getElementById('refund-status');
  if(status){ delete status.dataset.result;status.textContent=''; }
  operationHistoryRequest++;
  operationHistory=[];operationHistoryOffset=operationHistoryRendered=0;
  operationHistoryLoading=operationHistoryHasMore=operationHistorySandbox=false;
  operationHistoryError='';
  document.getElementById('operations-list')?.replaceChildren();
  document.getElementById('wallet-sub')?.replaceChildren();
  document.getElementById('wallet-state')?.replaceChildren();
  wallet=null;walletLoading=false;walletError='';paymentReturnNotice='';clearTimeout(paymentPollTimer);
  const panel=document.getElementById('deposit-rules');
  if(panel){panel.hidden=true;document.getElementById('deposit-items').replaceChildren();}
  document.getElementById('wallet-history')?.replaceChildren();
  const balance=document.getElementById('wallet-balance');
  if(balance) balance.textContent='—';
}
function refreshVisibleDeposit() {
  if (!document.hidden && authToken && !walletLoading && document.querySelector('#screen-profile.active,#screen-deposit.active') &&
      (liveMoney() || !wallet || walletError)) void loadWallet();
}
function depositExplanation(term) {
  const day=wallet.accountDay || TODAY;
  const outcomes={paid:'Удержано '+rub(term.amount),insufficient:'Не хватило депозита, долга нет',
    'manual-review':'Удержания нет, день проверит человек',
    corrected:'Удержание возвращено',archived:'Обещание в архиве',deferred:'Расчёт отложен',
    'not-scheduled':'День вне расписания','weekly-slack':'Недельная цель ещё достижима',
    'completed-or-skipped':'Без удержания'};
  if(term.pendingDay && term.pendingDay<day)
    return formatDayLong(term.pendingDay)+' · Фото на проверке, удержания пока нет';
  if(term.lastDay) {
    const result=formatDayLong(term.lastDay)+' · '+(outcomes[term.lastResult] || 'День обработан. Подробности в истории');
    const next=new Date(Date.parse(term.lastDay+'T12:00:00Z')+86400000).toISOString().slice(0,10);
    return next<day ? result+'. Следующий день ещё считается' : result;
  }
  if(term.effectiveDay>=day) return 'Начинается '+formatDayLong(term.effectiveDay);
  return 'Первый день ещё считается';
}
async function loadWallet() {
  const request=++walletRequest, token=authToken;
  if(!API || !token) { wallet=null; walletLoading=false; walletError=''; renderWallet(); return; }
  walletLoading=true; walletError='';
  renderWallet();
  const waiting=pendingPayment();
  if(!window.DisbitTelegram && waiting?.mode==='sandbox') {
    const check=waiting.providerId
      ? await apiCallStrict('GET',`/wallet/sandbox/status/${encodeURIComponent(waiting.intentId)}`)
      : await apiCallStrict('POST','/wallet/sandbox/topup',{amount:waiting.amount,requestId:waiting.requestId});
    if(request!==walletRequest || token!==authToken) return;
    if(!check.error) {
      topupUncertain=false;
      if(['succeeded','canceled'].includes(check.status)) {
        sessionStorage.removeItem(paymentKey());topupUncertain=false;
        check.status==='succeeded'?paymentResult(`Депозит пополнен на ${rub(waiting.amount)}.`,'good'):paymentResult('Платёж не прошёл, деньги не списаны.','bad');
      } else sessionStorage.setItem(paymentKey(),JSON.stringify({...waiting,intentId:check.id,providerId:check.providerId,url:check.url}));
    } else if(check.status===404) sessionStorage.removeItem(paymentKey());
  }
  const result=await apiCallStrict('GET','/wallet');
  if(request!==walletRequest || token!==authToken) return;
  if(!result.error && result.payments?.live) await settleLiveTopupRequest(result);
  if(request!==walletRequest || token!==authToken) return;
  walletLoading=false;
  if(result.error || !Number.isFinite(result.balance) || !Array.isArray(result.history)) walletError=result.error || 'Не удалось прочитать депозит. Повтори загрузку.';
  else {
    const before=wallet;
    wallet=result;
    syncHolds(result);
    if(result.payments?.live) { liveWalletNotice(before,result); renderWallet(); return; }
    const pending=pendingPayment();
    const matched=pending?.mode!=='sandbox' && pending?.providerId && wallet.history.find(op=>op.provider_id===pending.providerId);
    if(matched && ['done','failed','cancelled','canceled'].includes(matched.status)) {
      sessionStorage.removeItem(paymentKey());
      matched.status==='done'?paymentResult(`Депозит пополнен на ${rub(matched.amount)}.`,'good'):paymentResult('Платёж не прошёл, деньги не списаны.','bad');
    }
  }
  renderWallet();
}
/* В Telegram страницу оплаты открываем вне мини-приложения, иначе оно теряет сессию. */
function goPay(href) { if(window.DisbitOpenExternal) window.DisbitOpenExternal(href); else location.assign(href); }
function operationNote(op) {
  if(op.provider==='yookassa') {
    if(op.type==='charge') return op.status==='done'
      ? 'Удержано по условию обещания. Заявку на пересмотр можно подать в течение 30 дней на disbitx1@gmail.com, ответ — в течение 10 дней.'
      : 'На депозите не хватило денег, поэтому ничего не удержано. Долга нет.';
    if(op.type==='refund') return 'Возврат на карту, с которой было пополнение. Отправляется в течение 5 рабочих дней, срок зачисления зависит от банка.';
    if(op.type==='correction') return 'Удержание возвращено в депозит после пересмотра.';
    return 'Чек придёт на почту аккаунта.';
  }
  return op.provider==='yookassa-test'||op.meta?.test?'Проверочный платёж, реальные деньги не списывались.':'';
}
function openOperation(op) {
  document.getElementById('operation-title').textContent=operationName(op);
  const rows=[['Статус',operationStatus(op)],['Дата',operationDate(op.created_at)]];
  if(op.meta?.name) rows.push(['Обещание',op.meta.name]);
  if(op.meta?.day) rows.push(['День',formatDayLong(op.meta.day)]);
  if(op.balance_after!=null) rows.push(['Депозит после операции',rub(op.balance_after)]);
  if(op.meta?.fee) rows.push(['Комиссия',rub(op.meta.fee)+', не возвращается']);
  if(op.provider_id) rows.push(['Номер платежа',String(op.provider_id)]);
  document.getElementById('operation-body').innerHTML=`<p class="operation-total ${operationAmountClass(op)}">${operationAmount(op)}</p><dl class="operation-details">${rows.map(([k,v])=>`<dt>${k}</dt><dd>${escapeHtml(v)}</dd>`).join('')}</dl><p class="hint">${operationNote(op)}</p>`;
  openSheet('operation-overlay');
}
function openTopupSheet() {
  if(window.DisbitTelegram) { window.DisbitOpenExternal('https://disbit.ru/#deposit'); return; };
  if(!API||!authToken) { openAuthSheet('login'); return; }
  if(liveMoney()) { openLiveTopup(); return; }
  const sandboxMode=!!wallet?.sandbox?.available;
  const pending=pendingPayment();
  if(sandboxMode&&pending?.mode==='sandbox'&&pending.url) {
    try { const url=new URL(pending.url);if(url.protocol==='https:') goPay(url.href); }
    catch { toast('Ссылка тестовой оплаты недоступна. Обнови депозит.'); }
    return;
  }
  if(!wallet||(!sandboxMode&&wallet.payments?.available!==true)||walletError||topupBusy||topupUncertain||pending) return;
  document.getElementById('topup-error').hidden=true;
  document.getElementById('topup-custom').value='';
  document.getElementById('topup-custom').removeAttribute('aria-invalid');
  document.getElementById('topup-title').textContent=sandboxMode?'Тестовое пополнение':'Пополнить депозит';
  document.getElementById('topup-help').textContent=sandboxMode?'ЮKassa откроет тестовую платёжную страницу. Реальные деньги не спишутся; остаток нельзя вывести или использовать для настоящих удержаний.':'Из депозита удерживается сумма за пропуск. Карта не привязывается, свободный остаток можно вернуть.';
  document.getElementById('topup-mode').textContent=sandboxMode?'Тестовый магазин ЮKassa':wallet.payments?.simulated?'Тестовое пополнение. С карты ничего не спишется.':'Перейдёшь к платёжному провайдеру. Зачисление появится после подтверждения.';
  document.getElementById('topup-go').textContent=sandboxMode?'Перейти к тестовой оплате':wallet.payments?.simulated?'Зачислить тестовые ₽':'Перейти к оплате';
  updateTopupFee();
  openSheet('topup-overlay');
}
// Same numbers as backend/lib/money-limits.js and the offer, section 5.
const TOPUP_MIN_KOP=100, TOPUP_MAX_KOP=1000000, DEPOSIT_MAX_KOP=10000000;
function topupQuote(kop){const payment=Math.ceil(kop*28/1000),service=Math.ceil(kop*10/1000);return {fee:payment+service,total:kop+payment+service};}
function selectedTopupKop(){const raw=document.getElementById('topup-custom').value;return raw!==''?Math.round(Number(raw)*100):Number(document.querySelector('#topup-amounts .on')?.dataset.sum||30000);}
// The sheet no longer prints the fee breakdown: the total is on the ЮKassa page.
function updateTopupFee(){
  const button=document.getElementById('topup-go');
  if(!button||topupBusy) return;
  const custom=document.getElementById('topup-custom');
  const chips=[...document.querySelectorAll('#topup-amounts .topup-chip')];
  const selected=custom.value!==''?null:chips.find(chip=>chip.classList.contains('on'))||chips.find(chip=>chip.dataset.sum==='30000');
  for(const chip of chips){
    chip.classList.toggle('on',chip===selected);
    chip.setAttribute('aria-pressed',String(chip===selected));
  }
  const amount=selectedTopupKop();
  const valid=amount>=TOPUP_MIN_KOP && amount<=TOPUP_MAX_KOP && !custom.validity.badInput;
  button.textContent=liveMoney() && valid ? `К оплате · ${rub(topupQuote(amount).total)}` : liveMoney()?'Перейти к оплате':wallet?.sandbox?.available?'Перейти к тестовой оплате':wallet?.payments?.simulated?'Зачислить тестовые ₽':'Перейти к оплате';
}
async function doTopup() {
  if(window.DisbitTelegram) return;
  if(liveMoney()) return doLiveTopup();
  const sandboxMode=!!wallet?.sandbox?.available;
  if(topupBusy||topupUncertain||pendingPayment()||!authToken||(!sandboxMode&&wallet?.payments?.available!==true)) return;
  const input=document.getElementById('topup-custom'), kop=selectedTopupKop();
  const err=document.getElementById('topup-error');
  err.hidden=true;
  input.removeAttribute('aria-invalid');
  if(!Number.isFinite(kop)||kop<TOPUP_MIN_KOP||kop>TOPUP_MAX_KOP) {err.textContent='Введи сумму от 1 до 10 000 ₽';err.hidden=false;input.setAttribute('aria-invalid','true');input.focus();return;}
  const balanceKop=Number((sandboxMode?wallet?.sandbox?.balance:wallet?.balance)||0);
  if(balanceKop+kop>DEPOSIT_MAX_KOP) {err.textContent=`Депозит не может превышать 100 000 ₽. Можно пополнить ещё на ${rub(Math.max(0,DEPOSIT_MAX_KOP-balanceKop))}.`;err.hidden=false;input.setAttribute('aria-invalid','true');input.focus();return;}
  topupBusy=true; const owner=authToken, btn=document.getElementById('topup-go');
  btn.disabled=true;btn.textContent='Отправляем…';btn.setAttribute('aria-busy','true');
  try {
    const requestId=sandboxMode?crypto.randomUUID():null;
    if(sandboxMode) sessionStorage.setItem(paymentKey(),JSON.stringify({mode:'sandbox',requestId,amount:kop}));
    const result=await apiCallStrict('POST',sandboxMode?'/wallet/sandbox/topup':'/wallet/topup',
      sandboxMode?{amount:kop,requestId}:{amount:kop});
    if(owner!==authToken) return;
    if(result.error) {
      if(sandboxMode&&result.status&&result.status<500) sessionStorage.removeItem(paymentKey());
      // A missing response is not proof that a payment was never created.
      topupUncertain=!result.notSent && (!result.status || result.status>=500);
      err.textContent=result.error+(topupUncertain?' Не повторяй платёж, пока не проверишь историю.':'');err.hidden=false;return;
    }
    if(result.url) {
      const url=new URL(result.url);
      if(url.protocol!=='https:') {err.textContent='Ссылка оплаты недоступна. Проверь историю перед новой попыткой.';err.hidden=false;topupUncertain=true;return;}
      sessionStorage.setItem(paymentKey(),JSON.stringify(sandboxMode
        ? {mode:'sandbox',requestId,intentId:result.id,providerId:result.providerId,url:result.url,amount:kop}
        : {providerId:result.providerId,amount:kop}));
      goPay(url.href);return;
    }
    if(sandboxMode&&result.status==='succeeded') {
      sessionStorage.removeItem(paymentKey());
      closeSheet('topup-overlay');await loadWallet();
      toast('Тестовый платёж подтверждён ЮKassa');
      return;
    }
    if(!result.instant) {topupUncertain=true;err.textContent='Ожидаем подтверждение. Проверь историю депозита.';err.hidden=false;return;}
    closeSheet('topup-overlay');await loadWallet();
    toast(result.simulated?`Зачислено ${rub(kop)} в тестовом режиме`:'Пополнение подтверждено');
  } catch {topupUncertain=true;err.textContent='Не удалось получить результат. Проверь историю перед новой попыткой.';err.hidden=false;}
  finally {topupBusy=false;btn.disabled=(!sandboxMode&&wallet?.payments?.available!==true)||topupUncertain||!!pendingPayment();btn.removeAttribute('aria-busy');btn.textContent=sandboxMode?'Перейти к тестовой оплате':wallet?.payments?.simulated?'Зачислить тестовые ₽':'Перейти к оплате';renderWallet();}
}

/* ---------- Live deposit ---------- */
async function settleLiveTopupRequest(snapshot) {
  const asked=liveTopupRequest(); if(!asked?.requestId) return;
  if(snapshot.pending?.id===asked.requestId) return;
  const check=await apiCallStrict('GET',`/wallet/topup/${encodeURIComponent(asked.requestId)}`);
  if(check.status===404 || ['succeeded','canceled'].includes(check.status)) setLiveTopupRequest(null);
  topupOutcome(check.status,asked.amount);
}
function topupOutcome(status,amount) {
  if(status==='succeeded') paymentResult(`Депозит пополнен на ${rub(amount)}. Чек придёт на почту.`,'good');
  if(status==='canceled') paymentResult('Платёж не прошёл, деньги не списаны. Можно попробовать ещё раз.','bad');
}
// Платёж закрылся, пока приложение было открыто.
function liveWalletNotice(before,now) {
  const was=before?.payments?.live&&before.pending;
  if(!was||now.pending||paymentReturnKind!=='info') return;
  const done=now.history.find(op=>op.id==='p-'+was.id);
  topupOutcome(done?.status,was.amount);
  if(paymentReturnNotice&&!document.querySelector('#screen-deposit.active')) toast(paymentReturnNotice);
}
function openLiveTopup() {
  const pending=wallet?.pending;
  if(pending?.url) {
    try { const url=new URL(pending.url); if(url.protocol==='https:') { goPay(url.href); return; } } catch {}
    toast('Ссылка оплаты недоступна. Обнови депозит.'); return;
  }
  if(!legalCurrent()) {
    switchScreen('deposit');
    document.getElementById('wallet-legal').scrollIntoView({block:'center'});
    toast('Сначала прими действующую редакцию соглашения');return;
  }
  if(walletLoading||topupBusy) return;
  document.getElementById('topup-error').hidden=true;
  document.getElementById('topup-custom').value=pending?String(pending.amount/100):'';
  if(pending) setLiveTopupRequest({requestId:pending.id,amount:pending.amount});
  document.getElementById('topup-custom').removeAttribute('aria-invalid');
  document.getElementById('topup-title').textContent='Пополнить депозит';
  document.getElementById('topup-help').textContent='Из депозита удерживается сумма за пропуск. Карта не привязывается, свободный остаток можно вернуть.';
  document.getElementById('topup-mode').textContent='Оплата на странице ЮKassa, данные карты DisBit не получает.';
  document.getElementById('topup-go').textContent='Перейти к оплате';
  updateTopupFee();
  openSheet('topup-overlay');
}
async function doLiveTopup(retry=true) {
  if(window.DisbitTelegram) return;
  if(topupBusy||!authToken) return;
  const input=document.getElementById('topup-custom'), kop=selectedTopupKop(), err=document.getElementById('topup-error');
  err.hidden=true; input.removeAttribute('aria-invalid');
  if(!Number.isFinite(kop)||kop<TOPUP_MIN_KOP||kop>TOPUP_MAX_KOP) {err.textContent='Введи сумму от 1 до 10 000 ₽';err.hidden=false;input.setAttribute('aria-invalid','true');input.focus();return;}
  if(Number(wallet?.balance||0)+kop>DEPOSIT_MAX_KOP) {err.textContent=`Депозит не может превышать 100 000 ₽. Можно пополнить ещё на ${rub(Math.max(0,DEPOSIT_MAX_KOP-Number(wallet?.balance||0)))}.`;err.hidden=false;input.setAttribute('aria-invalid','true');input.focus();return;}
  // The same request ID after a lost answer resumes the same payment.
  const asked=liveTopupRequest();
  const requestId=asked?.amount===kop&&asked.requestId?asked.requestId:crypto.randomUUID();
  setLiveTopupRequest({requestId,amount:kop});
  topupBusy=true; const owner=authToken, btn=document.getElementById('topup-go');
  btn.disabled=true;btn.textContent='Создаём платёж…';btn.setAttribute('aria-busy','true');
  try {
    const result=await apiCallStrict('POST','/wallet/topup',{amount:kop,requestId});
    if(owner!==authToken) return;
    if(result.error) {
      if(result.status&&result.status<500) setLiveTopupRequest(null);
      if(result.code==='legal_outdated') {closeSheet('topup-overlay');await loadWallet();toast(result.error);return;}
      err.textContent=result.error;err.hidden=false;
      return;
    }
    if(result.status==='succeeded') {setLiveTopupRequest(null);closeSheet('topup-overlay');await loadWallet();return;}
    // the earlier payment with this request ID expired at ЮKassa — start a fresh one
    if(result.status==='canceled'&&retry) {setLiveTopupRequest(null);topupBusy=false;return await doLiveTopup(false);}
    const url=result.url?new URL(result.url):null;
    if(!url||url.protocol!=='https:') {err.textContent='ЮKassa не вернула ссылку оплаты. Обнови депозит и повтори.';err.hidden=false;return;}
    closeSheet('topup-overlay');
    goPay(url.href);
  } catch {err.textContent='Не удалось получить ответ. Повтори — второй платёж не создастся.';err.hidden=false;}
  finally {topupBusy=false;btn.disabled=false;btn.removeAttribute('aria-busy');updateTopupFee();renderWallet();}
}
let refundBusy=false;
function refundFree() {
  const available = Number(wallet?.available || 0);
  return Math.max(0, Math.min(available, wallet?.refundable ?? available));
}
function renderRefund() {
  const input=document.getElementById('refund-amount'), go=document.getElementById('refund-go');
  const help=document.getElementById('refund-help'), status=document.getElementById('refund-status');
  if(!input) return;
  const live=!!(API&&authToken)&&liveMoney();
  const all=document.getElementById('refund-all');
  all.hidden=!live||refundFree()<100;
  all.disabled=refundBusy||walletLoading||!!walletError||!!pendingRefund();
  go.hidden=!live; input.disabled=!live||refundBusy||refundFree()<100;
  input.placeholder=live && refundFree()>=100 ? `До ${rub(refundFree())}` : '';
  if(!live) { help.textContent=''; status.textContent=''; return; }
  help.textContent='Деньги вернутся туда, откуда пришло пополнение. Минимум 1 ₽.';
  input.max=String(refundFree()/100);
  if(refundFree()<wallet.available) help.textContent+=' Часть остатка ждёт проверки фото.';
  const retry=pendingRefund();
  if(retry&&!refundBusy) {
    const known=wallet.history?.find(op=>op.type==='refund'&&op.id==='r-'+retry.requestId);
    if(known) {
      all.disabled=walletLoading||!!walletError;
      try {localStorage.removeItem(refundKey());} catch {}
      input.value='';
      status.dataset.result='1';
      status.textContent=refundMessage(retry.amount,known.status);
    } else {
      input.value=String(retry.amount/100);input.disabled=true;
      go.textContent='Повторить заявку на '+rub(retry.amount);
      go.disabled=walletLoading||!!walletError;
      status.textContent='Ответ на запрос не получен. Проверь историю. Повтор использует прежний номер заявки.';
      return;
    }
  }
  const amount=refundAmount(input);
  go.textContent='Продолжить';
  go.disabled=refundBusy||walletLoading||!!walletError||amount<100||amount>refundFree();
  if(!refundBusy && input.value && go.disabled && !walletLoading && !walletError && refundFree()>=100){
    status.textContent='Укажи от 1 ₽ до '+rub(refundFree())+', до двух знаков после запятой.';
    return;
  }
  if(!refundBusy&&!status.dataset.result) status.textContent=refundFree()?`Можно вернуть до ${rub(refundFree())}`:'Свободного остатка нет.';
}
function refundAmount(input) {
  const match=/^(\d+)(?:[.,](\d{1,2}))?$/.exec(input.value.trim());
  if (!match) return 0;
  const amount=Number(match[1])*100+Number((match[2]||'').padEnd(2,'0'));
  return Number.isSafeInteger(amount) ? amount : 0;
}
function refundKey() { return paymentKey()+':refund'; }
function pendingRefund() {
  try {
    const value=JSON.parse(localStorage.getItem(refundKey()));
    if (Number.isSafeInteger(value?.amount) && value.amount>=100 && typeof value.requestId==='string') return value;
  } catch {}
  return null;
}
function refundMessage(amount,status) {
  if(status==='succeeded') return `Возврат ${rub(amount)} отправлен на карту. Срок зачисления зависит от банка.`;
  if(status==='failed') return 'Платёжный сервис отклонил возврат. Проверь доступный остаток.';
  if(status==='partial') return 'Возврат выполнен частично. Проверь историю операций.';
  return `Заявка на возврат ${rub(amount)} принята. Отправим в течение 5 рабочих дней.`;
}
async function doRefund() {
  if(refundBusy||!liveMoney()||walletLoading||walletError||!authToken) return;
  const input=document.getElementById('refund-amount'), status=document.getElementById('refund-status');
  const kop=refundAmount(input), token=authToken, key=refundKey(), retry=pendingRefund();
  if(retry && retry.amount!==kop) { renderRefund(); return; }
  if(kop<100||(!retry&&kop>refundFree())) {
    status.textContent=`Введи сумму от 1 ₽ до ${rub(refundFree())}, до двух знаков после запятой.`;
    input.setAttribute('aria-invalid','true');input.focus();return;
  }
  input.removeAttribute('aria-invalid');
  if(!retry && !await confirmAction('Вернуть '+rub(kop)+' на карту?','Деньги вернутся туда, откуда пришло пополнение. Отправим в течение 5 рабочих дней, дальше срок зависит от банка. Комиссия за пополнение не возвращается.','Вернуть '+rub(kop))) return;
  if(token!==authToken||refundBusy) return;
  let payload;
  try {
    payload=retry||{amount:kop,requestId:crypto.randomUUID()};
    localStorage.setItem(key,JSON.stringify(payload));
  } catch {
    status.textContent='Не удалось сохранить номер заявки. Возврат не отправлен.';
    return;
  }
  refundBusy=true; renderRefund(); status.textContent='Оформляем возврат…';
  try {
    const result=await apiCallStrict('POST','/wallet/refund',payload);
    if(token!==authToken) return;
    const confirmed=result.ok && result.id===payload.requestId;
    const refused=result.error && ([400,409,422].includes(result.status) || (result.notSent&&!retry));
    if((confirmed||refused)&&pendingRefund()?.requestId===payload.requestId) localStorage.removeItem(key);
    status.dataset.result='1';
    status.textContent=confirmed ? refundMessage(kop,result.status) : refused ? result.error :
      'Ответ не получен. Проверь историю. Повтор использует прежний номер заявки.';
    if(confirmed) { input.value='';closeSheet('refund-overlay');paymentResult(refundMessage(kop,result.status),result.status==='failed'?'bad':'good'); }
    if(!refused||result.code==='refund_limit')await loadWallet();
  } finally {if(token===authToken){refundBusy=false;renderRefund();}}
}
async function acceptLegalEdition() {
  const terms=document.getElementById('legal-accept-terms'), pd=document.getElementById('legal-accept-pd');
  [terms,pd].forEach(el=>el.toggleAttribute('aria-invalid',!el.checked));
  if(!terms.checked||!pd.checked) {toast('Отметь оба согласия');return;}
  const result=await apiCallStrict('POST','/account/legal',{acceptTerms:true,acceptPersonalData:true});
  if(result.error) {toast(result.error);return;}
  if(wallet) wallet.legal=result;
  renderWallet(); toast('Редакция принята');
}

function wireInsightsUI() {
  const $=id=>document.getElementById(id);
  $('wallet-retry').onclick=loadWallet;
  // Refresh only an idle, visible wallet with an active agreement.
  setInterval(()=>{
    if(document.hidden||!liveMoney()||!wallet.terms?.length||walletLoading||refundBusy||topupBusy||
       !document.querySelector('#screen-deposit.active')||
       document.querySelector('.sheet-overlay:not([hidden]),dialog[open]')) return;
    refreshVisibleDeposit();
  },120000);
  $('refund-all').onclick=()=>{
    if(!liveMoney()||walletLoading||walletError||refundBusy||pendingRefund())return;
    const field=$('refund-amount');
    field.value=(refundFree()/100).toFixed(2).replace('.',',');
    field.dispatchEvent(new Event('input',{bubbles:true}));
  };
  $('refund-go').onclick=doRefund;
  $('refund-amount').addEventListener('input',()=>{$('refund-amount').removeAttribute('aria-invalid');delete $('refund-status').dataset.result;renderRefund();});
  $('legal-accept-go').onclick=acceptLegalEdition;
  // Back from the payment page (browser tab or the app resumed): ask the server.
  document.addEventListener('visibilitychange',()=>{ if(!document.hidden&&liveMoney()&&(wallet?.pending||liveTopupRequest())&&!walletLoading) loadWallet().then(()=>pollPayment()); else refreshVisibleDeposit(); });
  // «Назад» со страницы оплаты возвращает страницу из кэша браузера со старым состоянием.
  window.addEventListener('pageshow',event=>{ if(event.persisted&&liveMoney()&&!walletLoading) loadWallet(); });
  $('operations-more').onclick=()=>loadOperationHistory();
  $('operations-list').addEventListener('click',event=>{
    const button=event.target.closest('[data-operation]');
    if(button&&$('operations-list').contains(button)) openOperation(operationHistory[Number(button.dataset.operation)]);
  });
  $('operation-close').onclick=()=>closeSheet('operation-overlay');
  $('topup-custom').addEventListener('input',()=>{$('topup-custom').removeAttribute('aria-invalid');$('topup-error').hidden=true;updateTopupFee();});
  document.querySelectorAll('#topup-amounts button').forEach(b=>b.addEventListener('click',()=>queueMicrotask(()=>document.querySelectorAll('#topup-amounts button').forEach(c=>c.setAttribute('aria-pressed',String(c.classList.contains('on')))))));
  ['li-id','li-pass','rg-login','rg-email','rg-pass','verify-code','topup-custom','mot-text','rw-days','rw-text','idea-name'].forEach(id=>{const el=$(id);el.name=id;if(!el.autocomplete)el.autocomplete='off';});
  ['li-id','rg-login','rg-email','verify-code'].forEach(id=>{$(id).spellcheck=false;$(id).setAttribute('autocapitalize','none');});
  $('verify-code').autocomplete='one-time-code';
  ['auth-error','verify-error','topup-error'].forEach(id=>{$(id).setAttribute('role','alert');$(id).tabIndex=-1;});
  $('mot-text').setAttribute('aria-describedby','mot-private');
  document.querySelectorAll('#auth-overlay input').forEach(el=>el.addEventListener('input',()=>{el.removeAttribute('aria-invalid');$('auth-error').hidden=true;}));
  $('auth-tabs').addEventListener('click',()=>{$('auth-error').hidden=true;});
  document.querySelectorAll('[data-eye]').forEach(b=>b.addEventListener('click',()=>queueMicrotask(()=>b.setAttribute('aria-label',$(b.dataset.eye).type==='password'?'Показать пароль':'Скрыть пароль'))));
  const params=new URLSearchParams(location.search);
  if(params.has('paid')) {
    if(liveTopupRequest()) paymentResult('Платёж обрабатывается. Обычно это меньше минуты.');
    params.delete('paid');history.replaceState(null,'',location.pathname+(params.size?'?'+params:'')+'#deposit');
    window.DisbitPaidReturn=true;
  }
}
