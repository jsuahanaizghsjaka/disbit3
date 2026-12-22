/* Отметка дня: карточка на «Сегодня», круг, минимум, счётчик, пропуск дня.
   Любая отметка в приложении проходит через markToday(). */
'use strict';

/* ---------- ДЕНЬГИ И ПРЕДУПРЕЖДЕНИЯ ---------- */
// Условие, по которому сегодня уже возможно удержание. Согласие начинает
// действовать со следующего дня, до этого фото не нужно.
let praisedDay = '';   // день, за который уже поздравили
function activeMoneyTerms(h) {
  const terms = acceptedMoneyTerms(h.id);
  return terms && terms.effectiveDay <= TODAY ? terms : null;
}
function moneyLine(h) {
  const terms = acceptedMoneyTerms(h.id);
  if (!terms) return '';
  return `${rub(terms.amount)} за пропуск${terms.effectiveDay > TODAY ? ' с ' + formatDayLong(terms.effectiveDay) : ''}`;
}
// Сколько спишется, если сегодня больше ничего не сделать.
function moneyAtRisk() {
  return habits.filter(h => isScheduledToday(h) && !isDoneToday(h) && !isSkipOn(h, TODAY) && isRequiredOn(h, new Date()))
    .reduce((sum, h) => sum + (activeMoneyTerms(h)?.amount || 0), 0);
}
// Один пропуск серию не рвёт, второй подряд рвёт: предупреждаем в день перед обрывом.
function isLastChance(h) {
  const today = new Date();
  if (isDoneToday(h) || isSkipOn(h, TODAY) || !isRequiredOn(h, today) || !computeStreak(h)) return false;
  for (let i = 1; i <= 60; i++) {
    const d = addDays(today, -i), key = dateKey(d);
    if (key < h.createdAt) return false;
    if (doneOn(h, key)) return false;
    if (!isSkipOn(h, key) && isRequiredOn(h, d)) return true;
  }
  return false;
}
function streakText(h) {
  const n = computeStreak(h);
  return n ? `серия ${n} ${plural(n, 'день', 'дня', 'дней')}` : '';
}
const capitalized = text => text ? text[0].toUpperCase() + text.slice(1) : '';

/* ---------- СЧЁТЧИК ----------
   Быстрые нажатия «+» складываются и уходят на сервер одним запросом. */
const countDrafts = new Map();
function shownCount(h) { return countDrafts.get(h.id)?.value ?? (h.counts?.[TODAY] || 0); }
function stepCount(h, delta) {
  const value = Math.max(0, Math.min(999, shownCount(h) + delta));
  if (value !== shownCount(h)) draftCount(h, value, 450);
}
function draftCount(h, value, delay) {
  clearTimeout(countDrafts.get(h.id)?.timer);
  countDrafts.set(h.id, { value, timer: setTimeout(() => commitCount(h.id), delay) });
  refreshMarks();
}
async function commitCount(id) {
  const h = habits.find(x => x.id === id), draft = countDrafts.get(id);
  if (!draft) return;
  if (!h) { countDrafts.delete(id); return; }
  if (pendingHabitMarks.has(id)) { draft.timer = setTimeout(() => commitCount(id), 150); return; }
  const full = draft.value >= h.goal.target;
  await markToday(h, full ? true : isMinOn(h, TODAY) ? 'min' : false, draft.value);
  if (countDrafts.get(id) === draft) { countDrafts.delete(id); refreshMarks(); }
}
function openCountInput(h) {
  const dialog = document.getElementById('count-dialog'), input = document.getElementById('count-input');
  if (dialog.open) return;
  document.getElementById('count-title').textContent = h.name;
  document.getElementById('count-label').textContent = `Сколько сделано сегодня${h.goal.unit ? ', ' + h.goal.unit : ''}`;
  document.getElementById('count-goal').textContent = `Цель: ${h.goal.target} ${h.goal.unit || ''}`.trim();
  input.value = shownCount(h) || '';
  dialog.returnValue = 'cancel';
  dialog.addEventListener('close', async () => {
    if (dialog.returnValue !== 'confirm' || !habits.includes(h)) return;
    const value = Math.max(0, Math.min(999, Math.trunc(Number(input.value) || 0)));
    if (value === shownCount(h)) return;
    if (!value && isDoneToday(h) && !(await confirmAction('Обнулить счётчик?', `«${h.name}» снова станет невыполненным.`, 'Обнулить'))) return;
    draftCount(h, value, 0);
  }, { once: true });
  dialog.showModal();
  input.select();
}

