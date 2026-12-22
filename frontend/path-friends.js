/* Друзья, заявки и совместные обещания. Дружба живёт на сервере и всегда взаимная. */
'use strict';
let serverFriends = [], incomingFriends = [], outgoingFriends = [];
let myLogin = null;
let myInviteToken = '';   // секрет личной ссылки: по ней дружба без заявки
let friendsLoading = false, friendsError = '', friendsRequest = 0;
let friendsCacheOwner = null, friendsLoadedAt = 0, openFriendLogin = null;

async function loadFriends(force = false) {
  if (!force && authToken && friendsCacheOwner === authToken && !friendsError && Date.now() - friendsLoadedAt < 15000) return;
  const request = ++friendsRequest;
  if (!API || !authToken) {
    serverFriends = []; incomingFriends = []; outgoingFriends = []; myLogin = null; myInviteToken = '';
    friendsLoading = false; friendsError = ''; friendsCacheOwner = null; friendsLoadedAt = 0; renderFriends(); return;
  }
  const token = authToken;
  if (force) readCoordinator.cancelResource(API + '/friends');
  friendsLoading = true; friendsError = ''; renderFriends();
  const r = await apiCallStrict('GET', '/friends');
  if (request !== friendsRequest || token !== authToken) return;
  friendsLoading = false;
  if (r.error || !Array.isArray(r.friends)) friendsError = r.error || 'Не удалось загрузить друзей';
  else {
    serverFriends = r.friends; incomingFriends = r.incoming || []; outgoingFriends = r.outgoing || [];
    myLogin = r.me || null; myInviteToken = r.inviteToken || ''; friendsCacheOwner = token; friendsLoadedAt = Date.now();
  }
  renderFriends();
  // Друг мог сменить аватар или отметить совместное обещание.
  if (habits.some(h => h.buddy)) {
    if (todayVisible()) renderHabits();
    if (!document.getElementById('hstat-overlay').hidden) renderHabitStats();
  }
}

/* ---------- Экран ---------- */
function renderFriendsBadge() {
  const item = document.querySelector('#dock [data-screen="friends"]'), n = authToken ? incomingFriends.length : 0;
  let badge = item.querySelector('.dock-badge');
  if (!badge) { badge = document.createElement('span'); badge.className = 'dock-badge'; badge.setAttribute('aria-hidden', 'true'); item.append(badge); }
  badge.hidden = !n; badge.textContent = n;
  if (n) item.setAttribute('aria-label', `Друзья, ${n} ${plural(n, 'новая заявка', 'новые заявки', 'новых заявок')}`);
  else item.removeAttribute('aria-label');
}
function friendPerson(f, login, sub) {
  const p = friendProfile(f, login);
  return `<span class="friend-ava" style="background:${avaBg(p)}">${friendAvaHtml(f)}</span><span><b>${escapeHtml(p.name)}</b><small>${sub}</small></span>`;
}
function renderFriends() {
  renderFriendsBadge();
  const box = document.getElementById('friend-list'); if (!box) return;
  const signed = !!(API && authToken), $ = id => document.getElementById(id);
  $('btn-friend-add').hidden = !signed;
  $('friends-incoming').hidden = !signed || !incomingFriends.length;
  $('friends-incoming').innerHTML = '<h2 class="section-title">Новые заявки</h2>' + incomingFriends.map(r => `<div class="card request-card"><div class="request-person">${friendPerson(null, r.login, `@${escapeHtml(r.login)}`)}</div>
    <div class="detail-actions"><button class="btn-ghost" type="button" data-decline="${escapeHtml(r.login)}">Отклонить</button><button class="btn-primary" type="button" data-accept="${escapeHtml(r.login)}">Принять</button></div></div>`).join('');
  $('friends-outgoing').hidden = !signed || !outgoingFriends.length;
  $('friends-outgoing').innerHTML = '<h2 class="section-title">Ждут ответа</h2><div class="menu-list">' + outgoingFriends.map(r => `<div class="menu-row">${friendPerson(null, r.login, 'Заявка отправлена')}<button class="text-btn" type="button" data-withdraw="${escapeHtml(r.login)}">Отозвать</button></div>`).join('') + '</div>';
  box.setAttribute('aria-busy', String(friendsLoading));
  if (!signed) {
    box.innerHTML = '<div class="friends-state"><h2>Вместе проще</h2><p>Войди в аккаунт, чтобы позвать друга.</p><button class="btn-primary full" type="button" data-friends-login>Войти</button></div>'; return;
  }
  if (friendsError && !serverFriends.length) {
    box.innerHTML = `<div class="friends-state" role="status"><p>${escapeHtml(friendsError)}</p><button class="btn-ghost full" type="button" data-friends-retry>Повторить</button></div>`; return;
  }
  if (!serverFriends.length) {
    box.innerHTML = friendsLoading && !friendsLoadedAt ? '<p class="hint" role="status">Загружаем друзей…</p>'
      : incomingFriends.length || outgoingFriends.length ? '' : '<div class="friends-state"><h2>Вместе проще</h2><p>Отправь другу ссылку. Вы увидите серии друг друга и сможете держать обещания вдвоём.</p></div>';
    return;
  }
  box.innerHTML = '<h2 class="section-title">Мои друзья</h2>' + (friendsError ? '<p class="hint">Не удалось обновить, показаны прежние данные. <button class="text-btn" type="button" data-friends-retry>Повторить</button></p>' : '')
    + '<div class="menu-list">' + serverFriends.slice().sort((a, b) => (b.streak ?? -1) - (a.streak ?? -1)).map(f => {
      const together = habits.filter(h => h.buddy === f.login && !h.archived);
      const sub = together.length ? 'Вместе: ' + together.map(h => escapeHtml(h.name)).join(', ') : f.weekPct == null ? 'Пока нет данных' : `Неделя ${f.weekPct}%`;
      return `<button class="menu-row" type="button" data-friend="${escapeHtml(f.login)}">${friendPerson(f, f.login, sub)}<span class="menu-side">${f.streak ? `Серия ${f.streak}` : ''}</span></button>`;
    }).join('') + '</div>';
}

