/* Марафоны и цели без шагов: экран, форма, окно финиша. */
'use strict';
const GOAL_LENGTHS = [7, 14, 21, 30];
function goalFinished(g) { return !!g.closedAt || goalPct(g) >= 100; }
function goalExpired(g) { return !!g.deadline && g.deadline < TODAY && !goalFinished(g); }
function activeJourney() {
  const open = goals.filter(g => isMarathon(g) && !goalFinished(g));
  return open.find(g => g.id === profile.activeGoal) || open[0];
}
function chooseJourney(id) {
  profile.activeGoal = id; saveJson(PROFILE_KEY, profile); render();
  document.querySelector('#walker .walker-card')?.scrollIntoView({ block: 'center', behavior: motionReduced() ? 'auto' : 'smooth' });
}
function stepsText(g) { return `${Math.min(stepsDone(g), g.steps)} из ${g.steps} ${plural(g.steps, 'шага', 'шагов', 'шагов')}`; }
function deadlineText(g) { return !g.deadline ? 'Без срока' : goalExpired(g) ? `Срок прошёл ${formatDayLong(g.deadline)}` : `До ${formatDayLong(g.deadline)}`; }
function goalMenuHtml(g) {
  const id = escapeHtml(g.id);
  return `<div class="head-menu-wrap"><button class="head-btn" type="button" data-goal-menu="${id}" aria-expanded="false" aria-label="Действия: ${escapeHtml(g.name)}">${icon('i-dots')}</button>
    <div class="head-menu" hidden><button type="button" data-goal-edit="${id}">Изменить</button><button type="button" class="danger" data-goal-delete="${id}">Удалить</button></div></div>`;
}