/* ---------- КНОПКИ ---------- */
function markControl(h) {
  const id = escapeHtml(h.id), name = escapeHtml(h.name), busy = pendingHabitMarks.has(h.id) ? ' aria-busy="true"' : '';
  if (isSkipOn(h, TODAY)) {
    return `<button type="button" class="habit-check is-skip" data-return="${id}" aria-label="Вернуть в сегодняшний план: ${name}">${icon('i-pause')}</button>`;
  }
  if (h.goal.type === 'count') {
    const value = shownCount(h);
    return `<div class="count-stepper${value >= h.goal.target ? ' is-full' : ''}"${busy}>
      <button type="button" data-count-step="-1" data-id="${id}" aria-label="Меньше: ${name}"${value ? '' : ' disabled'}>${icon('i-minus')}</button>
      <button type="button" class="count-value" data-count-input="${id}" aria-label="${value} из ${h.goal.target}. Ввести число: ${name}">${value}</button>
      <button type="button" data-count-step="1" data-id="${id}" aria-label="Больше: ${name}">${icon('i-plus')}</button>
    </div>`;
  }
  const min = isMinOn(h, TODAY), full = isDoneToday(h) && !min;
  return `<button type="button" class="habit-check${full ? ' is-full' : min ? ' is-min' : ''}" data-check="${id}" aria-pressed="${full}"${busy}
    aria-label="${full ? 'Снять отметку' : min ? 'Минимум отмечен. Отметить полностью' : 'Отметить'}: ${name}">${
    full ? icon('i-check') : !min && activeMoneyTerms(h) ? icon('i-camera') : ''}</button>`;
}
function minimumButton(h) {
  if (!h.min || isDoneToday(h) || isSkipOn(h, TODAY)) return '';
  return `<button type="button" class="min-btn" data-min="${escapeHtml(h.id)}"><span class="min-dot" aria-hidden="true"></span><span>Минимум: ${escapeHtml(h.min)}</span></button>`;
}
function habitCaption(h, off = false) {
  const min = isMinOn(h, TODAY), done = isDoneToday(h), streak = streakText(h);
  if (off && !done) return `<span>Не сегодня${streak ? ' · ' + streak : ''}</span>`;
  if (isSkipOn(h, TODAY)) return `<span class="is-gold">День пропущен</span>${streak ? `<span>${capitalized(streak)}</span>` : ''}`;
  const lines = [];
  const proof = done && acceptedMoneyTerms(h.id)?.pendingDay === TODAY ? ' · фото на проверке' : '';
  if (min) lines.push(`<span class="is-gold">Минимум${streak ? ' · ' + streak : ''}${proof}</span>`);
  else if (done) lines.push(`<span class="is-good">Выполнено${streak ? ' · ' + streak : ''}${proof}</span>`);
  if (h.goal.type === 'count' && !done) lines.push(`<span>${shownCount(h)} из ${h.goal.target} ${escapeHtml(h.goal.unit || '')}</span>`);
  if (isFlexible(h)) lines.push(`<span>${doneInWeekBefore(h, new Date()) + (done ? 1 : 0)} из ${h.weekTarget} на неделе</span>`);
  if (!done) {
    if (isLastChance(h)) lines.push('<span class="is-gold">Сегодня последний шанс сохранить серию</span>');
    else if (h.goal.type !== 'count' && !isFlexible(h)) lines.push(`<span>${streak ? capitalized(streak) : 'Начни сегодня'}</span>`);
    const money = moneyLine(h);
    if (money) lines.push(`<span>${money}</span>`);
  }
  return lines.join('');
}
function buddyPair(h) {
  if (!h.buddy) return '';
  const friend = friendByLogin(h.buddy), fp = friendProfile(friend, h.buddy), done = buddyDoneToday(h);
  const ava = (lit, bg, inner, label) => `<span class="pair-ava${lit ? ' lit' : ''}" style="background:${bg}" role="img" aria-label="${escapeHtml(label)}">${inner}</span>`;
  return `<span class="buddy-pair">${
    ava(isDoneToday(h), avaBg(profile), avatarHtml(profile), 'Ты: ' + (isDoneToday(h) ? 'выполнено' : 'ещё нет'))}${
    ava(done === true, avaBg(fp), friendAvaHtml(friend, h.buddy), fp.name + ': ' + (done ? 'выполнено' : done === false ? 'ещё нет' : 'нет данных'))}<span>вместе</span></span>`;
}