/* ---------- Карточка друга ---------- */
function openFriendCard(login) {
  const f = friendByLogin(login); if (!f) return;
  openFriendLogin = login;
  const $ = id => document.getElementById(id), p = friendProfile(f, login), together = habits.filter(h => h.buddy === login && !h.archived);
  $('friend-card-title').textContent = p.name;
  $('friend-card-login').textContent = '@' + login;
  $('friend-card-ava').style.background = avaBg(p); $('friend-card-ava').innerHTML = friendAvaHtml(f);
  const tile = (n, label) => `<div class="hstat-tile"><span class="ht-num">${n}</span><span class="ht-lbl">${label}</span></div>`;
  $('friend-card-stats').innerHTML = tile(f.streak ?? '·', 'серия') + tile(f.weekPct == null ? '·' : f.weekPct + '%', 'неделя') + tile(together.length, plural(together.length, 'общее', 'общих', 'общих'));
  $('friend-card-shared').innerHTML = together.length ? together.map(h => {
    const mine = sharedStatsOf(h), theirs = buddyStats(h);
    return `<button class="menu-row" type="button" data-shared-habit="${escapeHtml(h.id)}"><span><b>${escapeHtml(h.name)}</b><small>Ты ${mine.week} из ${mine.weekGoal} · ${escapeHtml(p.name)} ${theirs ? `${theirs.week} из ${theirs.weekGoal}` : 'пока без данных'}</small></span>${icon('i-chev-r')}</button>`;
  }).join('') : '<p class="menu-note">Общих обещаний нет. Открой своё обещание и нажми «Позвать друга».</p>';
  $('friend-report').href = 'safety.html?user=' + encodeURIComponent(login);
  openSheet('friend-card-overlay');
}
async function friendAction(button, method, path, body, done) {
  const owner = authToken; button.disabled = true;
  const r = await apiCallStrict(method, path, body);
  if (owner !== authToken) return;
  if (r?.error) { button.disabled = false; toast(r.error); await loadFriends(true); return; }
  await loadFriends(true); buddySyncAt = 0; await syncBuddiesFromServer();
  toast(done);
}
async function leaveFriend(kind, button) {
  const login = openFriendLogin, name = friendProfile(friendByLogin(login), login).name, block = kind === 'block';
  if (!await confirmAction(block ? `Заблокировать ${name}?` : `Удалить ${name} из друзей?`,
    block ? 'Вы перестанете быть друзьями, и этот человек не сможет снова отправить тебе заявку.' : 'Вы перестанете видеть прогресс друг друга. Общие обещания останутся у каждого своими.', block ? 'Заблокировать' : 'Удалить')) return;
  closeSheet('friend-card-overlay');
  await friendAction(button, block ? 'POST' : 'DELETE', block ? '/moderation/blocks' : '/friends/' + encodeURIComponent(login), block ? { login } : undefined, block ? `${name}: в списке заблокированных` : `${name}: больше не в друзьях`);
  button.disabled = false;
}