/* ---------- Экран ---------- */
function renderJourneyLinks() {
  const g = activeJourney(), box = document.getElementById('marathon-linked');
  document.getElementById('open-avatar').textContent = `${profile.bit} ${plural(profile.bit, 'бит', 'бита', 'бит')}`;
  if (!g) {
    box.innerHTML = '<div class="friends-state"><h2>Собери обещания в путь</h2><p>Выбери обещания и длину. Каждое выполненное обещание станет шагом к финишу.</p></div>';
    return;
  }
  const finished = goals.filter(x => isMarathon(x) && goalPct(x) >= 100).length;
  const medal = MEDALS.find(m => m.kind === 'marathons' && m.at === finished + 1), linked = marathonHabits(g), left = g.steps - stepsDone(g);
  const expired = goalExpired(g) ? `<section class="card expired-card"><b>Срок прошёл ${escapeHtml(formatDayLong(g.deadline))}</b><p class="hint">Пройдено ${stepsText(g)}. Шаги сохранятся.</p>
      <button class="btn-primary full" type="button" data-goal-extend="${escapeHtml(g.id)}">Продлить на неделю</button>
      <div class="detail-actions"><button class="btn-ghost" type="button" data-goal-open="${escapeHtml(g.id)}">Без срока</button><button class="btn-ghost" type="button" data-goal-close="${escapeHtml(g.id)}">Завершить</button></div></section>` : '';
  box.innerHTML = expired + (medal && !expired ? `<div class="card finish-hint"><img src="icons/medals/${medal.art}" width="44" height="44" alt=""><span><b>На финише: медаль «${escapeHtml(medal.name)}»</b><small>${plural(left, 'Остался', 'Осталось', 'Осталось')} ${left} ${plural(left, 'шаг', 'шага', 'шагов')}</small></span></div>` : '')
    + '<h2 class="section-title">Шаги сегодня</h2>'
    + (linked.length ? linked.map(h => {
      const off = !isScheduledOn(h, new Date()) && !isDoneToday(h);
      const state = isSkipOn(h, TODAY) ? 'Пропуск дня, серия сохранена' : off ? 'Не сегодня' : h.goal.type === 'count' ? `${shownCount(h)} из ${h.goal.target} ${escapeHtml(h.goal.unit || '')}` : isMinOn(h, TODAY) ? 'Минимум засчитан' : isDoneToday(h) ? 'Шаг сделан' : 'Ждёт отметки';
      return `<div class="card step-row"><button class="step-open" type="button" data-stats="${escapeHtml(h.id)}"><span class="habit-icon" style="--habit-color:${safeColor(h.color)}">${iconOf(h.icon)}</span><span><b>${escapeHtml(h.name)}</b><small>${state}</small></span></button>${h.archived || off ? '' : markControl(h)}${h.archived || off ? '' : minimumButton(h)}</div>`;
    }).join('') : `<p class="hint">Обещаний в марафоне не осталось. <button class="text-btn" type="button" data-goal-edit="${escapeHtml(g.id)}">Выбрать другие</button></p>`);
}
function renderGoals() {
  const $ = id => document.getElementById(id), active = activeJourney();
  const others = goals.filter(g => isMarathon(g) && g !== active && !goalFinished(g)), manual = goals.filter(g => !isMarathon(g) && !goalFinished(g)), done = goals.filter(goalFinished);
  const row = (g, sub, attr) => `<div class="menu-row"><button class="step-open" type="button" ${attr}="${escapeHtml(g.id)}"><span class="g-icon">${iconOf(g.icon)}</span><span><b>${escapeHtml(g.name)}</b><small>${sub}</small></span></button>${goalMenuHtml(g)}</div>`;
  $('goals-card').hidden = !others.length;
  $('goal-list').innerHTML = others.map(g => row(g, `${stepsText(g)} · <span class="${goalExpired(g) ? 'is-gold' : ''}">${escapeHtml(deadlineText(g))}</span>`, 'data-gselect')).join('');
  $('goals-manual').hidden = !manual.length;
  $('manual-list').innerHTML = manual.map(g => `<div class="menu-row manual-goal"><span><b>${escapeHtml(g.name)}</b><small>${goalPct(g)}% · <span class="${goalExpired(g) ? 'is-gold' : ''}">${escapeHtml(deadlineText(g))}</span></small>
      <span class="line-track" aria-hidden="true"><i style="transform:scaleX(${goalPct(g) / 100})"></i></span></span>
      <span class="count-stepper"><button type="button" data-gbump="-5" data-id="${escapeHtml(g.id)}" aria-label="Минус 5 процентов: ${escapeHtml(g.name)}">${icon('i-minus')}</button><button type="button" data-gbump="5" data-id="${escapeHtml(g.id)}" aria-label="Плюс 5 процентов: ${escapeHtml(g.name)}">${icon('i-plus')}</button></span>${goalMenuHtml(g)}</div>`).join('');
  $('goals-finished').hidden = !done.length;
  $('finished-list').innerHTML = done.map(g => row(g, g.closedAt && goalPct(g) < 100 ? `Завершён ${formatDayLong(g.closedAt)}${isMarathon(g) ? ' · ' + stepsText(g) : ''}` : isMarathon(g) ? `Пройден · ${g.steps} ${plural(g.steps, 'шаг', 'шага', 'шагов')}` : 'Цель достигнута', 'data-gresult')).join('');
  $('btn-goal-add').className = (active ? 'btn-ghost' : 'btn-primary') + ' full';
  renderJourneyLinks();
}
function changeGoal(id, patch, message) {
  const g = goals.find(x => x.id === id); if (!g) return;
  const before = { ...g };
  Object.assign(g, patch); saveJson(GOALS_KEY, goals); render();
  toast(message, { action: 'Отменить', onAction() {
    for (const key of Object.keys(patch)) if (!(key in before)) delete g[key];
    Object.assign(g, before); saveJson(GOALS_KEY, goals); render();
  } });
}
async function deleteGoal(id) {
  const g = goals.find(x => x.id === id);
  if (!g || !await confirmAction(isMarathon(g) ? 'Удалить марафон?' : 'Удалить цель?', `«${g.name}» исчезнет вместе с прогрессом. Обещания и их история останутся.`, 'Удалить')) return;
  goals = goals.filter(x => x !== g); saveJson(GOALS_KEY, goals); render();
}
function bumpGoal(id, delta) {
  const g = goals.find(x => x.id === id); if (!g) return;
  g.progress = Math.max(0, Math.min(100, (g.progress || 0) + delta));
  saveJson(GOALS_KEY, goals); render();
  document.querySelector(`[data-gbump="${delta}"][data-id="${CSS.escape(id)}"]`)?.focus({ preventScroll: true });
  if (g.progress === 100 && !g.doneShown) { g.doneShown = true; saveJson(GOALS_KEY, goals); showMarathonDone(g); }
}