function habitCard(h, off) {
  const card = document.createElement('div');
  const min = isMinOn(h, TODAY), done = isDoneToday(h);
  card.className = 'habit' + (done ? min ? ' minimum' : ' done' : '') + (off ? ' off' : '') + (isSkipOn(h, TODAY) ? ' skipped' : '') +
    (pendingHabitMarks.has(h.id) ? ' habit-saving' : '');
  card.dataset.hid = h.id;          // якорь для FLIP-анимации переезда
  card.style.setProperty('--habit-color', safeColor(h.color));
  card.innerHTML = `
    <div class="habit-icon">${iconOf(h.icon)}</div>
    <button type="button" class="habit-main" data-stats="${escapeHtml(h.id)}" aria-label="Подробности: ${escapeHtml(h.name)}">
      <span class="habit-name">${h.pinned ? icon('i-bookmark', 'ic habit-pinned') : ''}${escapeHtml(h.name)}</span>
      <span class="habit-caption">${habitCaption(h, off)}${buddyPair(h)}</span>
    </button>
    ${off ? '' : markControl(h)}
    ${off ? '' : minimumButton(h)}`;
  return card;
}

/* ---------- СПИСОК НА «СЕГОДНЯ» ---------- */
const habitCardSignatures = new WeakMap();
function renderHabits() {
  const list = document.getElementById('habit-list'), offList = document.getElementById('offday-list');
  const existing = new Map([...document.querySelectorAll('#screen-today .habit[data-hid]')].map(node => [node.dataset.hid, node]));
  // От фото берём отпечаток, а не весь base64: его сравнивать дорого.
  const photoSig = p => p ? p.length + ':' + p.slice(-24) : '';
  const shared = JSON.stringify([authToken, TODAY, clientTimeZone, profile.name, profile.color, profile.emoji, photoSig(profile.photo),
    profile.mark, serverFriends.map(f => ({ ...f, photo: photoSig(f.photo) }))]);
  const reconcile = (container, items, off) => {
    const wanted = new Set(items.map(h => h.id));
    [...container.children].forEach(node => { if (!wanted.has(node.dataset.hid)) node.remove(); });
    items.forEach((h, index) => {
      const signature = shared + JSON.stringify([h, off, pendingHabitMarks.has(h.id), countDrafts.get(h.id)?.value, acceptedMoneyTerms(h.id)]);
      let node = existing.get(h.id);
      if (!node || habitCardSignatures.get(node) !== signature) {
        const next = habitCard(h, off); habitCardSignatures.set(next, signature);
        if (node?.parentElement === container) node.replaceWith(next); else node?.remove();
        node = next;
      }
      if (container.children[index] !== node) container.insertBefore(node, container.children[index] || null);
    });
  };
  const active = habits.filter(h => !h.archived);
  document.getElementById('empty-state').hidden = active.length > 0;
  document.getElementById('screen-today').classList.toggle('no-habits', !active.length);
  document.getElementById('btn-summary').hidden = !active.length;

  // Гибкое обещание, закрытое сегодня, остаётся на виду: его можно поправить.
  const today = active.filter(h => isScheduledToday(h) || isDoneToday(h) || isSkipOn(h, TODAY));
  const off = active.filter(h => !today.includes(h));
  const closed = h => Number(isDoneToday(h) || isSkipOn(h, TODAY));
  const order = [...today].sort((a, b) => closed(a) - closed(b) || Number(b.pinned) - Number(a.pinned));
  reconcile(list, order, false);
  reconcile(offList, settings.showOffday ? off : [], true);
  document.getElementById('offday-block').hidden = !settings.showOffday || !off.length;

  document.querySelectorAll('#screen-today .habit-error').forEach(node => node.remove());
  document.querySelectorAll('#screen-today .habit[data-hid]').forEach(card => {
    const message = habitMarkErrors.get(card.dataset.hid);
    if (!message) return;
    const error = document.createElement('p'); error.className = 'habit-error'; error.setAttribute('role', 'alert');
    error.textContent = message + ' Нажми отметку, чтобы повторить.'; card.append(error);
  });
}