/* ---------- Приглашение в друзья ---------- */
// v: версия превью. Мессенджеры запоминают карточку по точному адресу.
const INVITE_LINK_VERSION = '2';
function inviteLink() {
  if (!myLogin) return BACKEND;
  const q = new URLSearchParams({ add: myLogin });
  if (myInviteToken) q.set('t', myInviteToken);
  q.set('v', INVITE_LINK_VERSION);
  return `${BACKEND}/invite?${q}`;
}
async function openFriendInvite() {
  if (!API || !authToken) { openAuthSheet('login'); return; }
  const $ = id => document.getElementById(id);
  $('fr-login').value = ''; clearFieldErrors($('friend-overlay'));
  $('friend-qr').innerHTML = '<span class="qr-wait">Готовим код…</span>';
  openSheet('friend-overlay');
  if (!myLogin) await loadFriends(true);
  $('my-login').textContent = myLogin ? '@' + myLogin : '';
  if (myLogin) drawInviteQr($('friend-qr'), inviteLink());
  else $('friend-qr').innerHTML = `<span class="qr-wait">${escapeHtml(friendsError || 'Не удалось получить ссылку')}</span>`;
}
async function addFriendByLogin(login, silent = false, token = '') {
  const button = document.getElementById('fr-save');
  if (button.disabled) return;
  const show = message => silent ? toast(message) : showFieldError('fr-login', message);
  login = String(login || '').trim().toLowerCase().replace(/^@/, '');
  if (!login) return show('Введи логин друга');
  if (!API || !authToken) return show('Сначала войди в аккаунт');
  // Свой логин знаем из двух источников: ответа /friends и самого аккаунта.
  const mine = (myLogin || authUser?.login || '').trim().toLowerCase();
  if (mine && login === mine) return show('Это твой логин');
  button.disabled = true;
  const owner = authToken, r = await apiCallStrict('POST', '/friends', token ? { login, token } : { login });
  button.disabled = false;
  if (owner !== authToken) return;
  if (r?.error) return show(r.error);
  await loadFriends(true);
  if (!silent) closeSheet('friend-overlay');
  toast(r.pending ? 'Заявка отправлена. Ответ появится здесь' : 'Теперь вы друзья');
}
function drawInviteQr(box, url) {
  try {
    if (typeof qrcode !== 'function') throw Error('no library');
    const q = qrcode(0, 'M'); q.addData(url); q.make();
    box.innerHTML = q.createSvgTag({ cellSize: 5, margin: 2, scalable: true });
    box.querySelector('svg')?.setAttribute('aria-label', 'QR-код приглашения');
  } catch { box.innerHTML = `<span class="qr-wait">${escapeHtml(url)}</span>`; }
}
async function copyText(text, done) {
  try { await navigator.clipboard.writeText(text); toast(done); return; } catch {}
  const field = document.createElement('textarea'); field.value = text; field.className = 'visually-hidden';
  (document.querySelector('.sheet-overlay:not([hidden]) .sheet') || document.body).append(field); field.select();
  const ok = document.execCommand('copy'); field.remove();
  toast(ok ? done : 'Не удалось скопировать. Покажи другу QR-код');
}

