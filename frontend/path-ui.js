/* Presentation and navigation for visual spec 1–10. Business state stays in script.js. */
const pathScroll = new Map();
const pathSheetFocus = new Map();
const habitDrafts = new Map();
const pendingDraftWrites = new Map();
let habitFormSaving = false;
const pendingHabitMarks = new Set();
const habitMarkErrors = new Map();
function habitDraftStorageKey(key) { return `disbit-path-draft:${localStorage.getItem(OWNER_KEY) || 'local'}:${key}`; }
function discardHabitDraft(key) {
  const storageKey = habitDraftStorageKey(key);
  const pending = pendingDraftWrites.get(storageKey);
  if (pending) clearTimeout(pending.timer);
  pendingDraftWrites.delete(storageKey);
  habitDrafts.delete(storageKey);
  try { sessionStorage.removeItem(storageKey); } catch {}
}

function flushHabitDrafts() {
  for (const [storageKey, pending] of pendingDraftWrites) {
    clearTimeout(pending.timer);
    pendingDraftWrites.delete(storageKey);
    // Do not carry a draft across logout or a change of account.
    if (storageKey !== habitDraftStorageKey(pending.key) || !habitDrafts.has(storageKey)) continue;
    try { sessionStorage.setItem(storageKey, JSON.stringify(habitDrafts.get(storageKey))); } catch {}
  }
}

function rememberHabitDraft() {
  if (habitFormSaving) return;
  const key = editingId || 'new';
  const storageKey = habitDraftStorageKey(key);
  habitDrafts.set(storageKey, {
    values: Object.fromEntries([...document.querySelectorAll('#add-overlay input')].map(el => [el.id, el.value])),
    icon: document.querySelector('#icon-picker .selected')?.dataset.icon,
    color: document.querySelector('#color-picker .selected')?.dataset.color,
    days: selectedDays(), weekTarget: wtValue,
    iconChosen: habitIconChosen, goal: segValue('goal-type', 'goal'), stake: segValue('stake-mode', 'stake'),
  });
  const old = pendingDraftWrites.get(storageKey);
  if (old) clearTimeout(old.timer);
  const timer = setTimeout(flushHabitDrafts, 300);
  pendingDraftWrites.set(storageKey, { key, timer });
}

function restoreHabitDraft(key) {
  const storageKey = habitDraftStorageKey(key);
  let draft = habitDrafts.get(storageKey);
  try { draft ||= JSON.parse(sessionStorage.getItem(storageKey)); } catch {}
  if (!draft) return;
  for (const [id, value] of Object.entries(draft.values)) { const field = document.getElementById(id); if (field && field.type !== 'checkbox') field.value = value; }
  habitIconChosen = draft.iconChosen !== false;
  setPickSelected('icon-picker', 'icon', draft.icon);
  setPickSelected('color-picker', 'color', draft.color);
  buildDayPicker(draft.days);
  setWeekTarget(draft.weekTarget, false);
  setSegActive('goal-type', 'goal', draft.goal);
  setSegActive('stake-mode', 'stake', draft.stake);
  document.getElementById('count-fields').hidden = draft.goal !== 'count';
  document.getElementById('stake-money').hidden = draft.stake !== 'money';
  document.getElementById('stake-lock').hidden = draft.stake === 'money';
}

// Значок подбираем по названию, пока его не выбрали руками.
let habitIconChosen = false;
const ICON_HINTS = [
  [/чита|книг|страниц/i, 'svg:i-h-book'], [/вод[ауы]|стакан|пить/i, 'svg:i-h-water'], [/бег|пробеж|прогул|шаг|ходить/i, 'svg:i-h-run'],
  [/сон|спать|лечь|ложит|просып|вста(ть|ва)/i, 'svg:i-h-sleep'], [/еда|есть|питан|завтрак|сахар|сладк|овощ/i, 'svg:i-h-food'],
  [/зал|трениров|зарядк|отжим|присед|спорт|планк/i, 'svg:i-h-gym'], [/музык|гитар|пиани|петь/i, 'svg:i-h-music'],
  [/англ|язык|слов|урок/i, 'svg:i-h-lang'], [/медит|дыха|дневник|думать/i, 'svg:i-h-mind'], [/убор|убир|посуд|порядок/i, 'svg:i-h-clean'],
  [/код|програм|проект|учеб|задач/i, 'svg:i-h-code'], [/витамин|таблет|здоров|зуб|лекарств/i, 'svg:i-h-health']];
