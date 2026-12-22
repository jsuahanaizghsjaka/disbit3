/* Подробности обещания: сначала действие на сегодня, ниже история. */
'use strict';
let hstatId = null;

function openHabitStats(id) {
  if (!habits.some(h => h.id === id)) return;
  hstatId = id;
  closeHabitMenu();
  renderHabitStats();
  openSheet('hstat-overlay');
  syncBuddiesFromServer();   // друг мог уже принять приглашение
}

// сколько раз выполнено за последние N дней и сколько из них было обязательных
function habitStatsFor(h, days = 30) {
  let done = 0, required = 0, missed = 0;
  for (let i = 0; i < days; i++) {
    const d = addDays(new Date(), -i), key = dateKey(d);
    if (key < h.createdAt) break;
    const did = doneOn(h, key);
    if (did) done++;
    if (isRequiredOn(h, d)) {
      required++;
      if (!did && key !== TODAY) missed++;
    }
  }
  return { done, required, missed };
}

function scheduleText(h) {
  if (isFlexible(h)) return `${h.weekTarget} ${plural(h.weekTarget, 'день', 'дня', 'дней')} в неделю, любые`;
  const days = h.schedule.join();
  if (h.schedule.length === 7) return 'Каждый день';
  if (days === '0,1,2,3,4') return 'По будням';
  if (days === '5,6') return 'По выходным';
  return h.schedule.map(i => DAY_NAMES[i]).join(', ');
}

function todayActionHtml(h) {
  const id = escapeHtml(h.id), done = isDoneToday(h), min = isMinOn(h, TODAY), count = h.goal.type === 'count';
  const terms = acceptedMoneyTerms(h.id), meta = [scheduleText(h), moneyLine(h) || 'без денег'].join(' · ');
  let title, actions = '';
  if (h.archived) title = 'Обещание в архиве';
  else if (isSkipOn(h, TODAY)) { title = 'Сегодня пропуск, серия сохранена'; actions = `<button type="button" class="btn-ghost full" data-return="${id}">Вернуть в план на сегодня</button>`; }
  else if (!isScheduledToday(h) && !done) title = 'Сегодня не нужно';
  else {
    title = min ? 'Сегодня засчитан минимум' : done ? 'Сегодня выполнено' : 'Сегодня ещё не отмечено';
    if (count) actions = `<div class="detail-count">${markControl(h)}<span>из ${h.goal.target} ${escapeHtml(h.goal.unit || '')}</span></div>`;
    else if (!done || min) actions = `<button type="button" class="btn-primary full" data-check="${id}">${min ? 'Сделать полностью' : activeMoneyTerms(h) ? `${icon('i-camera')}Отметить с фото` : 'Отметить'}</button>`;
    if (!done && h.min) actions += `<button type="button" class="btn-ghost full" data-min="${id}">Минимум: ${escapeHtml(h.min)}</button>`;
    if (done && (!count || min)) actions += `<button type="button" class="btn-ghost full" data-unmark="${id}">Снять отметку</button>`;
  }
  const last = !done && isLastChance(h) ? '<p class="is-gold">Сегодня последний шанс сохранить серию</p>' : '';
  const error = habitMarkErrors.get(h.id);
  return `<section class="detail-today"><div><b>${title}</b><p>${escapeHtml(meta)}</p>${last}${
    activeMoneyTerms(h) ? `<p class="hint">${escapeHtml(depositExplanation(terms))}</p>` : ''}</div>${actions}${
    error ? `<p class="habit-error" role="alert">${escapeHtml(error)}</p>` : ''}</section>`;
}

function habitMapHtml(h) {
  const weeks = 12, start = addDays(weekStartOf(new Date()), -7 * (weeks - 1));
  let cells = '';
  for (let w = 0; w < weeks; w++) for (let i = 0; i < 7; i++) {
    const d = addDays(start, w * 7 + i), key = dateKey(d);
    // Сегодня до полуночи не пропуск: обводим рамкой, но не красим красным.
    const state = key > TODAY ? 'future' : key < h.createdAt ? 'off' : isMinOn(h, key) ? 'l2' : doneOn(h, key) ? 'l4'
      : isSkipOn(h, key) ? 'skip' : key !== TODAY && isRequiredOn(h, d) ? 'miss' : 'off';
    cells += `<i class="hm-cell ${state}${key === TODAY ? ' today' : ''}" title="${formatDay(key)}"></i>`;
  }
  return `<h3 class="section-title">12 недель</h3><div class="hstat-hm" role="img" aria-label="${habitStatsFor(h, 84).done} выполнений за 12 недель">${cells}</div>
    <p class="map-legend"><span><i class="l4"></i>Выполнено</span><span><i class="l2"></i>Минимум</span><span><i class="skip"></i>Пропуск дня</span><span><i class="miss"></i>Не сделано</span></p>`;
}