/* ---------- Совместные обещания ---------- */
function friendByLogin(login) { return serverFriends.find(f => f.login === login) || null; }
function friendProfile(f, login) {
  const mark = f?.mark && (f.mark.startsWith('face:') || f.mark === 'traveler' || MARKS.some(m => m.id === f.mark)) ? f.mark : null;
  return { photo: f?.photo || null, mark, emoji: f?.emoji || null, color: f?.color || null, name: f?.name || login || '?' };
}
// Без имени и картинки у всех один рисунок, как в собственном профиле.
function friendAvaHtml(f) { return avatarHtml({ ...friendProfile(f, ''), name: f?.name || '' }); }
function avaBg(p) { return p.photo || p.mark ? 'transparent' : safeColor(p.color || COLORS[0]); }
function sharedKey(h) { return (h.name || '').trim().toLowerCase(); }
// Сервер связывает обещания по номеру. Название нужно только для старых связок.
function buddyStats(h) {
  const f = friendByLogin(h.buddy);
  return f?.linked?.[h.id] || f?.sharedStats?.[sharedKey(h)] || null;
}
function buddyDoneToday(h) {
  const stats = buddyStats(h), f = friendByLogin(h.buddy), key = sharedKey(h);
  return stats ? !!stats.today : f?.shared && key in f.shared ? !!f.shared[key] : null;
}
function sharedStatsOf(h) {
  const now = new Date(), monday = weekStartOf(now), last7 = [];
  for (let i = 6; i >= 0; i--) { const key = dateKey(addDays(now, -i)); last7.push(key < h.createdAt ? null : doneOn(h, key)); }
  let week = 0, scheduled = 0;
  for (let i = 0; i < 7; i++) {
    const d = addDays(monday, i), key = dateKey(d);
    if (key <= TODAY && key >= h.createdAt && doneOn(h, key)) week++;
    if (h.schedule.includes(dayIdx(d))) scheduled++;
  }
  const s30 = habitStatsFor(h, 30);
  return { today: doneOn(h, TODAY), week, weekGoal: isFlexible(h) ? Number(h.weekTarget) : scheduled, streak: computeStreak(h),
    pct30: s30.required ? Math.round((s30.required - s30.missed) / s30.required * 100) : 100, last7 };
}
function weekDots(last7) {
  return `<span class="duo-dots" aria-hidden="true">${(last7 || []).map(v => `<i class="${v === true ? 'on' : v === false ? 'off' : 'none'}"></i>`).join('')}</span>`;
}
function duoHtml(h) {
  if (!h.buddy) return '';
  const f = friendByLogin(h.buddy), p = friendProfile(f, h.buddy), mine = sharedStatsOf(h), theirs = buddyStats(h);
  const both = theirs ? mine.last7.filter((v, i) => v === true && theirs.last7?.[i] === true).length : 0;
  const person = (bg, ava, label, s) => `<div class="duo-person"><span class="friend-ava" style="background:${bg}">${ava}</span><div class="duo-main"><b>${escapeHtml(label)}</b>
      ${s ? `<small>${s.today ? 'Сегодня выполнено' : 'Сегодня ещё нет'} · неделя ${s.week} из ${s.weekGoal}</small>${weekDots(s.last7)}` : '<small>Данные появятся, когда друг откроет DisBit</small>'}</div></div>`;
  return `<section class="card duo" aria-label="Вместе с ${escapeHtml(p.name)}"><h3>Вместе с ${escapeHtml(p.name)}</h3>
    ${person(avaBg(profile), avatarHtml(profile), 'Ты', mine)}${person(avaBg(p), friendAvaHtml(f), p.name, theirs)}
    ${theirs && both ? `<p class="hint">Оба выполнили: ${both} из последних 7 дней</p>` : ''}</section>`;
}
let inviteUrl = '';
async function openInviteSheet(habitId) {
  const h = habits.find(x => x.id === habitId); if (!h) return;
  const box = document.getElementById('invite-qr'), share = document.getElementById('invite-share');
  document.getElementById('invite-habit').textContent = h.name;
  box.innerHTML = '<span class="qr-wait">Готовим код…</span>';
  inviteUrl = ''; share.disabled = true;
  openSheet('invite-overlay');
  const owner = authToken, r = await apiCallStrict('POST', '/invites', { habitId });
  if (owner !== authToken) return;
  if (r?.error || !r?.code) { box.innerHTML = `<span class="qr-wait">${escapeHtml(r?.error || 'Не удалось получить код')}</span>`; return; }
  inviteUrl = `${BACKEND}/invite?join=${encodeURIComponent(r.code)}&v=${INVITE_LINK_VERSION}`;
  share.disabled = false;
  drawInviteQr(box, inviteUrl);
}
function openBuddySheet(habitId) {
  const h = habits.find(x => x.id === habitId); if (!h) return;
  if (!API || !authToken) { openAuthSheet('login'); return; }
  const $ = id => document.getElementById(id);
  $('buddy-invite').hidden = !!h.buddy;
  $('buddy-hint').textContent = h.buddy ? 'Сейчас вы видите отметки друг друга. Чтобы позвать другого, сначала останься в обещании один.' : 'Друг откроет ссылку, и у него появится такое же обещание, без денег.';
  $('buddy-pick').hidden = !!h.buddy || !serverFriends.length;
  $('buddy-list').innerHTML = serverFriends.map(f => `<button class="menu-row" type="button" data-buddy="${escapeHtml(f.login)}">${friendPerson(f, f.login, '@' + escapeHtml(f.login))}</button>`).join('');
  $('buddy-off').hidden = !h.buddy;
  $('buddy-invite').onclick = () => { closeSheet('buddy-overlay'); openInviteSheet(h.id); };
  $('buddy-off').onclick = () => setHabitBuddy(h, '');
  $('buddy-list').onclick = event => { const b = event.target.closest('[data-buddy]'); if (b) setHabitBuddy(h, b.dataset.buddy); };
  openSheet('buddy-overlay');
}
function setHabitBuddy(h, login) {
  h.buddy = login || ''; save();
  apiCall('PUT', `/habits/${h.id}`, { ...h, buddyChange: true });
  scheduleStatePush();
  closeSheet('buddy-overlay'); render(); renderHabitStats();
  toast(login ? 'Теперь вы делаете это вместе' : 'Теперь это только твоё обещание');
}
// Свой лист вместо системного окна: после сетевого запроса браузеры его часто глушат.
let joinCode = null;
async function handleJoinLink() {
  if (!API || !authToken) return;
  const code = takePendingInvite('join'); if (!code) return;
  const info = await apiCall('GET', '/invites/' + encodeURIComponent(code));
  if (!info?.code) { toast('Приглашение не найдено или устарело'); return; }
  joinCode = code;
  const h = { name: info.name, schedule: info.schedule || [0, 1, 2, 3, 4, 5, 6], weekTarget: info.weekTarget || 0, goal: info.goal || { type: 'check' }, min: info.min || '' };
  document.getElementById('join-icon').innerHTML = iconOf(info.icon || 'svg:i-users');
  document.getElementById('join-title').textContent = info.name;
  document.getElementById('join-who').textContent = `@${info.owner} зовёт делать вместе`;
  const facts = [['Когда', scheduleText(h)]];
  if (h.goal.type === 'count') facts.push(['Цель', `${h.goal.target} ${h.goal.unit || 'раз'} в день`]);
  if (h.min) facts.push(['Минимум', h.min]);
  facts.push(['Деньги', 'Без денег']);
  document.getElementById('join-facts').innerHTML = facts.map(([k, v]) => `<dt>${k}</dt><dd>${escapeHtml(v)}</dd>`).join('');
  openSheet('join-overlay');
}
async function acceptJoin() {
  if (!joinCode) return;
  const code = joinCode, owner = authToken;
  joinCode = null; closeSheet('join-overlay');
  const r = await apiCallStrict('POST', `/invites/${encodeURIComponent(code)}/accept`);
  if (owner !== authToken) return;
  if (r?.error) { toast(r.error); return; }
  const remote = await apiCall('GET', '/habits?includeArchived=1');
  if (owner !== authToken) return;
  if (Array.isArray(remote)) { habits = remote; habits.forEach(migrate); save(); }
  await loadFriends(true);
  render(); switchScreen('today');
  toast(`«${r.habit?.name || 'Обещание'}»: теперь вместе с @${r.owner}`);
}
function wireFriends() {
  const $ = id => document.getElementById(id);
  $('screen-friends').addEventListener('click', event => {
    const b = event.target.closest('button'); if (!b) return;
    const d = b.dataset;
    if (d.accept) friendAction(b, 'POST', '/friends', { login: d.accept }, 'Теперь вы друзья');
    else if (d.decline) friendAction(b, 'DELETE', '/friends/' + encodeURIComponent(d.decline), undefined, 'Заявка отклонена');
    else if (d.withdraw) friendAction(b, 'DELETE', '/friends/' + encodeURIComponent(d.withdraw), undefined, 'Заявка отозвана');
    else if (d.friend) openFriendCard(d.friend);
    else if ('friendsRetry' in d) loadFriends(true);
    else if ('friendsLogin' in d) openAuthSheet('login');
  });
  $('friend-card-shared').onclick = event => { const b = event.target.closest('[data-shared-habit]'); if (b) { closeSheet('friend-card-overlay'); openHabitStats(b.dataset.sharedHabit); } };
  $('friend-remove').onclick = event => leaveFriend('remove', event.currentTarget);
  $('friend-block').onclick = event => leaveFriend('block', event.currentTarget);
  $('btn-friend-add').onclick = openFriendInvite;
  $('fr-save').onclick = () => addFriendByLogin($('fr-login').value);
  $('fr-login').onkeydown = event => { if (event.key === 'Enter') addFriendByLogin(event.target.value); };
  $('btn-copy-invite').onclick = () => copyText(inviteLink(), 'Ссылка скопирована');
  $('btn-share-invite').onclick = () => shareInvite({ title: 'DisBit', text: 'Держу обещания в DisBit. Давай вместе: будем видеть прогресс друг друга.', url: inviteLink() });
  $('buddy-cancel').onclick = () => closeSheet('buddy-overlay');
  $('invite-close').onclick = () => closeSheet('invite-overlay');
  $('invite-share').onclick = () => { if (inviteUrl) shareInvite({ title: 'DisBit', text: `Давай делать «${$('invite-habit').textContent}» вместе. Каждый день будет видно, кто уже отметил.`, url: inviteUrl }); };
  // Новая заявка должна быть видна с любого экрана.
  setInterval(() => { if (!document.hidden && authToken && navigator.onLine) loadFriends(); }, 120000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden && authToken) loadFriends(); });
}