function suggestHabitIcon(name) {
  const match = !habitIconChosen && ICON_HINTS.find(([pattern]) => pattern.test(name));
  if (match) setPickSelected('icon-picker', 'icon', match[1]);
}
function updateHabitForm() {
  const name = document.getElementById('f-name').value;
  suggestHabitIcon(name);
  const limit = document.getElementById('name-limit');
  limit.hidden = name.length <= 45;
  limit.textContent = `${name.length} из 60`;
  document.querySelectorAll('#schedule-mode button').forEach(b => {
    const active = (b.dataset.schedule === 'flex') === (wtValue > 0);
    b.classList.toggle('active', active); b.setAttribute('aria-pressed', String(active));
  });
  document.getElementById('day-picker').hidden = wtValue > 0;
  document.getElementById('fixed-days-label').hidden = wtValue > 0;
  document.getElementById('wt-card').hidden = wtValue === 0;
  document.querySelectorAll('#add-overlay .seg-btn, #add-overlay .pick').forEach(b =>
    b.setAttribute('aria-pressed', String(b.classList.contains('active') || b.classList.contains('selected'))));
}

function habitFormError(message, fieldId) {
  const box = document.getElementById('habit-form-error');
  box.textContent = message; box.hidden = false;
  const field = document.getElementById(fieldId), step = field?.closest('details');
  if (step) step.open = true;
  if (field) { field.setAttribute('aria-invalid', 'true'); field.setAttribute('aria-describedby', 'habit-form-error'); (field.matches('input') ? field : field.querySelector('button'))?.focus(); }
  box.scrollIntoView({ block: 'nearest' });
}

function sharePromiseCard(h) {
  if (!h) return;
  const done = isDoneToday(h);
  return shareCard({ label: done ? 'ОБЕЩАНИЕ ВЫПОЛНЕНО' : 'МОЁ ОБЕЩАНИЕ', title: h.name, text: `${done ? 'Выполнено' : 'Моё обещание'}: ${h.name}` });
}
async function shareCard({ label, title, text, scene: sceneId = 'desert' }) {
  // Render from real data; never include money, private motivation or friend details.
  const canvas = document.createElement('canvas'); canvas.width = 1080; canvas.height = 1350;
  const c = canvas.getContext('2d');
  c.fillStyle = '#0B1324'; c.fillRect(0, 0, 1080, 1350);
  c.fillStyle = '#14233B'; c.beginPath(); c.roundRect(64, 64, 952, 1222, 48); c.fill();
  c.fillStyle = '#F4F7FF'; c.font = 'bold 48px Onest, sans-serif'; c.fillText('disbit', 120, 160);
  c.fillStyle = '#4E78FF'; c.fillText('.', 257, 160);
  // Reuse the actual traveler's scene illustration from the app.
  const scene = sceneOf({ scene: sceneId });
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="840" height="390" viewBox="0 0 320 132"><style>.w-man path,.w-man circle{fill:none;stroke:#F3EDE4;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}.w-man .w-pack{fill:#F3EDE4;fill-opacity:.22;stroke:none}.w-pole{stroke:#F3EDE4;stroke-width:1.6;fill:none}.w-cloth,.w-flag{fill:#EE6A5F;stroke:none}</style><rect width="320" height="132" fill="${scene.sky[1]}"/>${walkerTerrain(scene)}${walkerFinish(scene)}<g transform="translate(145 98)">${walkerFigure(scene)}</g></svg>`;
  try {
    const img = new Image(); img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
    await img.decode(); c.drawImage(img, 120, 230, 840, 390);
  } catch { /* The card's text remains usable when an SVG cannot render. */ }
  c.fillStyle = '#36C58A'; c.font = '600 30px Onest, sans-serif';
  c.fillText(label, 120, 720);
  c.fillStyle = '#F4F7FF'; c.font = 'bold 54px Onest, sans-serif';
  let line = '', y = 815;
  for (const char of title) {
    if (c.measureText(line + char).width > 820) { c.fillText(line, 120, y); y += 68; line = ''; }
    line += char;
  }
  c.fillText(line, 120, y);
  c.fillStyle = '#AEBBD1'; c.font = '30px Onest, sans-serif';
  c.fillText(formatDay(TODAY), 120, 1120); c.fillText('disbit.ru', 120, 1190);
  const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
  const file = blob && new File([blob], 'disbit-moment.png', { type: 'image/png' });
  const data = { title: 'DisBit', text, url: 'https://disbit.ru' };
  try {
    if (file && navigator.share && navigator.canShare?.({ files: [file] })) await navigator.share({ files: [file], ...data });
    else if (navigator.share) await navigator.share(data);
    else if (file) {
      const url = URL.createObjectURL(file), a = document.createElement('a'); a.href = url; a.download = file.name; a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000); toast('Карточка сохранена. Ею можно поделиться.');
    }
  } catch (error) { if (error.name !== 'AbortError') toast('Не удалось поделиться. Попробуй ещё раз.'); }
}