function renderProgress() {
  const today = habits.filter(h => !h.archived && (isScheduledToday(h) || isDoneToday(h)));
  const skipped = today.filter(h => isSkipOn(h, TODAY)).length;
  const total = today.length - skipped, done = today.filter(isDoneToday).length;
  document.getElementById('done-count').textContent = done;
  document.getElementById('total-count').textContent = total;
  document.getElementById('today-count').hidden = !total;
  const note = document.getElementById('today-note');
  note.textContent = skipped ? (total ? ' · день пропущен' : 'День пропущен') : !total ? 'На сегодня ничего не запланировано' : '';
  document.getElementById('today-fill').style.transform = `scaleX(${total ? done / total : skipped ? 1 : 0})`;
  document.querySelector('#screen-today .today-progress').hidden = !habits.some(h => !h.archived);
  const risk = moneyAtRisk(), hasMoney = today.some(activeMoneyTerms);
  const pill = document.getElementById('at-risk');
  pill.hidden = !hasMoney;
  pill.classList.toggle('is-safe', !risk);
  pill.textContent = risk ? `Под риском ${rub(risk)}` : 'Деньги в безопасности';
  // После 20:00 или когда всё закрыто, «Итог дня» становится заметным.
  document.getElementById('btn-summary').classList.toggle('is-ready',
    new Date().getHours() >= 20 || (total + skipped > 0 && done === total));
}

function renderTodayMarathon() {
  const box = document.getElementById('today-marathon'), g = activeJourney();
  const show = g && goalPct(g) < 100;
  box.hidden = !show;
  if (!show) return;
  const done = Math.min(stepsDone(g), g.steps);
  document.getElementById('today-marathon-name').textContent = g.name;
  document.getElementById('today-marathon-steps').textContent = `${done} из ${g.steps}`;
  document.getElementById('today-marathon-fill').style.transform = `scaleX(${done / g.steps})`;
  box.setAttribute('aria-label', `Марафон: ${g.name}, ${done} из ${g.steps} шагов. Открыть`);
}

function renderRewardBanner() {
  const box = document.getElementById('reward-banner'), r = availableReward();
  box.hidden = !r;
  if (!r) { box.replaceChildren(); return; }
  box.innerHTML = `${icon('i-gift')}<b>Награда: ${escapeHtml(r.text)}</b><button type="button" class="text-btn">Забрать</button>`;
  box.querySelector('button').onclick = () => {
    r.claimed = true; saveJson(REWARDS_KEY, rewards); render();
    toast('Награда твоя. Заслуженно', { action: 'Отменить', onAction: () => { r.claimed = false; saveJson(REWARDS_KEY, rewards); render(); } });
  };
}

function renderToday() {
  renderWeek();
  renderTodayMarathon();
  renderRewardBanner();
  renderHabits();
  renderProgress();
}