/* ---------- Форма ---------- */
function openGoalSheet(id = null) {
  const $ = x => document.getElementById(x), g = goals.find(x => x.id === id);
  clearFieldErrors($('goal-overlay'));
  editingGoalId = g ? id : null;
  $('goal-sheet-title').textContent = !g ? 'Новый марафон' : isMarathon(g) ? 'Изменить марафон' : 'Изменить цель';
  $('g-name').value = g?.name || '';
  $('g-deadline').value = g?.deadline || '';
  $('g-manual').checked = !!g && !isMarathon(g);
  $('goal-more').open = !!g && (!isMarathon(g) || !!g.deadline);
  setGoalLength(g?.steps || 21);
  buildIconPicker('goal-icon-picker', g?.icon || 'svg:i-h-run');
  buildScenePicker('goal-scene-picker', g?.scene || SCENES[0].id);
  buildMarathonHabits(g);
  updateGoalForm();
  openSheet('goal-overlay');
}
function setGoalLength(value, custom = !GOAL_LENGTHS.includes(value)) {
  document.getElementById('g-steps').value = value;
  document.getElementById('goal-overlay').dataset.length = custom ? 'custom' : String(value);
  updateGoalForm();
}
function updateGoalForm() {
  const $ = id => document.getElementById(id), manual = $('g-manual').checked, mode = $('goal-overlay').dataset.length;
  $('goal-route').hidden = manual;
  document.querySelectorAll('#g-lengths button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.steps === mode)));
  $('g-steps-row').hidden = mode !== 'custom';
  $('g-habits-count').textContent = `${checkedMarathonHabits().length} из ${MARATHON_MAX_HABITS}`;
  const suggested = manual ? null : suggestedSteps(), steps = Number($('g-steps').value) || 0, hint = $('g-steps-hint');
  hint.hidden = !suggested || suggested === steps;
  hint.dataset.suggest = suggested || '';
  hint.textContent = suggested ? `До ${formatDayLong($('g-deadline').value)} успеешь ${suggested} ${plural(suggested, 'шаг', 'шага', 'шагов')}. Поставить` : '';
}
function updateJourneyForm() { updateGoalForm(); }
function buildMarathonHabits(g) {
  const box = document.getElementById('goal-habit-list'), mine = new Set(g?.habitIds || []);
  const list = habits.filter(h => !h.archived || mine.has(h.id));
  box.innerHTML = list.length ? list.map(h => {
    const taken = habitTakenBy(h.id, g?.id || null);
    return `<label class="menu-row mh-row${taken ? ' taken' : ''}"><span class="habit-icon" style="--habit-color:${safeColor(h.color)}">${iconOf(h.icon)}</span><span><b>${escapeHtml(h.name)}</b>${taken ? `<small>Уже в марафоне «${escapeHtml(taken.name)}»</small>` : ''}</span>
      <input type="checkbox" class="mh-check" value="${escapeHtml(h.id)}"${mine.has(h.id) ? ' checked' : ''}${taken ? ' disabled' : ''}></label>`;
  }).join('') : '<p class="menu-note">Марафон собирается из обещаний, а их пока нет.</p><div class="menu-buttons"><button class="btn-ghost" type="button" id="g-first-promise">Создать обещание</button></div>';
  box.querySelector('#g-first-promise')?.addEventListener('click', () => { closeSheet('goal-overlay'); openAddSheet(); });
  box.onchange = event => {
    if (checkedMarathonHabits().length > MARATHON_MAX_HABITS) { event.target.checked = false; toast(`В марафоне не больше ${MARATHON_MAX_HABITS} обещаний`); }
    clearFieldError('goal-habit-list'); updateGoalForm();
  };
}
function checkedMarathonHabits() { return [...document.querySelectorAll('#goal-habit-list .mh-check:checked')].map(c => c.value); }
/* Сколько шагов успеть до срока: шаг это случай выполнения, а не день. */
function stepsFor(h, from, to) {
  const days = Math.floor((to - from) / 86400000) + 1;
  if (days <= 0) return 0;
  if (isFlexible(h)) return Math.min(days, Math.round(days / 7 * Number(h.weekTarget)));
  let n = 0, d = new Date(from);
  for (let i = 0; i < days; i++, d = addDays(d, 1)) if (h.schedule.includes(dayIdx(d))) n++;
  return n;
}
function suggestedSteps() {
  const value = document.getElementById('g-deadline').value; if (!value) return null;
  const from = new Date(); from.setHours(0, 0, 0, 0);
  const to = keyToDate(value); if (to < from) return null;
  return Math.min(999, checkedMarathonHabits().map(id => habits.find(h => h.id === id)).filter(Boolean).reduce((sum, h) => sum + stepsFor(h, from, to), 0)) || null;
}
function saveGoal() {
  const $ = id => document.getElementById(id), name = $('g-name').value.trim(), manual = $('g-manual').checked;
  const steps = manual ? 0 : Number($('g-steps').value), picked = manual ? [] : checkedMarathonHabits(), deadline = $('g-deadline').value || null;
  if (!name) { showFieldError('g-name', 'Напиши цель'); return; }
  if (!manual && !picked.length) { showFieldError('goal-habit-list', 'Выбери хотя бы одно обещание'); return; }
  if (!manual && picked.some(id => habitTakenBy(id, editingGoalId))) { showFieldError('goal-habit-list', 'Одно из обещаний уже в другом марафоне'); return; }
  if (!manual && (!Number.isInteger(steps) || steps < 1 || steps > 999)) { setGoalLength(steps || 0, true); showFieldError('g-steps', 'Укажи от 1 до 999 шагов'); return; }
  const old = goals.find(g => g.id === editingGoalId);
  if (deadline && deadline < TODAY && deadline !== old?.deadline) { $('goal-more').open = true; showFieldError('g-deadline', 'Выбери сегодня или позже'); return; }
  const data = { name, icon: document.querySelector('#goal-icon-picker .selected')?.dataset.icon || 'svg:i-h-run', deadline, steps,
    scene: document.querySelector('#goal-scene-picker .selected')?.dataset.scene || SCENES[0].id, habitIds: picked.slice(0, MARATHON_MAX_HABITS) };
  // Начало ставим один раз: прошлые отметки марафон не дарит.
  if (old) Object.assign(old, data, { startedAt: old.startedAt || (steps ? TODAY : null) });
  else {
    const g = { id: 'g' + Date.now(), progress: 0, startedAt: steps ? TODAY : null, ...data };
    goals.push(g);
    if (steps) { profile.activeGoal = g.id; saveJson(PROFILE_KEY, profile); }
  }
  saveJson(GOALS_KEY, goals); closeSheet('goal-overlay'); render();
  if (!old) { switchScreen('marathon'); toast(steps ? 'Марафон начался' : 'Цель сохранена'); }
}

/* ---------- Финиш ---------- */
function celebrateFinishedGoal() {
  let changed = false, finished = null;
  for (const g of goals) {
    if (!isMarathon(g) || g.closedAt) continue;
    const full = goalPct(g) >= 100;
    if (!full && g.doneShown) { g.doneShown = false; changed = true; }
    if (full && !g.doneShown) { g.doneShown = true; changed = true; finished ||= g; }
  }
  if (changed) saveJson(GOALS_KEY, goals);
  if (finished) setTimeout(() => { if (goals.includes(finished)) showMarathonDone(finished); }, 700);
}
let doneGoal = null;
function marathonResult(g) {
  const linked = marathonHabits(g), days = [...new Set(linked.flatMap(h => [...Object.keys(h.history || {}), ...Object.keys(h.counts || {})]))].sort();
  let total = 0;
  const last = g.closedAt || days.find(day => day >= (g.startedAt || '') && (total += linked.filter(h => doneOn(h, day)).length) >= g.steps) || TODAY;
  const ids = new Set(linked.map(h => h.id));
  return { steps: Math.min(stepsDone(g), g.steps), best: linked.length ? Math.max(...linked.map(computeBestStreak)) : 0,
    days: g.startedAt ? Math.max(1, Math.round((keyToDate(last) - keyToDate(g.startedAt)) / 86400000) + 1) : 1,
    held: holdsTotal(ledger.filter(e => ids.has(e.habitId) && (!g.startedAt || e.day >= g.startedAt) && e.day <= last)) };
}
function showMarathonDone(g) {
  const $ = id => document.getElementById(id), full = goalPct(g) >= 100, route = isMarathon(g);
  doneGoal = g;
  const passed = goals.filter(x => isMarathon(x) && goalPct(x) >= 100).length;
  const medal = full && route ? MEDALS.find(m => m.kind === 'marathons' && m.at === passed) : null;
  $('mdone-title').textContent = !route ? 'Цель достигнута' : full ? 'Марафон пройден' : 'Марафон завершён';
  $('mdone-goal').textContent = g.name;
  $('mdone-art').hidden = !full;
  $('mdone-grid').hidden = !route;
  if (route) {
    const r = marathonResult(g), tile = (n, label) => `<div class="hstat-tile"><span class="ht-num">${n}</span><span class="ht-lbl">${label}</span></div>`;
    $('mdone-grid').innerHTML = tile(r.steps, plural(r.steps, 'шаг', 'шага', 'шагов')) + tile(r.days, plural(r.days, 'день', 'дня', 'дней')) + tile(r.best, 'лучшая серия');
    $('mdone-held').textContent = r.held ? `Удержано за марафон: ${rub(r.held)}` : '';
  } else $('mdone-held').textContent = '';
  $('mdone-medal').hidden = !medal;
  if (medal) $('mdone-medal').innerHTML = `<img src="icons/medals/${medal.art}" width="44" height="44" alt=""><span><b>Новая медаль</b><small>${escapeHtml(medal.name)}</small></span>`;
  $('mdone-share').hidden = !full;
  openSheet('mdone-overlay');
  if (navigator.vibrate) navigator.vibrate([20, 60, 30]);
}
function wireMarathon() {
  const $ = id => document.getElementById(id);
  const closeMenus = except => document.querySelectorAll('[data-goal-menu][aria-expanded="true"]').forEach(b => {
    if (b !== except) { b.setAttribute('aria-expanded', 'false'); b.nextElementSibling.hidden = true; }
  });
  document.addEventListener('click', event => {
    const b = event.target.closest('button');
    const menu = b?.dataset.goalMenu ? b : null;
    closeMenus(menu);
    if (!b) return;
    if (menu) { const open = menu.getAttribute('aria-expanded') !== 'true'; menu.setAttribute('aria-expanded', String(open)); menu.nextElementSibling.hidden = !open; if (open) menu.nextElementSibling.querySelector('button').focus(); return; }
    const d = b.dataset;
    if (d.goalEdit) openGoalSheet(d.goalEdit);
    else if (d.goalDelete) deleteGoal(d.goalDelete);
    else if (d.gselect) chooseJourney(d.gselect);
    else if (d.gresult) showMarathonDone(goals.find(g => g.id === d.gresult));
    else if (d.gbump) bumpGoal(d.id, Number(d.gbump));
    else if (d.goalExtend) { const until = dateKey(addDays(new Date(), 7)); changeGoal(d.goalExtend, { deadline: until }, `Новый срок: до ${formatDayLong(until)}`); }
    else if (d.goalOpen) changeGoal(d.goalOpen, { deadline: null }, 'Теперь без срока');
    else if (d.goalClose) changeGoal(d.goalClose, { closedAt: TODAY, doneShown: true }, 'Марафон завершён');
  });
  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return;
    const open = document.querySelector('[data-goal-menu][aria-expanded="true"]');
    if (open) { closeMenus(); open.focus(); }
  });
  $('btn-goal-add').onclick = () => openGoalSheet();
  $('g-cancel').onclick = () => closeSheet('goal-overlay');
  $('g-save').onclick = saveGoal;
  $('g-lengths').onclick = event => {
    const b = event.target.closest('button'); if (!b) return;
    if (b.dataset.steps !== 'custom') { setGoalLength(Number(b.dataset.steps)); return; }
    setGoalLength(Number($('g-steps').value) || 21, true); $('g-steps').focus(); $('g-steps').select();
  };
  $('g-steps-hint').onclick = event => setGoalLength(Number(event.currentTarget.dataset.suggest));
  $('goal-overlay').addEventListener('input', updateGoalForm);
  $('goal-overlay').addEventListener('change', updateGoalForm);
  $('mdone-close').onclick = () => closeSheet('mdone-overlay');
  $('mdone-new').onclick = () => { closeSheet('mdone-overlay'); openGoalSheet(); };
  $('mdone-share').onclick = () => { const g = doneGoal; if (g) shareCard({ label: isMarathon(g) ? 'МАРАФОН ПРОЙДЕН' : 'ЦЕЛЬ ДОСТИГНУТА', title: g.name, text: `${isMarathon(g) ? 'Марафон пройден' : 'Цель достигнута'}: ${g.name}`, scene: g.scene }); };
}