function syncPathNavigation(name) {
  // The journey artwork is needed only on its own screen. Rebuilding
  // and moving its SVG on every profile/friends tap blocked the next paint.
  if (name !== 'marathon') return;
  const walker = document.getElementById('walker');
  renderWalker();
  for (const scene of walker.querySelectorAll(':scope > :not([hidden]) .w-scene')) {
    scene.setAttribute('viewBox', '0 -48 320 180');
    const sky = scene.querySelector(':scope > rect');
    sky?.setAttribute('y', '-48'); sky?.setAttribute('height', '180');
    scene.querySelector('.journey-figure')?.setAttribute('transform', 'scale(1.7)');
  }
  renderJourneyLinks();
}

function wirePathUI() {
  const $ = id => document.getElementById(id);
  document.querySelector('.skip-link').onclick = e => {
    e.preventDefault(); document.querySelector('.screen.active').focus();
  };
  document.querySelectorAll('#add-overlay input').forEach(el => { el.name = el.id; el.autocomplete = 'off'; });
  document.querySelectorAll('.ic').forEach(el => el.setAttribute('aria-hidden', 'true'));
  document.querySelectorAll('.screen').forEach(screen => {
    screen.tabIndex = -1;
  });
  $('open-avatar').onclick = () => switchScreen('avatar');
  $('no-stake').onclick = () => {
    const amount = $('f-amount');
    amount.value = '0';
    $('f-money-accept').checked = false;
    amount.dispatchEvent(new Event('input', {bubbles:true}));
  };
  $('today-calendar').onclick = () => switchScreen('calendar');
  $('create-promise').onclick = () => { closeSheet('create-overlay'); openAddSheet(); };
  $('create-marathon').onclick = () => { closeSheet('create-overlay'); openGoalSheet(); };
  $('create-idea').onclick = () => { closeSheet('create-overlay'); $('btn-backlog-add').click(); };
  document.querySelectorAll('[data-close-sheet]').forEach(b => b.onclick = () => closeSheet(b.dataset.closeSheet));
  $('add-overlay').addEventListener('input', e => {
    e.target.removeAttribute('aria-invalid'); $('habit-form-error').hidden = true; updateHabitForm(); updateMoneyTerms(); rememberHabitDraft();
  });
  window.addEventListener('pagehide', () => { if (!$('add-overlay').hidden) rememberHabitDraft(); flushHabitDrafts(); });
  new MutationObserver(() => { if ($('add-overlay').hidden) flushHabitDrafts(); })
    .observe($('add-overlay'), { attributes: true, attributeFilter: ['hidden'] });
  $('add-overlay').addEventListener('click', event => {
    if (event.target.closest('#icon-picker')) habitIconChosen = true;
    queueMicrotask(() => { updateHabitForm(); updateMoneyTerms(); });
  });
  $('schedule-mode').querySelectorAll('button').forEach(b => b.onclick = () => setWeekTarget(b.dataset.schedule === 'flex' ? wtValue || 1 : 0));
  $('detail-pin').onclick = () => { closeHabitMenu(); togglePin(hstatId); };
  $('detail-share').onclick = () => { closeHabitMenu(); sharePromiseCard(habits.find(h => h.id === hstatId)); };
  $('proof-close').onclick = closeProofBanner;
  $('proof-start').onclick = () => { proofShowCapture(); startProofCam(); };
  // Trap keyboard focus in the visible sheet, including sheets layered over details.
  document.addEventListener('keydown', e => {
    if (e.key !== 'Tab' || document.querySelector('dialog[open]')) return;
    const overlay = !$('proof-overlay').hidden ? $('proof-overlay') : [...pathSheetFocus.keys()].reverse().map($).find(el => el && !el.hidden);
    if (!overlay) return;
    const list = [...overlay.querySelectorAll('button, input, select, textarea, summary, a[href], [tabindex="0"]')].filter(el => !el.disabled && el.getClientRects().length);
    const first = list[0], last = list.at(-1); if (!first) return;
    if (e.shiftKey && (document.activeElement === first || !overlay.contains(document.activeElement))) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && (document.activeElement === last || !overlay.contains(document.activeElement))) { e.preventDefault(); first.focus(); }
  });
  const updateInert = () => {
    const open = [...document.querySelectorAll('.sheet-overlay, .proof-overlay, #intro, #onboard')].some(el => !el.hidden);
    document.querySelector('.app').inert = open;
    const top = !$('proof-overlay').hidden ? $('proof-overlay') : anyOpenSheet();
    document.querySelectorAll('.sheet-overlay, .proof-overlay').forEach(el => { el.inert = el.hidden || (!!top && el !== top); });
  };
  document.querySelectorAll('.sheet-overlay, .proof-overlay, #intro, #onboard').forEach(el => new MutationObserver(updateInert).observe(el, { attributes: true, attributeFilter: ['hidden'] }));
  if (window.visualViewport) {
    const updateKeyboard = () => document.body.classList.toggle('kb-open', innerHeight - visualViewport.height > 150 && /INPUT|TEXTAREA/.test(document.activeElement?.tagName));
    visualViewport.addEventListener('resize', updateKeyboard);
    document.addEventListener('focusout', updateKeyboard);
  }
}