/* ---------- ОТМЕТКА ---------- */
// Перерисовка не должна сбрасывать фокус с кнопки, которую только что нажали.
function refreshMarks() {
  const active = document.activeElement;
  const data = active?.matches?.('[data-check],[data-count-step],[data-count-input],[data-min]') ? { ...active.dataset } : null;
  const scope = active?.closest?.('.sheet-overlay,.screen')?.id;
  render();
  if (!document.getElementById('day-overlay').hidden) renderDaySheet();
  if (!document.getElementById('hstat-overlay').hidden) renderHabitStats();
  if (!data || active.isConnected || !scope) return;
  const id = data.check || data.countInput || data.min || data.id;
  const same = [...document.querySelectorAll(`#${scope} button`)].filter(b => (b.dataset.check || b.dataset.countInput || b.dataset.min || b.dataset.id) === id);
  (same.find(b => Object.entries(data).every(([key, value]) => b.dataset[key] === value)) || same[0])?.focus({ preventScroll: true });
}

async function saveMark(h, mark, count) {
  return apiCallStrict('PUT', `/habits/${h.id}/day/${TODAY}`, { done: mark === true || mark === 'min', minimum: mark === 'min', count });
}
/* mark: true (полностью), 'min' (минимум) или false. Возвращает true, если сохранено. */
async function markToday(h, mark, count = h.counts?.[TODAY] || 0, { quiet = false } = {}) {
  const owner = authToken;
  if (!h || h.archived || pendingHabitMarks.has(h.id)) return false;
  if (!isEditableDay(TODAY)) { toast('День сменился. Обнови приложение перед отметкой.'); return false; }
  const before = { mark: h.history[TODAY] || false, count: h.counts[TODAY] || 0, done: isDoneToday(h) };
  const next = mark === true || mark === 'min';
  let proof = '';
  habitMarkErrors.delete(h.id); pendingHabitMarks.add(h.id); refreshMarks();
  try {
    if (next && !before.done && activeMoneyTerms(h)) {
      proof = await requireCompletionProof(h);
      if (!proof) return false;
    }
    if (owner !== authToken || !habits.includes(h)) return false;
    if (API && authToken) {
      let result = await saveMark(h, mark, count);
      // Условие могли включить на другом устройстве: сервер об этом знает, а здесь ещё нет.
      if (result.status === 409 && next && !before.done && !proof) {
        proof = await requireCompletionProof(h);
        if (!proof) return false;
        result = await saveMark(h, mark, count);
      }
      if (owner !== authToken || !habits.includes(h)) return false;
      if (result.error) { habitMarkErrors.set(h.id, result.error); return false; }
      applyPromiseSkipQuota(result.quota);
    }
    h.history[TODAY] = mark; h.counts[TODAY] = count;
    const delta = Number(isDoneToday(h)) - Number(before.done);
    // помним, сколько принесло конкретное обещание: при удалении спишем ровно столько
    h.bit = Math.max(0, (h.bit || 0) + delta);
    save(); addBit(delta);
  } finally {
    pendingHabitMarks.delete(h.id);
    flipHabits(refreshMarks);
  }
  if (proof || acceptedMoneyTerms(h.id)) void loadWallet();
  if (next) hapticTap();
  celebrateFinishedGoal();
  if (!quiet) announceMark(h, mark, before, proof);
  return true;
}
function announceMark(h, mark, before, proof) {
  const done = isDoneToday(h);
  if (done === before.done && mark === before.mark) return;          // промежуточный шаг счётчика
  const undo = { action: 'Отменить', onAction: () => markToday(h, before.mark, before.count, { quiet: true }) };
  if (proof === 'sent') { toast('Выполнено. Фото на проверке', { action: 'Поделиться', onAction: () => sharePromiseCard(h) }); return; }
  if (!done) { if (before.done) toast('Отметка снята', undo); return; }
  if (mark === 'min') { toast('Минимум засчитан, серия сохранена', undo); return; }
  if (todayPct() === 100 && praisedDay !== TODAY) { praisedDay = TODAY; hapticSuccess(); toast('Всё на сегодня выполнено', undo); return; }
  toast(before.done ? 'Выполнено полностью' : 'Выполнено · +1 бит', undo);
}
async function tapCheck(id) {
  const h = habits.find(x => x.id === id);
  if (!h) return;
  const full = isDoneToday(h) && !isMinOn(h, TODAY);
  if (!full) { await markToday(h, true); return; }
  if (activeMoneyTerms(h) && !(await confirmUndo(h))) return;
  await markToday(h, false, 0);
}
async function returnToPlan(id) {
  const h = habits.find(x => x.id === id);
  if (!h || !isSkipOn(h, TODAY)) return;
  if (!(await confirmAction('Вернуть обещание в сегодняшний план?',
    `«${h.name}» снова нужно будет выполнить сегодня. Остальные обещания останутся пропущенными, пропуск дня не вернётся.`, 'Вернуть'))) return;
  await markToday(h, false, 0, { quiet: true });
}

