/* Профиль, его дочерние экраны и депозит. Только показ: деньги считает сервер. */
'use strict';

/* ---------- Ошибки у полей ---------- */
function fieldErrorNode(field) {
  const id = field.id + '-error';
  let node = document.getElementById(id);
  if (!node) {
    node = document.createElement('p');
    node.id = id; node.className = 'field-error'; node.setAttribute('role', 'alert');
    (field.closest('.pass-wrap, .amount-row, .check-row') || field).after(node);
  }
  return node;
}
function showFieldError(id, message) {
  const field = document.getElementById(id);
  if (!field) { toast(message); return; }
  const node = fieldErrorNode(field);
  node.textContent = message; node.hidden = false;
  field.setAttribute('aria-invalid', 'true');
  field.setAttribute('aria-describedby', node.id);
  if (!field.dataset.clearsError) {
    field.dataset.clearsError = '1';
    ['input', 'change'].forEach(type => field.addEventListener(type, () => clearFieldError(id)));
  }
  field.focus({preventScroll: true});
  field.scrollIntoView({block: 'center', behavior: motionReduced() ? 'auto' : 'smooth'});
}
function clearFieldError(id) {
  const field = document.getElementById(id), node = document.getElementById(id + '-error');
  field?.removeAttribute('aria-invalid');
  if (node) { node.hidden = true; node.textContent = ''; }
}
function clearFieldErrors(root) {
  root.querySelectorAll('.field-error').forEach(node => clearFieldError(node.id.slice(0, -6)));
}

/* ---------- Профиль ---------- */
function setSwitchState(id, on) {
  const el = document.getElementById(id);
  el.setAttribute('aria-checked', String(!!on));
  setSwitchPosition(el, on ? SWITCH_TRAVEL : 0);
}
function renderProfile() {
  document.getElementById('profile-name').textContent = profile.name?.trim() || authUser?.login || 'Без имени';
  document.getElementById('profile-login').textContent = authUser?.login ? '@' + authUser.login : 'Данные только на этом устройстве';
  applyAvatar(document.getElementById('profile-avatar'), profile);
  renderMedals();
  renderRewardTile();
  setSwitchState('set-offday', settings.showOffday);
  const reason = document.getElementById('mot-text');
  if (document.activeElement !== reason && reason.dataset.dirty !== '1') reason.value = profile.motivation?.text || '';
  renderBit();
  renderThemeGrid();
  renderAccount();
  renderWallet();
  renderArchiveList();
}
// «Europe/Moscow» в «Москва, UTC+3».
const ZONE_CITIES = {'Europe/Moscow': 'Москва', 'Europe/Kaliningrad': 'Калининград', 'Europe/Samara': 'Самара', 'Asia/Yekaterinburg': 'Екатеринбург', 'Asia/Omsk': 'Омск',
  'Asia/Novosibirsk': 'Новосибирск', 'Asia/Krasnoyarsk': 'Красноярск', 'Asia/Irkutsk': 'Иркутск', 'Asia/Yakutsk': 'Якутск', 'Asia/Vladivostok': 'Владивосток',
  'Asia/Magadan': 'Магадан', 'Asia/Kamchatka': 'Камчатка', 'Asia/Bishkek': 'Бишкек', 'Asia/Almaty': 'Алматы', 'Asia/Tashkent': 'Ташкент', 'Europe/Minsk': 'Минск', 'Asia/Yerevan': 'Ереван', 'Asia/Tbilisi': 'Тбилиси', 'Asia/Baku': 'Баку'};