function renderHabitStats() {
  const h = habits.find(x => x.id === hstatId), body = document.getElementById('hstat-body');
  if (!h || !body) return;
  const terms = acceptedMoneyTerms(h.id), holds = ledger.filter(e => e.habitId === h.id);
  const total = Object.keys(h.history || {}).filter(key => doneOn(h, key)).length;
  const linked = goals.filter(g => (g.habitIds || []).includes(h.id)).map(g => g.name).join(', ');
  document.getElementById('hstat-title').textContent = h.name;
  document.getElementById('hstat-buddy-label').textContent = h.buddy ? 'Сменить друга' : 'Позвать друга';
  document.getElementById('detail-pin').textContent = h.pinned ? 'Открепить' : 'Закрепить';
  document.getElementById('detail-pin').hidden = !!h.archived;
  document.getElementById('detail-archive').textContent = h.archived ? 'Восстановить из архива' : 'В архив';
  // Обещание с принятым денежным условием удалить нельзя: по нему есть история списаний.
  document.getElementById('hstat-del').hidden = !!terms || holds.length > 0;
  document.querySelector('#hstat-overlay .detail-actions').hidden = !!h.archived;
  const tile = (value, label) => `<div class="hstat-tile"><span class="ht-num">${value}</span><span class="ht-lbl">${label}</span></div>`;
  const open = new Set([...body.querySelectorAll('details[open]')].map(node => node.dataset.key));
  const facts = [linked && `Марафон: ${escapeHtml(linked)}`,
    terms && 'Обещание с деньгами нельзя удалить, его можно убрать в архив.'].filter(Boolean);
  body.innerHTML = todayActionHtml(h) +
    `<div class="hstat-grid">${tile(computeStreak(h), 'серия')}${tile(computeBestStreak(h), 'рекорд')}${tile(total, 'выполнено')}</div>` +
    duoHtml(h) + habitMapHtml(h) + facts.map(text => `<p class="hint">${text}</p>`).join('') +
    historyHtml(h) + (holds.length ? `<details class="chart-text" data-key="holds"><summary>Удержано из депозита: ${rub(holdsTotal(holds))}</summary><ul>${
      holds.map(e => `<li>${formatDay(e.day)}: ${rub(e.amount)}</li>`).join('')}</ul></details>` : '');
  body.querySelectorAll('details').forEach(node => { node.open = open.has(node.dataset.key); });
}
function historyHtml(h) {
  const days = Object.keys(h.history || {}).filter(key => doneOn(h, key) || isSkipOn(h, key)).sort().reverse();
  if (!days.length) return '';
  return `<details class="chart-text" data-key="history"><summary>История отметок</summary><ul>${days.map(key =>
    `<li>${formatDay(key)}: ${isSkipOn(h, key) ? 'пропуск дня' : isMinOn(h, key) ? 'минимум' : 'выполнено'}</li>`).join('')}</ul></details>`;
}

/* ---------- МЕНЮ «…» ---------- */
function toggleHabitMenu(open) {
  document.getElementById('hstat-menu').hidden = !open;
  document.getElementById('hstat-menu-btn').setAttribute('aria-expanded', String(open));
}
function closeHabitMenu() { toggleHabitMenu(false); }

function wireHabitStats() {
  const $ = id => document.getElementById(id);
  $('hstat-menu-btn').onclick = event => { event.stopPropagation(); toggleHabitMenu($('hstat-menu').hidden); };
  $('hstat-overlay').addEventListener('click', event => { if (!event.target.closest('#hstat-menu')) closeHabitMenu(); });
  $('hstat-overlay').addEventListener('click', async event => {
    const id = event.target.closest('[data-unmark]')?.dataset.unmark, h = id && habits.find(x => x.id === id);
    if (!h || (activeMoneyTerms(h) && !(await confirmUndo(h)))) return;
    await markToday(h, false, 0);
  });
  $('hstat-edit').onclick = () => { const id = hstatId; closeSheet('hstat-overlay'); openEditSheet(id); };
  $('hstat-buddy').onclick = () => openBuddySheet(hstatId);
  $('hstat-del').onclick = async () => { closeHabitMenu(); if (await deleteHabit(hstatId)) closeSheet('hstat-overlay'); };
}