/* ---------- ПРОПУСК ДНЯ ---------- */
let skippingDay = false;
function openTodayMenu(open) {
  const menu = document.getElementById('today-menu'), button = document.getElementById('today-menu-btn');
  if (open) {
    const left = skipsLeft(), skip = document.getElementById('today-skip');
    const waiting = habits.some(h => isScheduledToday(h) && !isDoneToday(h) && !isSkipOn(h, TODAY));
    skip.disabled = !waiting || left <= 0;
    document.getElementById('today-skip-left').textContent = !waiting ? 'Нечего пропускать' : `Осталось ${left} в этом месяце`;
  }
  menu.hidden = !open; button.setAttribute('aria-expanded', String(open));
}
async function skipWholeDay() {
  const owner = authToken;
  const waiting = () => habits.filter(h => isScheduledToday(h) && !isDoneToday(h) && !isSkipOn(h, TODAY));
  if (skippingDay || !isEditableDay(TODAY) || !waiting().length) return;
  if (API && authToken) await refreshPromiseSkipQuota();
  if (owner !== authToken) return;
  if (skipsLeft() <= 0) { toast('Пропуски дня закончились'); return; }
  const names = waiting().map(h => `«${h.name}»`);
  const reason = (profile.motivation?.text || '').trim();
  if (!(await confirmAction('Пропустить весь день?',
    `${reason ? `Ты делаешь это ради: «${reason.slice(0, 120)}». ` : ''}Серии сохранятся, деньги не спишутся. Пропустим: ${names.slice(0, 4).join(', ')}${names.length > 4 ? ` и ещё ${names.length - 4}` : ''}. Выполненное останется.`, 'Пропустить день'))) return;
  const first = waiting()[0];
  if (owner !== authToken || skippingDay || !first) return;
  skippingDay = true;
  try {
    if (API && authToken) {
      const result = await apiCallStrict('PUT', `/habits/${first.id}/day/${TODAY}`, { skip: true, done: false, count: 0 });
      if (owner !== authToken) return;
      if (result.error) { toast(result.error); return; }
      applyPromiseSkipQuota(result.quota);
      if (!Array.isArray(result.habits)) { toast('Не удалось обновить обещания. Обнови приложение.'); return; }
      habits = result.habits; habits.forEach(migrate);
    } else {
      waiting().forEach(h => { h.history[TODAY] = 'skip'; });
      skips.left--; saveSkips();
    }
    save(); refreshMarks();
    toast('День пропущен, серии сохранены');
  } finally { skippingDay = false; }
}