function zoneText(zone) {
  try {
    const offset = new Intl.DateTimeFormat('en-US', {timeZone: zone, timeZoneName: 'shortOffset'}).formatToParts(new Date()).find(p => p.type === 'timeZoneName').value.replace('GMT', 'UTC');
    return ZONE_CITIES[zone] ? `${ZONE_CITIES[zone]}, ${offset}` : offset;
  } catch { return zone; }
}
function daysText(n) { return `${n} ${plural(n, 'день', 'дня', 'дней')}`; }
function renderRewardTile() {
  const next = document.getElementById('reward-next'), streak = bestCurrentStreak();
  const open = rewards.filter(r => !r.claimed).sort((a, b) => a.days - b.days);
  const ready = open.find(r => r.days <= streak);
  next.textContent = ready ? `Готова: ${ready.text}` : open.length ? `${open[0].text}: ещё ${daysText(open[0].days - streak)}` : 'Добавь первую';
}
function renderRewards() {
  const box = document.getElementById('reward-list'), streak = bestCurrentStreak();
  box.hidden = !rewards.length;
  box.innerHTML = rewards.slice().sort((a, b) => a.claimed - b.claimed || a.days - b.days).map(r => {
    const state = r.claimed ? 'Получена' : r.days <= streak ? 'Готова, забери на «Сегодня»' : `Ещё ${daysText(r.days - streak)}`;
    return `<div class="menu-row"><span><b>${escapeHtml(r.text)}</b><small>Серия ${daysText(r.days)} · ${state}</small></span>
      <button class="head-btn" type="button" data-rwdel="${escapeHtml(r.id)}" aria-label="Удалить награду ${escapeHtml(r.text)}">${icon('i-x')}</button></div>`;
  }).join('');
  box.querySelectorAll('[data-rwdel]').forEach(b => b.onclick = async () => {
    const removed = rewards.find(r => r.id === b.dataset.rwdel);
    rewards = rewards.filter(r => r !== removed);
    saveJson(REWARDS_KEY, rewards); renderRewards(); render();
    toast('Награда удалена', {action: 'Отменить', onAction() { rewards.push(removed); saveJson(REWARDS_KEY, rewards); renderRewards(); render(); }});
  });
  document.getElementById('btn-reward-add').classList.toggle('is-first', !rewards.length);
}
function saveReward() {
  const text = document.getElementById('rw-text').value.trim(), days = Number(document.getElementById('rw-days').value);
  if (!Number.isInteger(days) || days < 1 || days > 365) { showFieldError('rw-days', 'Укажи от 1 до 365 дней'); return; }
  if (!text) { showFieldError('rw-text', 'Напиши, чем себя порадуешь'); return; }
  rewards.push({ id: 'r' + Date.now(), days, text, claimed: false });
  saveJson(REWARDS_KEY, rewards); closeSheet('reward-overlay'); renderRewards(); render();
}
function renderBacklog() {
  const box = document.getElementById('backlog-list');
  box.hidden = !backlog.length;
  box.innerHTML = backlog.map(b => `<div class="menu-row"><span><b>${escapeHtml(b.name)}</b></span>
      <button class="text-btn" type="button" data-bstart="${escapeHtml(b.id)}" aria-label="Начать: ${escapeHtml(b.name)}">Начать</button>
      <button class="head-btn" type="button" data-bdel="${escapeHtml(b.id)}" aria-label="Удалить идею ${escapeHtml(b.name)}">${icon('i-x')}</button></div>`).join('');
  box.querySelectorAll('[data-bstart]').forEach(b => b.onclick = () => {
    const idea = backlog.find(x => x.id === b.dataset.bstart); if (!idea) return;
    pendingBacklogId = idea.id; openAddSheet();
    document.getElementById('f-name').value = idea.name;
    setPickSelected('icon-picker', 'icon', idea.icon); updateHabitForm(); rememberHabitDraft();
  });
  box.querySelectorAll('[data-bdel]').forEach(b => b.onclick = () => {
    const removed = backlog.find(x => x.id === b.dataset.bdel);
    backlog = backlog.filter(x => x !== removed); saveJson(BACKLOG_KEY, backlog); renderBacklog();
    toast('Идея удалена', {action: 'Отменить', onAction() { backlog.push(removed); saveJson(BACKLOG_KEY, backlog); renderBacklog(); }});
  });
}
function saveIdea() {
  const name = document.getElementById('idea-name').value.trim();
  if (!name) { showFieldError('idea-name', 'Напиши, что хочешь начать позже'); return; }
  const iconSel = document.querySelector('#idea-icon-picker .selected')?.dataset.icon || HABIT_ICONS[0];
  backlog.push({ id: 'b' + Date.now(), name, icon: iconSel });
  saveJson(BACKLOG_KEY, backlog); closeSheet('idea-overlay'); renderBacklog();
  toast('Идея сохранена в «Архив и идеи»');
}
function saveMotivation() {
  const field = document.getElementById('mot-text');
  profile.motivation = { level: profile.motivation?.level ?? 50, text: field.value.trim() };
  if (!profile.createdAt) profile.createdAt = TODAY;
  delete field.dataset.dirty;
  saveJson(PROFILE_KEY, profile); toast('Сохранено');
}