/* ---------- ИТОГ ДНЯ ---------- */
function showDaySummary() {
  const today = habits.filter(h => !h.archived && (isScheduledToday(h) || isDoneToday(h)));
  const done = today.filter(isDoneToday), left = today.filter(h => !isDoneToday(h) && !isSkipOn(h, TODAY));
  const skipped = today.length - done.length - left.length, risk = moneyAtRisk();
  const row = (h, text, cls = '') => `<div class="ledger-row"><span class="ledger-icon">${iconOf(h.icon)}</span>
    <div class="ledger-main"><div class="ledger-name">${escapeHtml(h.name)}</div><div class="ledger-day ${cls}">${text}</div></div></div>`;
  document.getElementById('summary-body').innerHTML =
    `<p class="summary-lead">${!today.length ? 'На сегодня ничего не запланировано' : !left.length ? 'Всё на сегодня закрыто'
      : `Осталось ${left.length} ${plural(left.length, 'обещание', 'обещания', 'обещаний')}`}</p>` +
    (risk ? `<p class="summary-risk">Под риском ${rub(risk)}. Спишется из депозита после полуночи, если не отметить.</p>` : '') +
    left.map(h => row(h, [isLastChance(h) ? 'последний шанс сохранить серию' : 'не отмечено', moneyLine(h)].filter(Boolean).join(' · '), 'is-gold')).join('') +
    done.map(h => row(h, [isMinOn(h, TODAY) ? 'минимум' : 'выполнено', streakText(h)].filter(Boolean).join(' · '), isMinOn(h, TODAY) ? 'is-gold' : 'is-good')).join('') +
    (skipped ? `<p class="hint">Пропуск дня: ${skipped} ${plural(skipped, 'обещание', 'обещания', 'обещаний')}. Серии сохранены.</p>` : '') +
    goals.filter(g => isMarathon(g) && goalPct(g) < 100).map(g => {
      const steps = marathonHabits(g).filter(isDoneToday).length;
      return `<div class="ledger-row"><span class="ledger-icon">${icon('i-target')}</span><div class="ledger-main"><div class="ledger-name">${escapeHtml(g.name)}</div>
        <div class="ledger-day">${steps ? `+${steps} ${plural(steps, 'шаг', 'шага', 'шагов')} сегодня` : 'Сегодня шагов не было'} · ${Math.min(stepsDone(g), g.steps)} из ${g.steps}</div></div></div>`;
    }).join('');
  openSheet('summary-overlay');
}

function wireMarks() {
  const find = id => habits.find(h => h.id === id);
  let longPress = 0, pressed = false;
  document.addEventListener('click', event => {
    const button = event.target.closest?.('button');
    if (!button) return;
    const data = button.dataset;
    if (pressed && data.countStep) { pressed = false; return; }
    if (data.check) void tapCheck(data.check);
    else if (data.min) { const h = find(data.min); if (h) void markToday(h, 'min'); }
    else if (data.return) void returnToPlan(data.return);
    else if (data.countStep) { const h = find(data.id); if (h) stepCount(h, Number(data.countStep)); }
    else if (data.countInput) { const h = find(data.countInput); if (h) openCountInput(h); }
    else if (data.stats) openHabitStats(data.stats);
  });
  // Долгое нажатие на «−» или «+» открывает ввод числа.
  document.addEventListener('pointerdown', event => {
    clearTimeout(longPress); pressed = false;
    const button = event.target.closest?.('[data-count-step]');
    const h = button && find(button.dataset.id);
    if (h) longPress = setTimeout(() => { pressed = true; openCountInput(h); }, 550);
  });
  ['pointerup', 'pointercancel', 'scroll'].forEach(type => document.addEventListener(type, () => clearTimeout(longPress), true));
  document.addEventListener('contextmenu', event => { if (event.target.closest?.('[data-count-step]')) event.preventDefault(); });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) for (const [id, draft] of countDrafts) { clearTimeout(draft.timer); void commitCount(id); }
  });

  const $ = id => document.getElementById(id);
  $('today-menu-btn').onclick = event => { event.stopPropagation(); openTodayMenu($('today-menu').hidden); };
  $('today-skip').onclick = () => { openTodayMenu(false); void skipWholeDay(); };
  document.addEventListener('click', event => { if (!$('today-menu').hidden && !event.target.closest('#today-menu')) openTodayMenu(false); });
  document.addEventListener('keydown', event => { if (event.key === 'Escape' && !$('today-menu').hidden) { openTodayMenu(false); $('today-menu-btn').focus(); } });
  $('today-marathon').onclick = () => switchScreen('marathon');
  $('btn-summary').onclick = showDaySummary;
  document.querySelectorAll('[data-example]').forEach(button => { button.onclick = () => openAddSheet(HABIT_EXAMPLES[button.dataset.example]); });
}
const HABIT_EXAMPLES = {
  read: { name: 'Читать 10 страниц', icon: 'svg:i-h-book', min: '1 страница' },
  water: { name: 'Выпить воду', icon: 'svg:i-h-water', goal: { target: 6, unit: 'стаканов' }, min: '' },
  walk: { name: 'Прогулка 20 минут', icon: 'svg:i-h-run', min: 'Выйти на 5 минут' }
};