/* ---------- Аккаунт ---------- */
function renderAccount() {
  updateGoogleControls();
  const box = document.getElementById('acc-box');
  document.getElementById('account-actions').hidden = !authUser;
  if (!API) { box.innerHTML = '<p class="menu-note">Сервер недоступен. Данные хранятся на этом устройстве.</p>'; return; }
  if (!authUser) {
    box.innerHTML = `<p class="menu-note">Войди, чтобы обещания были на всех устройствах.</p>
      <div class="menu-buttons"><button class="btn-ghost" id="btn-open-register" type="button">Создать аккаунт</button>
      <button class="btn-primary" id="btn-open-login" type="button">Войти</button></div>`;
    box.querySelector('#btn-open-login').onclick = () => openAuthSheet('login');
    box.querySelector('#btn-open-register').onclick = () => openAuthSheet('register');
    return;
  }
  const mail = authUser.telegramOnly ? 'Вход через Telegram' : authUser.email;
  box.innerHTML = `<div class="menu-row"><span><b>@${escapeHtml(authUser.login)}</b><small>${escapeHtml(mail)}${authUser.telegramOnly || authUser.emailVerified ? '' : ' · не подтверждена'}</small></span></div>
    ${!authUser.telegramOnly && !authUser.emailVerified ? '<button class="menu-row" id="btn-verify" type="button"><span>Подтвердить почту</span></button>' : ''}
    <button class="menu-row" id="btn-logout" type="button"><span>Выйти</span></button>`;
  box.querySelector('#btn-logout').onclick = logout;
  const verify = box.querySelector('#btn-verify'); if (verify) verify.onclick = () => openVerifySheet(authUser.email);
  window.DisbitPlatform?.renderAccount?.(box, authUser);
}

/* ---------- Достижения ---------- */
function medalMetrics() {
  return {
    promises: habits.length,
    friends: API && authToken ? serverFriends.length : friends.length,
    streak: habits.length ? Math.max(...habits.map(computeBestStreak)) : 0,
    marathons: goals.filter(g => isMarathon(g) && goalPct(g) >= 100).length
  };
}
function medalIconHtml(m) {
  return `<span class="m-ic">${m.art ? `<img class="m-art" src="icons/medals/${m.art}" alt="" width="64" height="64" loading="lazy">` : ''}<span class="m-fallback">${icon(MEDAL_FALLBACK[m.kind] || 'i-award')}</span></span>`;
}
// Нет файла картинки: остаётся значок.
function wireMedalArt(box) { box.querySelectorAll('.m-art').forEach(img => img.addEventListener('error', () => img.remove())); }
function medalGroups() {
  const metrics = medalMetrics(), earned = MEDALS.filter(m => metrics[m.kind] >= m.at);
  const locked = MEDALS.filter(m => metrics[m.kind] < m.at).sort((a, b) => metrics[b.kind] / b.at - metrics[a.kind] / a.at || a.at - b.at);
  // Ближайшие: сначала по одной из каждого вида, чтобы не показать три подряд про серию.
  const kinds = new Set(), nearest = locked.filter(m => !kinds.has(m.kind) && kinds.add(m.kind)).slice(0, 3);
  return { metrics, earned, nearest, rest: locked.filter(m => !nearest.includes(m)) };
}
function medalNextHtml(m, value) {
  return `<div class="menu-row medal-next">${medalIconHtml(m)}<span><b>${escapeHtml(m.name)}</b><small>${escapeHtml(m.desc)}</small>
    <span class="line-track" aria-hidden="true"><i style="transform:scaleX(${value / m.at})"></i></span></span><span class="medal-num">${value} из ${m.at}</span></div>`;
}
function renderMedals() {
  const box = document.getElementById('ach-preview'), { earned, nearest } = medalGroups();
  document.getElementById('ach-count').textContent = earned.length ? `${earned.length} получено` : 'Первое уже близко';
  const shown = earned.at(-1) || nearest[0];
  if (!shown || box.dataset.medal === shown.id + earned.length) return;
  box.dataset.medal = shown.id + earned.length;
  box.classList.toggle('is-locked', !earned.length);
  box.innerHTML = medalIconHtml(shown); wireMedalArt(box);
}
function renderMedalsScreen() {
  const { metrics, earned, nearest, rest } = medalGroups(), $ = id => document.getElementById(id);
  $('ach-screen-count').textContent = `Получено ${earned.length} из ${MEDALS.length}`;
  $('ach-earned').hidden = !earned.length;
  $('ach-earned').innerHTML = earned.slice().reverse().map(m => `<div class="tile medal-tile">${medalIconHtml(m)}<b>${escapeHtml(m.name)}</b><small>${escapeHtml(m.desc)}</small></div>`).join('');
  $('ach-next-block').hidden = !nearest.length;
  $('ach-next').innerHTML = nearest.map(m => medalNextHtml(m, metrics[m.kind])).join('');
  $('ach-locked-block').hidden = !rest.length;
  $('ach-locked').innerHTML = rest.map(m => medalNextHtml(m, metrics[m.kind])).join('');
  wireMedalArt($('screen-medals'));
}

/* ---------- Депозит ---------- */
function paymentResult(text, kind = 'info') { paymentReturnNotice = text; paymentReturnKind = kind; }
let paymentReturnKind = 'info', paymentPollTimer = 0;
// После страницы оплаты спрашиваем сервер сами: 2, 4, 8, 15 и 30 секунд, потом останавливаемся.
function pollPayment(step = 0) {
  clearTimeout(paymentPollTimer);
  const waits = [2000, 4000, 8000, 15000, 30000];
  if (!wallet?.pending && !liveTopupRequest()) return;
  if (step >= waits.length) {
    paymentResult('Оплата пока не подтверждена. Если деньги списаны, депозит пополнится сам. Если нет, нажми «Продолжить оплату».');
    renderWallet(); return;
  }
  paymentPollTimer = setTimeout(async () => {
    if (!authToken || document.hidden) return;
    await loadWallet(); pollPayment(step + 1);
  }, waits[step]);
}
function renderPaymentResult() {
  const el = document.getElementById('payment-result');
  el.hidden = !paymentReturnNotice; el.textContent = paymentReturnNotice; el.dataset.kind = paymentReturnKind;
}
function renderDepositTile(signed) {
  document.getElementById('deposit-short').textContent = !signed ? 'Войди, чтобы открыть'
    : !wallet ? (walletError ? 'Не удалось загрузить' : 'Загружаем…')
    : liveMoney() ? `Свободно ${rub(wallet.available)}`
    : wallet.sandbox?.available ? `Проверочный магазин: ${rub(wallet.sandbox.balance)}` : 'Пополнение пока недоступно';
}
function renderWallet() {
  const $ = id => document.getElementById(id), signed = !!(API && authToken), live = signed && liveMoney();
  const sandbox = signed && !!wallet?.sandbox?.available;
  $('wallet-card').setAttribute('aria-busy', String(walletLoading));
  renderDepositTile(signed); renderRefund(); renderDepositRules(); renderPaymentResult();
  $('wallet-legal').hidden = !(live && !legalCurrent());
  $('refund-open').hidden = !live || refundFree() < 100 && !pendingRefund();
  const balance = $('wallet-balance'), top = $('btn-topup'), sub = $('wallet-sub'), note = $('wallet-sim');
  balance.classList.toggle('wallet-skeleton', signed && !wallet && walletLoading);
  $('wallet-label').textContent = sandbox && !live ? 'Проверочный депозит' : 'Свободно';
  balance.textContent = !signed || !wallet ? '—' : rub(live ? wallet.available : sandbox ? wallet.sandbox.balance : wallet.balance);
  const lines = live ? [
    wallet.balance - wallet.reserved > wallet.available ? `Ждёт решения по фото: ${rub(wallet.balance - wallet.reserved - wallet.available)}` : '',
    wallet.reserved ? `Возвращается на карту: ${rub(wallet.reserved)}` : '',
    `Удержано за всё время: ${rub(wallet.charged || 0)}`].filter(Boolean) : signed ? [] : ['Войди в аккаунт, чтобы открыть депозит'];
  sub.replaceChildren(...lines.map(text => { const row = document.createElement('span'); row.textContent = text; return row; }));
  note.hidden = !signed || !wallet || live;
  note.textContent = sandbox ? 'Проверочный магазин ЮKassa. Реальные деньги не списываются, этот остаток нельзя вернуть на карту.'
    : wallet?.payments?.simulated ? 'Реальные деньги не списываются.' : 'Пополнение пока недоступно. Обещания без денег работают как обычно.';
  const pending = live ? wallet.pending : pendingPayment(), resumable = !!pending?.url;
  const canPay = live || sandbox || wallet?.payments?.available === true;
  top.hidden = signed && !!wallet && !canPay;
  top.textContent = window.DisbitTelegram ? 'Пополнить на disbit.ru' : !signed ? 'Войти' : resumable ? 'Продолжить оплату' : live && pending ? 'Повторить запрос оплаты' : 'Пополнить';
  top.disabled = signed && (!wallet || topupBusy || !live && (walletLoading || !!walletError || topupUncertain || !!pending && !resumable));
  top.setAttribute('aria-describedby', 'wallet-state');
  $('wallet-state').textContent = walletError ? (wallet ? 'Не удалось обновить, показаны прежние данные. ' : '') + walletError
    : topupUncertain ? 'Ответ об оплате не получен. Не плати второй раз, сначала проверь операции.'
    : pending && !paymentReturnNotice ? (resumable ? `Пополнение на ${rub(pending.amount)} ждёт оплаты.` : `Пополнение на ${rub(pending.amount)}: ссылка на оплату ещё не получена.`)
    : window.DisbitTelegram && live ? 'Пополнение откроется на сайте. Войди там в этот же аккаунт.' : '';
  $('wallet-retry').hidden = !(signed && (walletError || topupUncertain));
  $('wallet-retry').disabled = walletLoading;
  const history = !signed || !wallet ? [] : (sandbox && !live ? wallet.sandbox.history : wallet.history) || [];
  const box = $('wallet-history'), key = JSON.stringify([clientTimeZone, history.slice(0, 3)]);
  $('wallet-history-block').hidden = !history.length;
  if (box.historyKey !== key) {
    box.historyKey = key; box.innerHTML = history.slice(0, 3).map(operationRow).join('');
    box.querySelectorAll('[data-operation]').forEach(b => b.onclick = () => openOperation(history[Number(b.dataset.operation)]));
  }
}
function renderDepositRules() {
  const panel = document.getElementById('deposit-rules'), items = document.getElementById('deposit-items');
  const terms = new Map((wallet?.terms || []).map(t => [t.habitId, t]));
  const rows = authToken && liveMoney() ? habits.filter(h => !h.archived && terms.has(h.id)) : [];
  panel.hidden = !rows.length;
  if (panel.hidden) return;
  document.getElementById('deposit-note').textContent = 'День закрывается в полночь (' + (wallet.accountZone ? zoneText(wallet.accountZone) : 'время аккаунта') + '). Списание появляется в операциях в течение 10 минут.';
  // Кнопка в фокусе не должна пропадать при обновлении без изменений.
  const key = JSON.stringify([wallet.accountDay || TODAY, rows.map(h => [h.id, h.name, terms.get(h.id)])]);
  if (items.firstChild && items.depositKey === key) return;
  items.depositKey = key;
  const focused = items.contains(document.activeElement) ? document.activeElement.dataset.habitId : null;
  items.innerHTML = rows.map(h => `<button class="menu-row deposit-rule" type="button" data-habit-id="${escapeHtml(h.id)}"><span><b>${escapeHtml(h.name)}</b><small>${escapeHtml(depositExplanation(terms.get(h.id)))}</small></span><span class="menu-value">${rub(terms.get(h.id).amount)}</span></button>`).join('');
  items.querySelectorAll('button').forEach(b => b.onclick = () => openHabitStats(b.dataset.habitId));
  if (focused) [...items.children].find(b => b.dataset.habitId === focused)?.focus({preventScroll: true});
}
function openRefund() {
  document.getElementById('refund-amount').value = '';
  delete document.getElementById('refund-status').dataset.result;
  renderRefund(); openSheet('refund-overlay');
}

/* ---------- Переходы ---------- */
const TAB_SCREENS = new Set(['today', 'marathon', 'friends', 'profile']);
function screenParent(name) {
  const el = document.getElementById('screen-' + name);
  return el.dataset.origin || el.dataset.parent || name;
}
function screenTab(name) { while (!TAB_SCREENS.has(name)) name = screenParent(name); return name; }
function wireProfileUI() {
  const $ = id => document.getElementById(id);
  document.querySelectorAll('.screen[data-parent]').forEach(screen => {
    const title = screen.querySelector('.screen-title'), head = document.createElement('div');
    const back = document.createElement('button');
    back.type = 'button'; back.className = 'head-btn path-back'; back.innerHTML = icon('i-chev-l'); back.setAttribute('aria-label', 'Назад');
    back.onclick = () => switchScreen(screenParent(screen.id.slice(7)));
    head.className = 'screen-head'; title.before(head); head.append(back, title);
  });
  document.addEventListener('click', event => {
    const link = event.target.closest('[data-go]');
    if (!link || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault(); switchScreen(link.dataset.go);
  });
  $('mot-text').addEventListener('input', event => { event.target.dataset.dirty = '1'; });
  $('mot-save').onclick = saveMotivation;
  $('refund-open').onclick = openRefund;
  // На телефоне блокировка настраивается, в браузере её нет: лишнюю строку не показываем.
  const cap = window.Capacitor;
  $('capability-note').hidden = !(cap?.isNativePlatform?.() && cap?.isPluginAvailable?.('AppBlocking'));
}
