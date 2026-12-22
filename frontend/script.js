/* ============================================================
   disbit — логика приложения (v0.4)
   Главная идея: не ставки, а цена за пропуск обещания.
   Грейс-день: один пропуск серию не рвёт, два подряд — рвёт.
   «Минимум» — запасной вариант, продлевающий дисциплину.
   Данные: localStorage и синхронизация с сервером.
   Деньги считает только сервер: здесь показываем его операции.
   ============================================================ */

const STORAGE_KEY  = 'disbit_habits_v1';
const LEDGER_KEY   = 'disbit_holds_v1';      // копия удержаний с сервера, суммы в копейках
const SEEN_HOLDS_KEY = 'disbit_seen_holds_v1';
const SETTLED_KEY  = 'disbit_settled_v1';
const PROFILE_KEY  = 'disbit_profile_v1';
const SETTINGS_KEY = 'disbit_settings_v1';
const FRIENDS_KEY  = 'disbit_friends_v1';
const GOALS_KEY    = 'disbit_goals_v1';
const REWARDS_KEY  = 'disbit_rewards_v1';
const BACKLOG_KEY  = 'disbit_backlog_v1';
const TOKEN_KEY    = 'disbit_token_v1';
// чьи данные лежат в этом браузере: логин владельца. Нужен, чтобы второй
// человек на том же телефоне не открыл чужие обещания и не залил их себе
const OWNER_KEY    = 'disbit_owner_v1';
const AUTH_USER_KEY = 'disbit_auth_user_v1';

// Куда ходить за API:
//  • в вебе (любой хост: свой домен, localhost при разработке) — бэкенд
//    всегда раздаёт фронт сам (express.static), поэтому это тот же origin;
//  • в мобильном приложении (Capacitor: хост localhost, но своего сервера
//    там нет) — на живой бэкенд по фиксированному адресу.
// Без этого аккаунты и синхронизация в приложении не работали бы: localhost
// внутри WebView ведёт в пустоту.
const BACKEND = 'https://disbit.ru';
const isNativeApp = !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform());
const sameOrigin = !isNativeApp && location.protocol.startsWith('http');
const API_HOST = sameOrigin ? '' : BACKEND;   // приложение — на фиксированный BACKEND
// на file:// (без сервера) API недоступен; в приложении и по http — доступен
const API = (isNativeApp || location.protocol.startsWith('http')) ? API_HOST + '/api' : null;
let clientTimeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
function refreshClientTimeZone() {
  const current = Intl.DateTimeFormat().resolvedOptions().timeZone;
  if (current !== clientTimeZone) {
    clientTimeZone = current;
    dayLabelFormatter = createDayLabelFormatter();
  }
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) refreshClientTimeZone(); });

/* ---------- АККАУНТ (Bearer-токен) ---------- */
/* В Telegram токен живёт только в памяти (localStorage там чистится): платформенный
   адаптер подставляет DisbitTokenStore до загрузки этого файла. В остальных случаях — localStorage. */
const tokenStore = window.DisbitTokenStore || localStorage;
let authToken = tokenStore.getItem(TOKEN_KEY) || null;
const readCoordinator = createDisbitReadCoordinator({
  fetchImpl: (...args) => fetch(...args),
  getOwner: () => authToken,
  getTimeZone: () => clientTimeZone
});
let authUser = null;
try { authUser = JSON.parse(localStorage.getItem(AUTH_USER_KEY)); } catch { authUser = null; }
let authMode = 'login';   // 'login' | 'register'

window.DisbitBlocking?.configure({api:()=>API, token:()=>authToken, owner:()=>authUser?.login});
document.addEventListener('DOMContentLoaded',()=>window.DisbitBlocking?.start());
function setAuth(token, user) {
  const changed = authToken !== token;
  if (changed) window.DisbitBlocking?.forget();
  if (authToken !== token) {
    clearTimeout(statePushTimer);
    stateRemoteVersion = undefined; stateSyncConflict = false;
    resetDepositView();
    ++friendsRequest;
    serverFriends = []; myLogin = null; myInviteToken = ''; friendsLoading = false; friendsError = '';
    friendsCacheOwner = null; friendsLoadedAt = 0;
  }
  authToken = token;
  readCoordinator.cancelExcept(token || null);
  authUser = user;
  if (changed && token) void window.DisbitBlocking?.start();
  if (token) {
    tokenStore.setItem(TOKEN_KEY, token);
    localStorage.setItem(AUTH_USER_KEY, JSON.stringify(user));
  } else {
    tokenStore.removeItem(TOKEN_KEY);
    localStorage.removeItem(AUTH_USER_KEY);
  }
}

// иконки обещаний — монохромные SVG из спрайта (старые эмодзи-иконки поддерживаются)
const HABIT_ICONS = ['svg:i-h-book','svg:i-h-water','svg:i-h-run','svg:i-h-sleep','svg:i-h-food','svg:i-h-gym','svg:i-h-music','svg:i-h-lang','svg:i-h-mind','svg:i-h-clean','svg:i-h-code','svg:i-h-health'];
// открываются за биты на экране «Аватар»; в пикере обещания появляются после покупки
const HABIT_ICONS_PAID = ['svg:i-h-money','svg:i-h-pen','svg:i-h-plant','svg:i-h-paw','svg:i-h-sun','svg:i-h-moon','svg:i-h-bike','svg:i-h-nophone'];
// рендер иконки обещания/записи: svg-ссылка или старое эмодзи
function iconOf(v) {
  return String(v || '').startsWith('svg:') ? icon(v.slice(4)) : escapeHtml(v || '');
}

// медали достижений
// Достижения. art — файл 3D-иконки в icons/medals/ (у разных порогов разные
// картинки); нет файла — тихо покажется SVG-запаска (см. medalIconHtml).
const MEDALS = [
  { id: 'p1', kind: 'promises', at: 1, cls: 'blue',
    name: 'Первое обещание', desc: 'Начало положено.' },
  // ДРУЗЬЯ (metric = число добавленных друзей)
  { id: 'fr1', kind: 'friends', at: 1, cls: 'blue', art: 'bubble-1.png',
    name: 'Дуэт', desc: 'Первый друг в списке.' },
  { id: 'fr5', kind: 'friends', at: 5, cls: 'blue', art: 'bubble-2.png',
    name: 'Полный сквад', desc: 'Пять друзей.' },

  // СЕРИЯ ОГОНЬКА (metric = лучшая серия среди обещаний)
  { id: 's3', kind: 'streak', at: 3, cls: 'gold', art: 'fire-100.png',
    name: 'Разгон', desc: '3 дня подряд.' },
  { id: 's7', kind: 'streak', at: 7, cls: 'gold', art: 'fire-100.png',
    name: 'Неделя', desc: '7 дней подряд.' },
  { id: 's14', kind: 'streak', at: 14, cls: 'gold', art: 'fire-100.png',
    name: 'Две недели', desc: '14 дней подряд.' },
  { id: 's30', kind: 'streak', at: 30, cls: 'gold', art: 'fire-100.png',
    name: 'Месяц', desc: '30 дней подряд.' },
  { id: 's100', kind: 'streak', at: 100, cls: 'gold', art: 'fire-100.png',
    name: 'Век Дисциплины', desc: '100 дней подряд.' },
  { id: 's250', kind: 'streak', at: 250, cls: 'gold', art: 'fire-100.png',
    name: 'Железный Рубеж', desc: '250 дней подряд.' },
  { id: 's500', kind: 'streak', at: 500, cls: 'gold', art: 'fire-500.png',
    name: 'Адепт Постоянства', desc: '500 дней подряд.' },
  { id: 's750', kind: 'streak', at: 750, cls: 'gold', art: 'fire-500.png',
    name: 'Титан Воли', desc: '750 дней подряд.' },
  { id: 's1000', kind: 'streak', at: 1000, cls: 'gold', art: 'fire-500.png',
    name: 'Тысячелетний Хранитель', desc: '1000 дней подряд.' },

  // МАРАФОНЫ (metric = число доведённых до финиша)
  { id: 'm1', kind: 'marathons', at: 1, cls: 'gold', art: 'trophy-1.png',
    name: 'Первый финиш', desc: 'Первый пройденный марафон.' },
  { id: 'm3', kind: 'marathons', at: 3, cls: 'gold', art: 'trophy-3.png',
    name: 'Хет-трик', desc: 'Три пройденных марафона.' }
];
// SVG-запаска по виду достижения, если картинка не загрузилась
const MEDAL_FALLBACK = { promises: 'i-check', friends: 'i-users', streak: 'i-flame', marathons: 'i-award' };
const COLORS = ['#5B8DFF','#4ADE80','#38BDF8','#F472B6','#A78BFA','#F87171','#FBBF24','#E8722A'];
const AVA_EMOJIS = ['😀','😎','🦊','🐻','🐼','🦁','🐯','🐸','🦉','🐨','🦄','🐢','🚀','🔥','⚡','🌟','🍀','🌊','🎧','🎮','🏔️','🌙','🍕','☕'];
const DAY_NAMES = ['Пн','Вт','Ср','Чт','Пт','Сб','Вс'];
// вкладка «Статистика» уехала в карточку обещания, её слот занял экран друзей;
// общая статистика осталась отдельным экраном — вход из профиля
// calendar остался экраном, но ушёл из дока — его слот занял «Аватар»,
// вход в календарь теперь из профиля (как раньше сделали со статистикой)
const SCREENS = ['today','marathon','calendar','avatar','friends','stats','medals','profile','operations','deposit','rewards','motivation','archive','account','settings','help'];

// темы приложения: id → цвет свотча (name — для витрины бит)
const THEMES = [
  { id: 'blue',   c: '#5B8DFF', name: 'Синий' },
  { id: 'red',    c: '#E06060', name: 'Красный' },
  { id: 'black',  c: '#2A2C31', name: 'Чёрный' },
  { id: 'white',  c: '#E9EDF3', name: 'Белый' },
  { id: 'yellow', c: '#D4A528', name: 'Жёлтый' },
  { id: 'orange', c: '#E8722A', name: 'Оранжевый' },
  { id: 'green',  c: '#3EBE7D', name: 'Зелёный' },
  { id: 'purple', c: '#9D7BFA', name: 'Фиолетовый' }
];

const HEATMAP_WEEKS = 16;

let habits   = load();
let ledger   = loadLedger();
let profile  = loadJson(PROFILE_KEY, {
  name: '', color: COLORS[0], createdAt: null,
  photo: null, emoji: null, mark: null,
  motivation: { level: 50, text: '' },
  bit: 0, owned: [], gear: ''
});
// Валюта раньше называлась knut: переносим накопленное, иначе у тех, кто уже
// успел накопить, баланс молча обнулился бы. Ловим именно СТАРОЕ поле: loadJson
// подмешивает fallback, поэтому profile.bit всегда число и миграцию по нему не поймать.
// Записывать тут НЕЛЬЗЯ: saveJson дёргает SYNC_KEYS и applyingRemote, а они
// объявлены ниже — на этой строке они ещё в мёртвой зоне, и весь скрипт упадёт.
// Хватает переноса в памяти: на первом же сохранении профиль уедет уже с bit.
if (typeof profile.knut === 'number') {
  profile.bit = profile.knut;
  delete profile.knut;
}
// у старых профилей полей bit/owned нет — заводим, иначе витрина падает
if (typeof profile.bit !== 'number') profile.bit = 0;
if (profile.gear === 'hat') profile.gear = 'cap';
if (!Array.isArray(profile.owned)) profile.owned = [];
let settings = loadJson(SETTINGS_KEY, { showOffday: true, theme: 'blue' });
let friends  = loadArr(FRIENDS_KEY);
let goals    = loadArr(GOALS_KEY);
let rewards  = loadArr(REWARDS_KEY);
let backlog  = loadArr(BACKLOG_KEY);

let editingId = null;        // обещание в редактировании
let editingGoalId = null;    // цель в редактировании
let pendingBacklogId = null; // идея, превращаемая в обещание
let hmFilter  = 'all';
let calCursor = null;
let daySheetKey = null;
let avaDraft = {};           // черновик аватара в шторке профиля

/* ---------- SVG-ИКОНКИ ---------- */
function icon(id, cls = 'ic') {
  return `<svg class="${cls}" aria-hidden="true"><use href="#${id}"/></svg>`;
}

/* ---------- ХРАНИЛИЩЕ ---------- */
function loadJson(key, fallback) {
  try {
    const v = JSON.parse(localStorage.getItem(key));
    return v && typeof v === 'object' && !Array.isArray(v) ? { ...fallback, ...v } : fallback;
  } catch {
    return fallback;
  }
}
function loadArr(key) {
  try {
    const v = JSON.parse(localStorage.getItem(key));
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}
/* ---------- СИНК СОСТОЯНИЯ (profile/goals/rewards/friends/backlog/settings) ---------- */
const STATE_TS_KEY = 'disbit_state_ts_v1';       // только для перехода со старых версий
const STATE_BASE_KEY = 'disbit_state_base_v1';   // последняя версия, общая с сервером
const SYNC_KEYS = new Set([PROFILE_KEY, SETTINGS_KEY, GOALS_KEY, REWARDS_KEY, FRIENDS_KEY, BACKLOG_KEY]);
let applyingRemote = false;   // применяем серверный стейт — не эхо-пушим
let statePushTimer = null;
let stateRemoteVersion;
let stateSyncConflict = false;
let statePushRunning = false;

function stateBlob() {
  return {
    profile, settings, goals, rewards, friends, backlog, skips,
    // «визитка» — то, что видят друзья (сервер сам стрики не считает).
    // shared: статусы ТОЛЬКО совместных обещаний — остальные друзьям не видны
    card: {
      streak: bestCurrentStreak(),
      weekPct: weekCompletion(weekStartOf(new Date())),
      habits: habits.length,
      shared: Object.fromEntries(
        habits.filter(h => h.buddy)
              .map(h => [h.name.trim().toLowerCase(), doneOn(h, TODAY)])
      ),
      // прогресс тех же совместных обещаний: неделя, серия, 30 дней, последние 7 дней
      sharedStats: Object.fromEntries(
        habits.filter(h => h.buddy && !h.archived).map(h => [sharedKey(h), sharedStatsOf(h)])
      )
    },
    settled: localStorage.getItem(SETTLED_KEY)
  };
}
function readStateBase() {
  try {
    const base = JSON.parse(localStorage.getItem(STATE_BASE_KEY));
    return base && base.marks ? base : null;
  } catch { return null; }
}
function saveStateBase(version, data) {
  stateRemoteVersion = version;
  localStorage.setItem(STATE_BASE_KEY, JSON.stringify(DisbitSync.base(version, data)));
  localStorage.removeItem(STATE_TS_KEY);
}
function stateConflictFailure() {
  stateSyncConflict = true;
  syncFailure('Настройки изменились и здесь, и на другом устройстве. Копия на этом устройстве сохранена. Нажми «Повторить», чтобы загрузить версию с сервера.');
}
/* Принимаем ответ GET /state: чужие изменения накладываем, свои оставляем и
   досылаем. Спрашиваем человека, только если одно поле изменено с двух сторон. */
function adoptRemoteState(remote) {
  const version = remote.updatedAt ?? null;
  stateRemoteVersion = version;
  if (!remote.data) { scheduleStatePush(); return; }
  const base = readStateBase();
  if (!base) {
    const legacy = Number(localStorage.getItem(STATE_TS_KEY)) || 0;
    if (legacy > Number(version)) scheduleStatePush();
    else applyRemoteState(remote.data, version);
    return;
  }
  const merged = DisbitSync.merge(base, stateBlob(), remote.data);
  if (merged.conflicts.length) { stateConflictFailure(); return; }
  if (base.v !== String(version)) applyRemoteState(merged.data, version, remote.data);
  if (merged.local.length) scheduleStatePush();
}
async function pushState() {
  const owner = authToken;
  for (let attempt = 0; attempt < 2; attempt++) {
    const data = JSON.parse(JSON.stringify(stateBlob()));
    const result = await apiCallStrict('PUT', '/state', { data, baseUpdatedAt: stateRemoteVersion });
    if (owner !== authToken) return { error: 'Аккаунт изменился', stale: true };
    if (!result.error) { saveStateBase(result.updatedAt, data); return result; }
    if (result.status !== 409 || attempt) return result;
    const remote = await apiCallStrict('GET', '/state');
    if (owner !== authToken) return { error: 'Аккаунт изменился', stale: true };
    if (remote.error) return remote;
    adoptRemoteState(remote);
    if (stateSyncConflict) return result;
    render();
  }
}
function scheduleStatePush() {
  if (!API || !authToken || applyingRemote || stateSyncConflict) return;
  const owner = authToken;
  clearTimeout(statePushTimer);
  statePushTimer = setTimeout(async () => {
    if (owner !== authToken || stateRemoteVersion === undefined || stateSyncConflict) return;
    if (statePushRunning) { scheduleStatePush(); return; }
    statePushRunning = true;
    try {
      const result = await pushState();
      if (result.error && !result.stale && !stateSyncConflict && owner === authToken) {
        syncFailure('Не удалось сохранить настройки на сервере. Копия на этом устройстве сохранена. Повтори синхронизацию.');
      }
    } finally { statePushRunning = false; }
  }, 800);
}
// применяем серверный блоб поверх локального
function applyRemoteState(data, version, common = data) {
  applyingRemote = true;
  try {
    if (data.profile && typeof data.profile === 'object') profile = { ...profile, ...data.profile };
    if (profile.gear === 'hat') profile.gear = 'cap';
    if (data.settings && typeof data.settings === 'object') settings = { ...settings, ...data.settings };
    goals   = Array.isArray(data.goals)   ? data.goals   : goals;
    rewards = Array.isArray(data.rewards) ? data.rewards : rewards;
    friends = Array.isArray(data.friends) ? data.friends : friends;
    backlog = Array.isArray(data.backlog) ? data.backlog : backlog;
    // пропуски: берём серверные только для текущего месяца, иначе оставляем свежие 5.
    // Потолок считаем с учётом докупленных за биты, иначе купленные грэйс-дни
    // срезало бы обратно до пяти на первом же синке с сервера.
    if (data.skips && data.skips.month === monthKey()) {
      const bought = Math.max(0, Math.min(GRACE_MAX_BOUGHT, Number(data.skips.bought) || 0));
      skips = {
        month: monthKey(),
        left: Math.max(0, Math.min(SKIPS_PER_MONTH + bought, Number(data.skips.left) || 0)),
        bought
      };
      localStorage.setItem(SKIPS_KEY, JSON.stringify(skips));
    }
    if (data.settled && data.settled > (localStorage.getItem(SETTLED_KEY) || '')) {
      localStorage.setItem(SETTLED_KEY, data.settled);
    }
    saveJson(PROFILE_KEY, profile);
    saveJson(SETTINGS_KEY, settings);
    saveJson(GOALS_KEY, goals);
    saveJson(REWARDS_KEY, rewards);
    saveJson(FRIENDS_KEY, friends);
    saveJson(BACKLOG_KEY, backlog);
    saveStateBase(version, common);
    applyTheme();
  } finally {
    applyingRemote = false;
  }
}

function saveJson(key, v) {
  localStorage.setItem(key, JSON.stringify(v));
  if (SYNC_KEYS.has(key) && !applyingRemote) scheduleStatePush();
}
function load() {
  try {
    const arr = JSON.parse(localStorage.getItem(STORAGE_KEY)) || [];
    arr.forEach(migrate);
    return arr;
  } catch {
    return [];
  }
}
function migrate(h) {
  if (!Array.isArray(h.schedule) || !h.schedule.length) h.schedule = [0,1,2,3,4,5,6];
  if (!h.createdAt) h.createdAt = dateKey();
  if (typeof h.min !== 'string') h.min = '';
  h.weekTarget = Math.max(0, Math.min(7, Number(h.weekTarget) || 0));  // 0 = строго по дням
  h.pinned = !!h.pinned;                                               // закреплена наверху
  if (typeof h.buddy !== 'string') h.buddy = '';                       // логин друга, если обещание совместное
  if (typeof h.knut === 'number') { h.bit = h.knut; delete h.knut; }   // старое имя валюты
  if (typeof h.bit !== 'number') h.bit = 0;
  h.history = h.history || {};
  h.counts  = h.counts  || {};
}

/* ---------- АНИМИРОВАННЫЙ СЧЁТЧИК ----------
   Порт AnimateCount (motion/react) на ванильный CSS: основное приложение без
   React, поэтому эффект собран на CSS-анимациях с теми же параметрами —
   450 мс, cubic-bezier(0.23,0.88,0.26,0.92), blur 2px, уход вверх / приход снизу. */
const AC_MS = 450;
function animateCount(el, value) {
  if (!el) return;
  const next = String(value);
  const prev = el.dataset.acValue;
  el.dataset.acValue = next;
  const still = `<span class="ac-item">${escapeHtml(next)}</span>`;
  if (prev === undefined || prev === next) { el.innerHTML = still; return; }

  el.innerHTML =
    `<span class="ac-item ac-out" aria-hidden="true">${escapeHtml(prev)}</span>` +
    `<span class="ac-item ac-in">${escapeHtml(next)}</span>`;
  clearTimeout(el._acTimer);
  // после анимации оставляем одно число, чтобы не копить узлы
  el._acTimer = setTimeout(() => {
    if (el.dataset.acValue === next) el.innerHTML = still;
  }, AC_MS + 60);
}
function save() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(habits));
  // Через save() проходит ЛЮБОЕ изменение обещаний и отметок — и добавление, и
  // правка расписания, и галочка. Вешаем пересборку напоминаний сюда, чтобы её
  // не забыли на каком-нибудь из путей. Внутри отложено и в вебе бесплатно.
  scheduleNotifSync();
}
function loadLedger() {
  localStorage.removeItem('disbit_ledger_v1');   // старый журнал с суммами, посчитанными на устройстве
  try { return JSON.parse(localStorage.getItem(LEDGER_KEY)) || []; }
  catch { return []; }
}
function saveLedger() { localStorage.setItem(LEDGER_KEY, JSON.stringify(ledger)); }

/* ---------- API (best-effort) ---------- */
function apiCall(method, path, body) {
  if (!API) return Promise.resolve(null);
  if (method === 'GET' && !path.startsWith('/wallet')) {
    const owner = authToken;
    return readCoordinator.read(API + path).then(result => {
      if (result.kind === 'ok') return result.data;
      if (result.kind !== 'stale' && owner && owner === authToken) syncFailure();
      return null;
    });
  }
  const headers = { 'Content-Type': 'application/json', 'X-Time-Zone': clientTimeZone, ...(window.DisbitClientHeaders || {}) };
  if (authToken) headers.Authorization = 'Bearer ' + authToken;
  return fetch(API + path, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined
  }).then(r => (r.ok ? r.json().catch(() => null) : null))
    .then(result => { if (result === null && authToken) syncFailure(); return result; })
    .catch(() => { if (authToken) syncFailure(); return null; });
}
// как apiCall, но возвращает и ошибки сервера — для форм входа/регистрации
async function apiCallStrict(method, path, body) {
  if (!API) return { error: 'Аккаунты работают при запуске с сервером disbit' };
  if (!navigator.onLine) return { error: 'Нет сети. Подключись к интернету и повтори действие.', status: 0, notSent: true };
  // A wallet refresh after a payment must never reuse a read that started
  // before that payment was confirmed.
  if (method === 'GET' && !path.startsWith('/wallet')) {
    const result = await readCoordinator.read(API + path);
    if (result.kind === 'ok') return result.data;
    if (result.kind === 'stale') return { error: 'Запрос отменён', stale: true };
    if (result.kind === 'http') return { error: result.data?.error || ('Ошибка ' + result.status), status: result.status };
    if (result.kind === 'timeout') return { error: 'Сервер не отвечает — проверь связь и попробуй ещё раз' };
    return { error: 'Сервер недоступен. Проверь связь и попробуй ещё раз.' };
  }
  // без таймаута fetch может зависнуть на плохой сети на десятки секунд, не
  // упав в catch — тогда форма входа просто молчит, вместо честной ошибки
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const headers = { 'Content-Type': 'application/json', 'X-Time-Zone': clientTimeZone, ...(window.DisbitClientHeaders || {}) };
    if (authToken) headers.Authorization = 'Bearer ' + authToken;
    const r = await fetch(API + path, {
      method, headers,
      body: body ? JSON.stringify(body) : undefined,
      signal: controller.signal
    });
    const data = await r.json().catch(() => ({}));
    if (r.ok && method !== 'GET' && /^\/(habits|proofs|state)(\/|$)/.test(path)) void window.DisbitBlocking?.sync(true);
    if (!r.ok) return { code: data.code, id: data.id, left: data.left, error: data.error || ('Ошибка ' + r.status), status: r.status };
    return data;
  } catch (e) {
    // e.name различает: AbortError — не дождались ответа за 15с; TypeError —
    // сеть недоступна/оборвалась (в т.ч. DNS); остальное — что-то новое, и его
    // теперь видно в тексте, а не тонет в одном «сервер недоступен» на всё
    if (e.name === 'AbortError') return { error: 'Сервер не отвечает — проверь связь и попробуй ещё раз' };
    return { error: `Сервер недоступен (${e.name || 'ошибка сети'})` };
  } finally {
    clearTimeout(timer);
  }
}
const GUEST_PUSH_KEY = 'disbit_guest_push_v1';
async function sendGuestHabits(remote) {
  if (!localStorage.getItem(GUEST_PUSH_KEY)) return [];
  const known = new Set(remote.map(h => h.id)), unsent = [];
  for (const h of habits) {
    if (known.has(h.id)) continue;
    const result = await apiCallStrict('POST', '/habits', h);
    if (result.error) unsent.push(h);
    else remote.push(h);
  }
  if (!unsent.length) localStorage.removeItem(GUEST_PUSH_KEY);
  return unsent;
}
async function bootstrapData() {
  if (!API || !authToken) return;
  const bootstrapOwner = authToken;
  // проверяем токен: протух — выходим в гостевой режим
  if (authToken) {
    const owner = authToken;
    const me = await apiCallStrict('GET', '/auth/me');
    if (owner !== authToken) return;
    if (me?.user) {
      authUser = me.user;
      localStorage.setItem(AUTH_USER_KEY, JSON.stringify(me.user));
      // страховка: токен мог приехать мимо формы входа (импорт, восстановление)
      if (claimDeviceFor(me.user)) return;
    } else if (me.status === 401) {
      setAuth(null, null);
      renderAccount();
      syncFailure('Сессия истекла. Войди снова; сохранённые данные остаются на устройстве.');
      return;
    } else {
      syncFailure('Не удалось обновить аккаунт. Вход сохранён. Проверь связь и повтори.');
      return;
    }
    renderAccount();
  }
  // Independent reads begin only after identity is verified. Each consumer
  // still checks its captured owner before applying a result.
  const habitsRead = apiCall('GET', '/habits?includeArchived=1');
  const stateRead = apiCall('GET', '/state');
  const secondaryReads = Promise.allSettled([loadFriends(), loadWallet()]);
  const remote = await habitsRead;
  if (bootstrapOwner !== authToken) return;
  if (Array.isArray(remote)) {
    // Пустой список с сервера верный: обещания могли удалить на другом устройстве.
    // Свои отправляем один раз, при первом входе гостя.
    const unsent = await sendGuestHabits(remote);
    if (bootstrapOwner !== authToken) return;
    habits = [...remote, ...unsent];
    habits.forEach(migrate);
    save();
  }
  render();
  // настройки, марафоны и награды
  if (authToken) {
    const st = await stateRead;
    if (bootstrapOwner !== authToken) return;
    if (st) adoptRemoteState(st);
    // Quota persistence touches the state timestamp: apply the remote state
    // first so an earlier quota response cannot hide newer server settings.
    await Promise.all([secondaryReads, refreshPromiseSkipQuota()]);
  }
  if (bootstrapOwner !== authToken) return;
  render();
  renderFriends();
  renderWallet();
  // приглашения из ссылки/QR, запомненные при загрузке (captureInviteParams)
  handleInviteLink();        // ?add=<логин> — добавим друга
  handleJoinLink();          // ?join=<код> — «делать вместе»
}

/* ---------- ДАТЫ ---------- */
function dateKey(d = new Date()) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function keyToDate(key) {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, d);
}
function dayIdx(d) { return (d.getDay() + 6) % 7; }
function addDays(d, n) {
  const x = new Date(d);
  x.setDate(x.getDate() + n);
  return x;
}
const TODAY = dateKey();

/* ---------- ГРЭЙС-ДНИ: отдельно от пяти пропусков пруфа ---------- */
const SKIPS_KEY = 'disbit_skips_v1';
const SKIPS_PER_MONTH = 5;
function monthKey() { return TODAY.slice(0, 7); }   // 'YYYY-MM'
// bought — сколько грэйс-дней докуплено за биты в этом месяце. Потолок нужен,
// чтобы от штрафов нельзя было откупиться совсем: иначе вся механика теряет смысл.
const GRACE_MAX_BOUGHT = 3;
function freshSkips() { return { month: monthKey(), left: SKIPS_PER_MONTH, bought: 0 }; }
let skips = (() => {
  try {
    const s = JSON.parse(localStorage.getItem(SKIPS_KEY));
    if (s && s.month === monthKey()) return { bought: 0, ...s };
  } catch {}
  return freshSkips();
})();
function skipsLeft() {
  if (API && authToken && trustedSkipBits !== null) return skips.left;
  if (skips.month !== monthKey()) { skips = freshSkips(); saveSkips(); }
  return skips.left;
}
function saveSkips() {
  localStorage.setItem(SKIPS_KEY, JSON.stringify(skips));
  if (!applyingRemote) scheduleStatePush();
}
let trustedSkipBits = null;
function applyPromiseSkipQuota(quota) {
  if (!quota || typeof quota.remaining !== 'number') return;
  skips = { month: quota.month, left: quota.remaining, bought: quota.bought };
  trustedSkipBits = quota.trustedBits;
  saveSkips();
  renderGrace();
}
async function refreshPromiseSkipQuota() {
  if (!API || !authToken) return;
  const owner = authToken;
  const quota = await apiCallStrict('GET', '/habits/skips/quota');
  if (owner === authToken && !quota.error) applyPromiseSkipQuota(quota);
}

/* ---------- ЛОГИКА ОБЕЩАНИЙ ---------- */
/* ---------- ГИБКИЙ РЕЖИМ: N дней в неделю ----------
   Для тех, кто не может делать день в день. Конкретные дни недели тогда не
   важны — важно набрать норму за неделю.
   Два разных вопроса, поэтому две функции:
   • isScheduledOn — ПОКАЗЫВАТЬ ли обещание в этот день (пока норма не закрыта);
   • isRequiredOn  — СПРАШИВАТЬ ли за неё (штраф/разрыв серии). Обязательным
     день становится, только когда запаса не осталось: до конца недели ровно
     столько дней, сколько ещё нужно сделать. Пропуск «с запасом» не наказывается. */
function isFlexible(h) { return Number(h.weekTarget) > 0; }
function weekStartOf(d) { return addDays(d, -dayIdx(d)); }

// сколько выполнено на неделе дня d, СТРОГО до самого d
function doneInWeekBefore(h, d) {
  const start = weekStartOf(d);
  const stop = dateKey(d);
  let n = 0;
  for (let i = 0; i < 7; i++) {
    const key = dateKey(addDays(start, i));
    if (key >= stop) break;
    if (doneOn(h, key)) n++;
  }
  return n;
}

function isScheduledOn(h, d) {
  if (habitPausedOn(h, dateKey(d))) return doneOn(h, dateKey(d));
  if (isFlexible(h)) return doneInWeekBefore(h, d) < Number(h.weekTarget);
  return h.schedule.includes(dayIdx(d));
}
function isRequiredOn(h, d) {
  if (habitPausedOn(h, dateKey(d))) return false;
  if (!isFlexible(h)) return h.schedule.includes(dayIdx(d));
  const need = Number(h.weekTarget) - doneInWeekBefore(h, d);
  if (need <= 0) return false;
  const daysLeft = 7 - dayIdx(d);        // включая сам день d
  return need >= daysLeft;               // запаса нет — сегодня обязателен
}
function isScheduledToday(h) { return !h.archived && isScheduledOn(h, new Date()); }

// выполнена ли (полностью или «минимумом»). Пропуск («skip») — НЕ выполнение.
function doneOn(h, key) {
  const v = h.history?.[key];
  if (v === 'skip') return false;
  if (v === 'min') return true;
  if (h.goal.type === 'count') return (h.counts?.[key] || 0) >= h.goal.target;
  return !!v;
}
function isMinOn(h, key) { return h.history?.[key] === 'min'; }
function isSkipOn(h, key) { return h.history?.[key] === 'skip'; }   // день пропущен — нейтрально
function isDoneToday(h) { return doneOn(h, TODAY); }

// ТЕКУЩИЙ СТРИК с грейс-днём: один пропуск не рвёт серию,
// два запланированных пропуска подряд — рвут.
const habitDerivedCache = new WeakMap();
function cachedHabitMetric(h, metric, calculate) {
  // Mutations also arrive through import, sync and older UI handlers. Compare
  // actual inputs rather than relying on every caller to bump a revision.
  const signature = JSON.stringify([authToken, TODAY, clientTimeZone, h.createdAt,
    h.archived, h.archivePeriods, h.schedule, h.weekTarget, h.goal, h.history, h.counts]);
  let entry = habitDerivedCache.get(h);
  if (!entry || entry.signature !== signature) {
    entry = {signature, values:Object.create(null)};
    habitDerivedCache.set(h, entry);
  }
  if (!(metric in entry.values)) entry.values[metric] = calculate(h);
  return entry.values[metric];
}
function computeStreak(h) { return cachedHabitMetric(h, 'streak', calculateStreak); }
function computeBestStreak(h) { return cachedHabitMetric(h, 'best', calculateBestStreak); }
function calculateStreak(h) {
  let streak = 0, misses = 0;
  let d = new Date();
  if (isScheduledOn(h, d) && !doneOn(h, dateKey(d))) d = addDays(d, -1); // сегодня не судим

  for (let i = 0; i < 3660; i++) {
    const key = dateKey(d);
    if (key < h.createdAt) break;
    if (isSkipOn(h, key)) {
      // пропуск: серия стоит на месте — ни +1, ни разрыв
    } else if (isFlexible(h)) {
      // гибкая: отметка в любой день продолжает серию, а рвёт её только пропуск
      // дня, который был обязателен (запас кончился). День «с запасом» нейтрален.
      if (doneOn(h, key)) { streak++; misses = 0; }
      else if (isRequiredOn(h, d)) { misses++; if (misses >= 2) break; }
    } else if (isScheduledOn(h, d)) {
      if (doneOn(h, key)) { streak++; misses = 0; }
      else { misses++; if (misses >= 2) break; }
    }
    d = addDays(d, -1);
  }
  return streak;
}

// лучший стрик за всё время (с тем же грейс-правилом)
function calculateBestStreak(h) {
  let best = 0, cur = 0, misses = 0;
  let d = keyToDate(h.createdAt);
  const end = new Date();
  for (let i = 0; i < 3660 && d <= end; i++) {
    const key = dateKey(d);
    const counts = isFlexible(h) ? (doneOn(h, key) || isRequiredOn(h, d)) : isScheduledOn(h, d);
    if (isSkipOn(h, key)) {
      // пропуск нейтрален — серию не наращивает и не рвёт
    } else if (counts) {
      if (doneOn(h, key)) {
        cur++; misses = 0;
        if (cur > best) best = cur;
      } else if (key !== TODAY) {
        misses++;
        if (misses >= 2) cur = 0;
      }
    }
    d = addDays(d, 1);
  }
  return best;
}

function todayPct() {
  // Пропущенные обещания в план дня не входят.
  const todays = habits.filter(h => !h.archived && !isSkipOn(h, TODAY) && (isScheduledToday(h) || isDoneToday(h)));
  if (!todays.length) return 0;
  return Math.round((todays.filter(isDoneToday).length / todays.length) * 100);
}

// Native dialog traps focus and handles Escape; cancellation is the default.
let confirmPending = false;
function confirmAction(title, message, action = 'Подтвердить', preview = '') {
  if (confirmPending) return Promise.resolve(false);
  confirmPending = true;
  const dialog = document.getElementById('confirm-dialog');
  dialog.querySelector('h2').textContent = title;
  dialog.querySelector('p').textContent = message;
  dialog.querySelector('.cosmetic-preview')?.remove();
  if (preview) {
    const art = document.createElement('div'); art.className = 'cosmetic-preview'; art.innerHTML = preview;
    dialog.querySelector('p').before(art);
  }
  dialog.querySelector('[value="confirm"]').textContent = action;
  dialog.returnValue = 'cancel';
  return new Promise(resolve => {
    dialog.addEventListener('close', () => {
      confirmPending = false;
      resolve(dialog.returnValue === 'confirm');
    }, { once: true });
    dialog.showModal();
  });
}
function confirmUndo(h) {
  const terms = activeMoneyTerms(h);
  return confirmAction('Снять отметку?',
    `«${h.name}» снова станет невыполненным, бит вернётся.` + (terms ? ` Если не отметить до конца дня, спишется ${rub(terms.amount)}.` : ''), 'Снять отметку');
}

async function deleteHabit(id) {
  const h = habits.find(x => x.id === id);
  if (!h) return;
  const earned = h?.bit || 0;
  // про списание предупреждаем заранее: молча забрать накопленное — неприятный сюрприз
  const linked = goals.filter(g => (g.habitIds || []).includes(id)).length;
  if (!(await confirmAction('Удалить обещание?', `«${h.name}» и история его выполнения будут удалены.` +
    (earned ? ` Начисленные ${earned} бит спишутся.` : '') +
    (linked ? ' Прогресс связанного марафона будет пересчитан.' : '') +
    ' Уже зафиксированные списания сохранятся.', 'Удалить'))) return;
  if (!habits.includes(h)) return;
  if (API && authToken) {
    const result = await apiCallStrict('DELETE', `/habits/${id}`);
    if (result.error) { toast(result.error); return; }
  }
  habits = habits.filter(x => x.id !== id);
  save();
  addBit(-earned);
  // обещание могло быть в марафоне — отвязываем, иначе марафон считал бы мёртвый id
  let touched = false;
  goals.forEach(g => {
    if ((g.habitIds || []).includes(id)) {
      g.habitIds = g.habitIds.filter(x => x !== id);
      touched = true;
    }
  });
  if (touched) saveJson(GOALS_KEY, goals);
  render();
  return true;
}

/* ---------- ТОСТ ----------
   С кнопкой живёт 5 секунд и стоит над нижней панелью, без кнопки 4 секунды. */
let toastTimer = null;
let toastRemovalTimer = null;
function toast(msg, { action = '', onAction = null } = {}) {
  clearTimeout(toastTimer); clearTimeout(toastRemovalTimer);
  document.querySelector('.toast')?.remove();
  const el = document.createElement('div');
  el.className = 'toast' + (action ? ' has-action' : '');
  el.setAttribute('role', 'status');
  el.setAttribute('aria-live', 'polite');
  const text = document.createElement('span'); text.textContent = msg; el.append(text);
  const hide = () => {
    el.classList.add('hide');
    toastRemovalTimer = setTimeout(() => el.remove(), 220);
  };
  if (action) {
    const button = document.createElement('button');
    button.type = 'button'; button.textContent = action;
    button.onclick = () => { clearTimeout(toastTimer); el.remove(); onAction?.(); };
    el.append(button);
  }
  document.body.appendChild(el);
  toastTimer = setTimeout(hide, action ? 5000 : 4000);
}

/* ---------- АВТОИТОГ ПРОШЕДШИХ ДНЕЙ (ШТРАФЫ) ---------- */
/* Какие обязательные дни прошли невыполненными. Рубли здесь не считаем: сумму
   удержания решает сервер, она приходит вместе с депозитом (syncHolds). */
function settlePastDays() {
  const yesterday = dateKey(addDays(new Date(), -1));
  const last = localStorage.getItem(SETTLED_KEY);
  if (last === yesterday || last > yesterday) return [];
  localStorage.setItem(SETTLED_KEY, yesterday);
  scheduleStatePush();
  if (!last) return [];

  const missed = [];
  let d = addDays(keyToDate(last), 1);
  const end = keyToDate(yesterday);
  for (let i = 0; i < 366 && d <= end; i++, d = addDays(d, 1)) {
    const key = dateKey(d);
    habits.forEach(h => {
      // у гибкого обещания день обязателен, только когда запас недели кончился
      if (h.createdAt > key || isSkipOn(h, key) || doneOn(h, key) || !isRequiredOn(h, d)) return;
      missed.push({ day: key, habitId: h.id, name: h.name, icon: h.icon });
    });
  }
  return missed;
}

// Удержания приходят с депозитом. Новые показываем один раз на устройстве.
let settleMissed = [], settleHolds = [];
function syncHolds(snapshot) {
  const live = !!snapshot?.payments?.live;
  ledger = live && Array.isArray(snapshot.penalties)
    ? snapshot.penalties.map(p => ({ id: String(p.id), day: p.day, habitId: p.habitId, amount: p.amount,
        name: p.name || 'Удалённое обещание', icon: p.icon || 'svg:i-coins', mode: 'money', status: 'charged' }))
    : [];
  saveLedger();
  let seen = null;
  try { seen = JSON.parse(localStorage.getItem(SEEN_HOLDS_KEY)); } catch {}
  if (Array.isArray(seen)) {
    const fresh = ledger.filter(e => !seen.includes(e.id));
    if (fresh.length) showSettleModal([], fresh);
  }
  localStorage.setItem(SEEN_HOLDS_KEY, JSON.stringify(ledger.map(e => e.id)));
}
function holdsTotal(list) { return list.reduce((sum, e) => sum + e.amount, 0); }

function showSettleModal(missed, holds = []) {
  const open = !document.getElementById('settle-overlay').hidden;
  settleMissed = open ? [...settleMissed, ...missed] : missed;
  settleHolds = open ? [...settleHolds, ...holds] : holds;
  if (!settleMissed.length && !settleHolds.length) return;
  hapticWarn();                 // пропуски за прошедшие дни — это не радостное окно
  const held = new Map(settleHolds.map(e => [e.habitId + ':' + e.day, e]));
  const rows = [...settleMissed.map(m => ({ ...m, amount: held.get(m.habitId + ':' + m.day)?.amount })),
    ...settleHolds.filter(e => !settleMissed.some(m => m.habitId === e.habitId && m.day === e.day))]
    .sort((a, b) => b.day.localeCompare(a.day));
  const reason = (profile.motivation?.text || '').trim();
  document.getElementById('settle-body').innerHTML =
    (settleHolds.length ? `<div class="summary-total"><div class="amount">${rub(holdsTotal(settleHolds))}</div>
      <div class="label">Удержано из депозита</div></div>` : '') +
    (reason ? `<p class="settle-reason"><span>Ради чего ты начал этот путь</span>${escapeHtml(reason)}</p>` : '') +
    rows.slice(0, 8).map(e => `
    <div class="ledger-row">
      <span class="ledger-icon">${iconOf(e.icon)}</span>
      <div class="ledger-main">
        <div class="ledger-name">${escapeHtml(e.name)}</div>
        <div class="ledger-day">${formatDay(e.day)} · не выполнено</div>
      </div>
      ${e.amount ? `<span class="ledger-amount">−${rub(e.amount)}</span>` : ''}
    </div>`).join('') +
    (rows.length > 8 ? `<p class="hint">И ещё ${rows.length - 8}. Все дни видны в календаре.</p>` : '');
  if (!open) openSheet('settle-overlay');
}

/* ---------- ОБЩИЙ РЕНДЕР ---------- */
function render() {
  window.DisbitPerf?.count('render');
  const screen = document.querySelector('.screen.active')?.id.slice(7) || 'today';
  // Hidden screens are refreshed when entered, so changes never require
  // rebuilding their calendars, charts or profile while the user is elsewhere.
  if (screen === 'today') renderToday();
  else if (screen === 'marathon') renderGoals();
  else if (screen === 'calendar') { renderCalendar(); }
  else if (screen === 'stats') renderStats();
  else if (screen === 'profile') renderProfile();
  else if (screen === 'medals') renderMedalsScreen();
  else if (screen === 'avatar') renderAvatar();
  else if (screen === 'friends') { renderFriends(); }
  syncPathNavigation(screen);
}

/* ---------- БАННЕР НАГРАДЫ ---------- */
function bestCurrentStreak() {
  return habits.length ? Math.max(...habits.map(computeStreak)) : 0;
}
function availableReward() {
  if (!rewards.length) return null;
  const streak = bestCurrentStreak();
  return rewards
    .filter(r => !r.claimed && r.days <= streak)
    .sort((a, b) => b.days - a.days)[0] || null;
}

/* КОНТРАКТ СЦЕНЫ — по нему добавляются остальные фоны (марафон, джунгли,
   заплыв, Луна, гора, Антарктика), чтобы они были одной системой, а не
   набором разных картинок:
   • sky[3] — градиент неба сверху вниз, приглушённый. Сцена НЕ должна спорить
     с акцентным цветом интерфейса: яркий цвет в приложении один — акцент
     действий, а фон марафона живёт на приглушённых тонах.
   • far / mid — два слоя рельефа: дальний темнее и холоднее, ближний светлее.
     Глубина делается контрастом слоёв, а не яркостью.
   • ground — полоса земли на y=104, по ней идёт путник. Всегда самый светлый
     из слоёв рельефа: фигурка должна читаться на нём при любом размере.
   • sun — одно тёплое пятно света (или луна/солнце сцены). Один яркий объект.
   • env — тип рельефа: 'dunes' | 'waves' | 'craters' | 'peaks' | 'jungle' | 'snow'.
     Он задаёт форму двух слоёв и землю; путник всегда идёт по нижней полосе.
   • decor — необязательный небесный слой: 'stars' (Луна), 'snowfall' (метель),
     'canopy' (кроны джунглей). Дёшево и плавно, без тяжёлого blur.
   • gear — экипировка фигурки: 'hat' | 'goggles' | 'helmet' | 'cane' | 'axe' | 'hood'.
   • motion — КАК путник движется (задаёт и путь, и позу):
       'walk'   — идёт по земле слева направо (пустыня, Луна, джунгли);
       'trudge' — идёт согнувшись, тяжело, против метели (Антарктида);
       'swim'   — плывёт по воде к берегу справа, тело горизонтально (океан);
       'climb'  — лезет вертикально вверх по стене к вершине (Эверест).
   • finish — как встречаем финиш:
       'ribbon' — финишная лента/берег (устал, отдышался, радуется);
       'flag'   — водружает флаг на вершине/поверхности (Луна, Эверест) + салют. */
const SCENES = [
  {
    id: 'desert',
    name: 'Пустыня',
    finish: 'ribbon', env: 'dunes', gear: 'hat', motion: 'walk',
    sky: ['#16203A', '#43354F', '#8E6A55'],        // приглушённые сумерки — не режет глаза
    sun: '#D99A57', far: '#33304A', mid: '#4B4057', ground: '#6A5443'
  },
  {
    id: 'ocean',
    name: 'Океан',
    finish: 'shore', env: 'waves', gear: 'goggles', motion: 'swim',
    sky: ['#122A3A', '#1C4A55', '#2E7A74'],        // рассветное море
    // water — вся нижняя часть сцены (по ней плывут), ground — ТОЛЬКО песок справа.
    // Раньше низ был залит песком, и казалось, что пловец ползёт по земле.
    sun: '#8FD6C4', far: '#12414E', mid: '#2A8794', water: '#1C6675', ground: '#D8C79B'
  },
  {
    id: 'moon',
    name: 'Луна',
    finish: 'flag', env: 'craters', gear: 'helmet', decor: 'stars', motion: 'walk',
    sky: ['#05070F', '#0B1024', '#161B36'],        // космос: почти чёрное небо
    sun: '#5C79C4', far: '#2A2E44', mid: '#3A3F5A', ground: '#8A8FA6'  // серый реголит
  },
  {
    id: 'everest',
    name: 'Эверест',
    finish: 'summit', env: 'cliff', gear: 'axe', motion: 'climb', ink: '#2B3550',
    sky: ['#1A2C4A', '#39557E', '#8FB4D6'],        // высокогорное небо
    sun: '#EAD8B0', far: '#4A5F82', mid: '#7089A8', ground: '#E4ECF5'  // снежный гребень
  },
  {
    id: 'jungle',
    name: 'Джунгли',
    finish: 'ribbon', env: 'jungle', gear: 'cane', decor: 'canopy', motion: 'walk',
    noSun: true,                                   // в чаще солнца не видно
    sky: ['#16281C', '#274A30', '#4C7A45'],        // влажная зелень
    sun: '#C7E39A', far: '#22452A', mid: '#31603A', ground: '#5A6B3A'
  },
  {
    id: 'antarctica',
    name: 'Антарктида',
    finish: 'ribbon', env: 'snow', gear: 'hood', decor: 'blizzard', motion: 'trudge', ink: '#2B3550',
    sky: ['#243447', '#3E5A6E', '#7C99A8'],        // блёклая метель
    sun: '#D6E4EC', far: '#5A7385', mid: '#8AA3B0', ground: '#DCE7EC'
  }
];
// путь путника по прогрессу t∈[0,1] → {x,y}: у каждой механики свой маршрут
function walkerPath(sc, t) {
  switch (sc.motion) {
    case 'swim': {
      // плывёт по воде; у самого берега (t>0.82) выходит из воды вверх на песок
      if (t < 0.82) return { x: 136 + (98 / .82) * t, y: 96 };
      const k = (t - 0.82) / 0.18;
      return { x: 234 + 24 * k, y: 96 + k };
    }
    case 'climb': return { x: 232, y: 104 - 42 * t };   // запас над поднятой рукой подробного персонажа
    default:      return { x: 26 + 246 * t, y: 104 };   // идёт по земле (walk/trudge)
  }
}
function sceneOf(g) { return SCENES.find(s => s.id === g?.scene) || SCENES[0]; }

/* Марафон считает ТОЛЬКО свои обещания (g.habitIds), а не все подряд.
   Правило: одно обещание живёт максимум в одном марафоне, в марафоне — до 5 обещаний. */
const MARATHON_MAX_HABITS = 5;

function isMarathon(g) { return g?.steps > 0; }
function marathonHabits(g) {
  const ids = new Set(g?.habitIds || []);
  return habits.filter(h => ids.has(h.id));
}
// обещание занято другим марафоном? (кроме текущего — его обещания свободны для него же)
function habitTakenBy(habitId, exceptGoalId = null) {
  return goals.find(g => isMarathon(g) && !goalFinished(g) && g.id !== exceptGoalId && (g.habitIds || []).includes(habitId));
}
// огонёк марафона: лучшая текущая серия среди его обещаний
function marathonStreak(g) {
  const hs = marathonHabits(g);
  return hs.length ? Math.max(...hs.map(computeStreak)) : 0;
}

// пройдено шагов = выполненные отметки обещаний ЭТОГО марафона с момента старта
const marathonStepsCache = new WeakMap();
function stepsDone(g) {
  const linked = marathonHabits(g);
  const signature = JSON.stringify([authToken, TODAY, g.startedAt, g.closedAt, linked.map(h => [h.id, h.goal, h.history, h.counts])]);
  const cached = marathonStepsCache.get(g);
  if (cached?.signature === signature) return cached.value;
  const value = calculateStepsDone(g);
  marathonStepsCache.set(g, {signature, value});
  return value;
}
function calculateStepsDone(g) {
  const from = g.startedAt || '0000-00-00';
  let n = 0;
  for (const h of marathonHabits(g)) {
    const days = new Set([...Object.keys(h.history || {}), ...Object.keys(h.counts || {})]);
    for (const key of days) {
      if (key >= from && key <= (g.closedAt || TODAY) && doneOn(h, key)) n++;
    }
  }
  return n;
}
// Общее число шагов по всем марафонам для медалей.
function totalSteps() {
  return goals.filter(isMarathon).reduce((s, g) => s + stepsDone(g), 0);
}
// прогресс цели: с путником — авто (из шагов), без него — ручной, как раньше
function routePercent(done, total) {
  if (!(total > 0) || !(done > 0)) return 0;
  return done >= total ? 100 : Math.min(99, Math.round(done / total * 100));
}
function goalPct(g) {
  if (g.steps > 0) {
    return routePercent(stepsDone(g), g.steps);
  }
  return Math.max(0, Math.min(100, g.progress || 0));
}

// фигурка путника: у каждой механики движения СВОЯ поза, а не просто разный
// головной убор. Кости внутри .w-body переиспользуют классы w-arm/w-leg, чтобы
// одна и та же анимация «шага» (класс .walking) знала, как двигать конечности
// для конкретной позы (см. CSS: .pose-walk/.pose-swim/.pose-climb/.pose-trudge).
function walkerFigure(sc) {
  return detailedTraveler(sc);
}

// идёт прямо: пустыня (шляпа), Луна (шлем), джунгли (трость)
function walkFigure(sc, gearForce) {
  return detailedTraveler({ ...sc, motion: 'walk' }, gearForce);
}

// финиш сцены: лента (доплыл/дошёл), флаг (Луна, Эверест) или пьедестал.
// Флаг «водружается» на финише — полотнище разворачивается по классу .finished.
function walkerFinish(sc) {
  // ВСЕ координаты финиша держим в пределах x≤299, y≥16: SVG рисуется с
  // preserveAspectRatio="slice", и на узких мобильных карточках видимая зона
  // по X сужается примерно до [20,300] — всё, что правее, обрезается.
  if (sc.finish === 'summit') {
    // флаг на вершине, куда лезет альпинист (путь climb приходит к x≈232,y≈46)
    return `
      <g class="w-finish w-finish-flag">
        <path class="w-pole" d="M240,48 L240,24" />
        <path class="w-cloth" d="M240,24 L253,28 L240,32 Z" />
      </g>`;
  }
  if (sc.finish === 'flag') {
    return `
      <g class="w-finish w-finish-flag">
        <path class="w-pole" d="M286,104 L286,80" />
        <path class="w-cloth" d="M286,80 L299,84 L286,88 Z" />
      </g>`;
  }
  if (sc.finish === 'shore') {
    // берег — это и есть финиш: флажок на песке правее точки выхода из воды (276,97)
    return `
      <g class="w-finish">
        <path class="w-post" d="M292,104 L292,86" />
        <path class="w-flag" d="M292,86 L299,88.5 L292,91 Z" />
      </g>`;
  }
  return `
    <g class="w-finish">
      <path class="w-post" d="M282,104 L282,78" />
      <path class="w-ribbon" d="M282,84 L298,84" />
      <path class="w-flag" d="M282,78 L292,81 L282,84 Z" />
    </g>`;
}

// рельеф сцены: два слоя (дальний/ближний) + земля, форма зависит от env.
// путник всегда идёт по нижней полосе (земля начинается на y=104).
function walkerTerrain(sc) {
  const { far, mid, ground, env } = sc;
  const groundRect = `<rect y="104" width="320" height="28" fill="${ground}" />`;
  switch (env) {
    case 'waves': {   // океан: вся сцена — ВОДА, песок только справа = берег-финиш
      const water = sc.water || mid;
      return `
        <path fill="${far}" d="M0,92 Q40,86 80,91 T160,91 T240,91 T320,91 L320,132 L0,132 Z"/>
        <rect y="99" width="320" height="33" fill="${water}"/>
        <path fill="${mid}" opacity="0.55" d="M0,107 Q40,101 80,106 T160,106 T240,106 T320,106 L320,132 L0,132 Z"/>
        <!-- берег: только правая часть, к нему и плывёт -->
        <path fill="${ground}" d="M236,132 L236,107 Q274,96 320,101 L320,132 Z"/>
        <g class="w-waves">
          <path d="M22,113 q6,-3 12,0 t12,0"/><path d="M112,119 q6,-3 12,0 t12,0"/>
          <path d="M56,125 q6,-3 12,0 t12,0"/><path d="M166,115 q6,-3 12,0 t12,0"/>
          <path d="M86,105 q6,-3 12,0 t12,0"/><path d="M188,127 q6,-3 12,0 t12,0"/>
        </g>`;
    }
    case 'craters':    // Луна: серый реголит + кратеры-эллипсы
      return `
        <path fill="${far}" d="M0,98 Q80,90 160,97 Q240,104 320,96 L320,132 L0,132 Z"/>
        <path fill="${mid}" d="M0,106 Q80,100 160,105 Q240,110 320,104 L320,132 L0,132 Z"/>
        ${groundRect}
        <g fill="rgba(0,0,0,0.16)">
          <ellipse cx="64" cy="118" rx="13" ry="3.6"/><ellipse cx="150" cy="124" rx="9" ry="2.6"/>
          <ellipse cx="214" cy="115" rx="15" ry="4"/><ellipse cx="108" cy="112" rx="6" ry="2"/>
        </g>`;
    case 'cliff':      // Эверест: ОГРОМНЫЙ массив во всю карточку, лезут по его стене
      return `
        ${groundRect}
        <!-- дальний хребет: крупные пики на всю ширину -->
        <path fill="${far}" d="M0,132 L0,84 L38,34 L76,80 L118,26 L166,84 L206,44 L258,86 L300,30 L320,64 L320,132 Z"/>
        <!-- главная гора: вершина (232,44), склоны уходят за края карточки -->
        <path fill="${mid}" d="M40,132 L104,92 L162,58 L200,34 L232,20 L268,48 L300,84 L320,104 L320,132 Z"/>
        <!-- ледяная вертикаль — маршрут восхождения (x≈232), светлее массива -->
        <path fill="rgba(255,255,255,0.16)" d="M212,132 L212,50 L232,26 L252,52 L252,132 Z"/>
        <g stroke="rgba(255,255,255,0.28)" stroke-width="1" fill="none">
          <path d="M222,126 L225,96 L221,64"/><path d="M243,128 L240,98 L245,66"/>
        </g>`;
    case 'jungle':     // джунгли: густая чаща — стволы, кроны, листья, лианы, без пустот
      return `
        <path fill="${far}" d="M0,86 Q50,68 100,84 Q160,100 220,82 Q280,66 320,84 L320,132 L0,132 Z"/>
        <path fill="${mid}" d="M0,104 Q60,92 120,102 Q190,112 250,98 Q290,90 320,100 L320,132 L0,132 Z"/>
        ${groundRect}
        <!-- дальний ярус крон: закрывает верх, чтобы не было пустого неба -->
        <g fill="${far}" opacity="0.95">
          <ellipse cx="20" cy="26" rx="42" ry="22"/><ellipse cx="96" cy="14" rx="46" ry="20"/>
          <ellipse cx="176" cy="22" rx="44" ry="21"/><ellipse cx="252" cy="12" rx="42" ry="19"/>
          <ellipse cx="312" cy="26" rx="40" ry="22"/>
        </g>
        <!-- стволы деревьев: слева, справа и в глубине -->
        <g stroke="${mid}" stroke-width="5" stroke-linecap="round" fill="none">
          <path d="M24,104 L22,46"/><path d="M304,104 L306,44"/><path d="M62,104 L60,66"/>
          <path d="M268,104 L270,62"/><path d="M124,102 L123,74"/><path d="M196,102 L197,72"/>
        </g>
        <!-- кроны на стволах и крупные листья у земли -->
        <g fill="${mid}">
          <ellipse cx="22" cy="46" rx="24" ry="14"/><ellipse cx="306" cy="44" rx="26" ry="15"/>
          <ellipse cx="60" cy="64" rx="17" ry="10"/><ellipse cx="270" cy="60" rx="18" ry="10"/>
          <ellipse cx="123" cy="72" rx="14" ry="8"/><ellipse cx="197" cy="70" rx="15" ry="8"/>
          <path d="M12,104 q-9,-17 4,-28 q8,13 -4,28 Z"/>
          <path d="M294,104 q11,-19 -3,-30 q-10,13 3,30 Z"/>
          <path d="M84,104 q-8,-14 3,-23 q7,11 -3,23 Z"/>
          <path d="M232,104 q9,-15 -3,-24 q-8,11 3,24 Z"/>
        </g>
        <!-- свисающие лианы по всей ширине -->
        <g stroke="${sc.sun}" stroke-width="1.4" fill="none" opacity="0.55" class="w-lianas">
          <path d="M44,0 q5,22 -2,42"/><path d="M96,0 q4,24 -2,46"/><path d="M148,0 q-4,26 3,50"/>
          <path d="M210,0 q4,20 -3,40"/><path d="M258,0 q-3,24 4,44"/><path d="M292,0 q4,18 -2,36"/>
        </g>`;
    case 'snow':       // Антарктида: пологие снежные наносы
      return `
        <path fill="${far}" d="M0,100 Q80,92 160,99 Q240,106 320,98 L320,132 L0,132 Z"/>
        <path fill="${mid}" d="M0,108 Q80,102 160,107 Q240,112 320,106 L320,132 L0,132 Z"/>
        ${groundRect}`;
    default:           // dunes — пустыня
      return `
        <path fill="${far}" d="M0,92 Q46,74 92,90 Q140,104 190,86 Q244,68 320,88 L320,132 L0,132 Z"/>
        <path fill="${mid}" d="M0,106 Q60,92 118,104 Q182,116 240,100 Q286,88 320,102 L320,132 L0,132 Z"/>
        ${groundRect}`;
  }
}

// небо сцены: диск света + необязательный декор (звёзды/метель/кроны)
function walkerSky(sc) {
  // в густой чаще солнца не видно — сцена может его отключить
  const disc = sc.noSun ? '' : `<circle class="w-sun" cx="246" cy="60" r="13" fill="${sc.sun}"/>`;
  let decor = '';
  if (sc.decor === 'stars') {
    decor = `<g class="w-stars" fill="#DCE6FF">
      <circle cx="40" cy="26" r="1"/><circle cx="88" cy="48" r="1.3"/><circle cx="150" cy="22" r="1"/>
      <circle cx="200" cy="42" r="1.1"/><circle cx="284" cy="30" r="1.2"/><circle cx="120" cy="58" r="1"/>
      <circle cx="256" cy="18" r="1"/></g>`;
  } else if (sc.decor === 'snowfall') {
    decor = `<g class="w-snow" fill="rgba(255,255,255,0.72)">
      <circle cx="30" cy="18" r="1.5"/><circle cx="92" cy="10" r="1.2"/><circle cx="152" cy="24" r="1.6"/>
      <circle cx="212" cy="14" r="1.3"/><circle cx="270" cy="22" r="1.5"/><circle cx="118" cy="40" r="1.2"/>
      <circle cx="238" cy="46" r="1.4"/></g>`;
  } else if (sc.decor === 'canopy') {
    decor = `<path class="w-canopy" fill="${sc.far}"
      d="M0,0 h320 v10 q-16,11 -32,0 q-16,-11 -32,0 q-16,11 -32,0 q-16,-11 -32,0
         q-16,11 -32,0 q-16,-11 -32,0 q-16,11 -32,0 q-16,-11 -32,0 q-16,11 -32,0 q-16,-11 -32,0 Z"/>`;
  } else if (sc.decor === 'blizzard') {
    // метель: много косого снега + штрихи ветра, снег летит через всю сцену
    decor = `
      <g class="w-blizz-wind" stroke="rgba(255,255,255,0.28)" stroke-width="1.4" fill="none" stroke-linecap="round">
        <path d="M40,40 h34"/><path d="M120,64 h44"/><path d="M210,34 h38"/><path d="M170,86 h40"/><path d="M70,100 h30"/>
      </g>
      <g class="w-blizz" fill="rgba(255,255,255,0.85)">
        <circle cx="30" cy="16" r="1.5"/><circle cx="90" cy="8" r="1.3"/><circle cx="150" cy="20" r="1.6"/>
        <circle cx="210" cy="12" r="1.4"/><circle cx="266" cy="18" r="1.5"/><circle cx="60" cy="40" r="1.3"/>
        <circle cx="120" cy="34" r="1.5"/><circle cx="190" cy="46" r="1.4"/><circle cx="250" cy="50" r="1.5"/>
        <circle cx="24" cy="70" r="1.4"/><circle cx="160" cy="72" r="1.3"/><circle cx="288" cy="78" r="1.5"/>
      </g>`;
  }
  return disc + decor;
}

// передний план — рисуется ПОВЕРХ путника. Для Антарктиды это пелена метели
// и ближний снег: человека должно быть еле видно сквозь пургу.
function walkerForeground(sc) {
  if (sc.decor !== 'blizzard') return '';
  return `
    <rect class="w-haze" width="320" height="132" fill="rgba(222,236,244,0.34)"/>
    <g class="w-blizz w-blizz-front" fill="rgba(255,255,255,0.95)">
      <circle cx="18" cy="30" r="2"/><circle cx="74" cy="14" r="1.8"/><circle cx="132" cy="36" r="2.1"/>
      <circle cx="188" cy="18" r="1.9"/><circle cx="244" cy="34" r="2"/><circle cx="298" cy="20" r="1.8"/>
      <circle cx="46" cy="62" r="2.1"/><circle cx="104" cy="78" r="1.9"/><circle cx="162" cy="60" r="2"/>
      <circle cx="220" cy="82" r="2.1"/><circle cx="276" cy="66" r="1.9"/><circle cx="10" cy="96" r="2"/>
      <circle cx="140" cy="104" r="2.1"/><circle cx="256" cy="100" r="1.9"/>
    </g>`;
}

// сцену строим ОДИН раз и дальше только двигаем путника: если пересоздавать
// разметку на каждый render(), CSS-transition не с чего анимировать — фигурка
// будет телепортироваться вместо шага
function walkerSceneHtml(g, sc) {
  return `
    <section class="walker-card" data-goal="${escapeHtml(g.id)}" data-scene="${sc.id}" data-gear="${gearOf(sc)}" style="--w-ink:${sc.ink || '#F3EDE4'}">
      <header class="w-head">
        <h3 class="w-goal"></h3>
        <span class="w-flame"></span>${goalMenuHtml(g)}
      </header>

      <svg class="w-scene" viewBox="0 0 320 132" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
        <defs>
          <linearGradient id="w-sky" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stop-color="${sc.sky[0]}"/>
            <stop offset="0.55" stop-color="${sc.sky[1]}"/>
            <stop offset="1" stop-color="${sc.sky[2]}"/>
          </linearGradient>
        </defs>

        <rect width="320" height="132" fill="url(#w-sky)"/>
        ${walkerSky(sc)}
        ${walkerTerrain(sc)}

        ${walkerFinish(sc)}
        <g class="w-walker${sc.motion === 'swim' ? ' w-swimmer' : ''}"><g class="journey-figure">${walkerFigure(sc)}</g></g>
        ${sc.motion === 'swim'
          ? `<g transform="translate(276,97)"><g class="w-arrived">${walkFigure(sc)}</g></g>`
          : ''}
        ${walkerForeground(sc)}

        <g class="w-confetti">
          <circle cx="262" cy="60" r="2"/><circle cx="278" cy="52" r="2"/>
          <circle cx="294" cy="62" r="2"/><circle cx="270" cy="46" r="1.6"/>
        </g>
      </svg>

      <div class="w-foot">
        <div class="w-bar"><div class="w-fill"></div></div>
        <div class="w-sub">
          <span class="w-steps"></span>
          <span class="w-left"></span>
        </div>
      </div>
    </section>`;
}

let proofGateActive = false, proofGateResolve = null;
/* Чем подтверждено выполнение: 'sent' (фото отправлено), 'skipped' (без фото),
   'kept' (подтверждение за сегодня уже есть) или '' (вернулись без отметки). */
async function requireCompletionProof(h) {
  if (proofGateActive) return '';
  if (!API || !authToken) { toast('Для этого обещания нужен аккаунт и интернет'); return ''; }
  proofGateActive = true;
  try {
    const quota = await apiCallStrict('GET', '/proofs/quota?habitId=' + encodeURIComponent(h.id));
    if (quota.error) { toast(quota.error); return ''; }
    if (quota.today !== TODAY || !isEditableDay(TODAY)) { toast('День сменился. Обнови приложение перед отметкой.'); return ''; }
    if (quota.satisfied) return 'kept';
    return await new Promise(resolve => { proofGateResolve = resolve; openProofBanner(h, quota); });
  } finally { proofGateActive = false; }
}

function renderWalker() {
  const box = document.getElementById('walker');
  const routes = [activeJourney()].filter(Boolean);
  const ids = new Set(routes.map(g => g.id));
  const goalIndices = new Map();
  goals.forEach((g,i)=>{ if(isMarathon(g)) goalIndices.set(g.id,i); });
  const slots = new Map();
  [...box.children].forEach(node => {
    if (!goalIndices.has(node.dataset.route)) {
      const card = node.querySelector('.walker-card');
      if(card) { walkerObserver?.unobserve(card); clearTimeout(walkerWalkTimers.get(card)); }
      node.remove();
    } else {
      slots.set(node.dataset.route,node);
      node.hidden = !ids.has(node.dataset.route);
    }
  });
  box.hidden = !routes.length;
  routes.forEach((g, index) => {
    let slot = slots.get(g.id);
    if (!slot) { slot = document.createElement('div'); slot.dataset.route = g.id; box.append(slot); }
    renderWalkerCard(g, slot, goalIndices.get(g.id));
  });
}

const walkerWalkTimers = new WeakMap();
function renderWalkerCard(g, box, index) {

  const sc = sceneOf(g);
  const total = g.steps;
  const done = Math.min(stepsDone(g), total);
  const finished = done >= total;

  // сцена пересобирается, только если сменилась цель, фон ИЛИ снаряжение:
  // экипировка нарисована прямо в фигурке, без неё в проверке путник оставался
  // бы в старой шляпе до смены сцены
  let card = box.querySelector('.walker-card');
  const stale = !card || card.dataset.goal !== g.id || card.dataset.scene !== sc.id
             || card.dataset.gear !== gearOf(sc) || card.dataset.index !== String(index);
  if (stale) {
    if(card) walkerObserver?.unobserve(card);
    box.innerHTML = walkerSceneHtml(g, sc).replaceAll('w-sky', `dashboard-sky-${index}`);
    card = box.querySelector('.walker-card');
    card.dataset.index = String(index);
  }
  box.hidden = false;

  // путь зависит от механики сцены: идёт по земле, плывёт по воде или лезет вверх.
  // Все траектории держим в видимой зоне [20,300] по X (slice-кроп на мобиле).
  const pos = walkerPath(sc, done / total);
  const man = card.querySelector('.w-walker');
  const prevX = Number(card.dataset.x), prevY = Number(card.dataset.y);
  const moved = !stale && Number.isFinite(prevX) &&
    (Math.abs(pos.x - prevX) > 0.5 || Math.abs(pos.y - prevY) > 0.5);

  // путник движется/анимируется ТОЛЬКО когда пользователь на него смотрит.
  // виден и был шаг → скользит с анимацией ходьбы; не виден → позиция ставится
  // мгновенно (без скольжения за кадром) и без переставления ног.
  ensureWalkerObserver(card);
  const visible = card.classList.contains('w-onscreen');
  card.dataset.x = String(pos.x);
  card.dataset.y = String(pos.y);
  if (moved && visible) {
    man.style.transition = '';                         // из CSS (плавно)
    man.style.transform = `translate(${pos.x}px, ${pos.y}px)`;
  } else {
    man.style.transition = 'none';                     // мгновенно, без анимации за кадром
    man.style.transform = `translate(${pos.x}px, ${pos.y}px)`;
  }
  card.classList.toggle('finished', finished);
  card.setAttribute('aria-label',
    `Путь к цели: ${g.name}, ${done} из ${total} ${plural(total,"шаг","шага","шагов")}${finished ? ', дошёл' : ''}`);

  // 01 заголовок — максимальный приоритет, 03 цифры под сценой — тише
  // Reuse text nodes and the progress already computed for the route.
  const label = (selector, value) => {
    const node = card.querySelector(selector);
    if (node.textContent !== value) node.textContent = value;
  };
  label('.w-goal', g.name);
  label('.w-steps', stepsText(g));
  label('.w-left', finished ? 'Финиш' : g.deadline ? deadlineText(g) : `Осталось ${total - done}`);
  const progress = routePercent(done, total);
  card.querySelector('.w-fill').style.transform = `scaleX(${progress / 100})`;

  // огонёк: серия горит — рвать жалко
  const streak = marathonStreak(g);
  const flame = card.querySelector('.w-flame');
  flame.classList.toggle('cold', streak === 0);
  if (!flame.firstElementChild) flame.innerHTML = `${icon('i-flame', 'ic ic-s')}<b></b>`;
  label('.w-flame b', String(streak));

  // ноги переставляются только если путник виден и реально шагнул
  if (moved && visible) {
    card.classList.add('walking');
    clearTimeout(walkerWalkTimers.get(card));
    walkerWalkTimers.set(card, setTimeout(() => card.classList.remove('walking'), 700));
  }

  if (finished && !g.doneShown) celebrateFinishedGoal();
}

// следим, виден ли путник на экране; когда не виден — все его анимации на паузе
// (см. CSS .walker-card:not(.w-onscreen)). Так он «двигается только когда смотрят».
let walkerObserver = null;
function ensureWalkerObserver(card) {
  if (card.dataset.observed) return;
  card.dataset.observed = '1';
  if (!('IntersectionObserver' in window)) { card.classList.add('w-onscreen'); return; }
  if (!walkerObserver) {
    walkerObserver = new IntersectionObserver(entries => {
      for (const e of entries) e.target.classList.toggle('w-onscreen', e.isIntersecting);
    }, { threshold: 0.35 });
  }
  walkerObserver.observe(card);
}

/* ---------- ЭКРАН «СЕГОДНЯ» ---------- */
function renderWeek() {
  const now = new Date();
  const monday = addDays(now, -dayIdx(now));

  const box = document.getElementById('week-strip');
  const week = [];
  for (let i = 0; i < 7; i++) {
    const d = addDays(monday, i);
    const key = dateKey(d);
    const isToday = key === TODAY;
    const isFuture = key > TODAY;

    let dotCls = '';
    if (!isFuture) {
      const sched = habits.filter(h => h.createdAt <= key && isScheduledOn(h, d));
      if (sched.length) {
        const done = sched.filter(h => doneOn(h, key)).length;
        // «пропуск» — только если день был кому-то обязателен (см. isRequiredOn)
        const missed = sched.some(h => isRequiredOn(h, d));
        dotCls = done === sched.length ? 'full' : (done > 0 ? 'half' : (isToday || !missed ? '' : 'miss'));
      }
    }

    // Keep focus and click handlers while this calendar cell is unchanged.
    const stamp = [key, isToday, isFuture, dotCls].join('|');
    const previous = box.children[i];
    if (previous?.dataset.weekCell === stamp) {
      week.push(previous);
      continue;
    }
    const el = document.createElement('button');
    el.dataset.weekCell = stamp;
    el.type = 'button';
    el.className = 'day' + (isToday ? ' today' : '');
    el.disabled = isFuture;
    el.setAttribute('aria-label', formatDay(key));
    // светящийся кружок сверху (галочка если выполнено), название дня снизу
    el.innerHTML = `<i class="ddot ${dotCls}"></i>
      <span class="dname">${DAY_NAMES[i]}</span>
      <span class="dnum">${d.getDate()}</span>`;
    el.addEventListener('click', () => openDaySheet(key));
    week.push(el);
  }
  week.forEach((cell, index) => {
    const old = box.children[index];
    if (!old) box.append(cell);
    else if (old !== cell) old.replaceWith(cell);
  });
}

/* ---------- ЗАКРЕПЛЕНИЕ ----------
   Порт PinnedList: закреплённые уезжают в свою секцию наверх. В оригинале
   плавный переезд делает layoutId из motion/react; здесь то же самое даёт
   техника FLIP — запоминаем позиции ДО перерисовки, после неё сдвигаем
   карточку обратно трансформом и отпускаем в ноль. */
function flipHabits(mutate) {
  const before = new Map();
  document.querySelectorAll('#screen-today .habit[data-hid]').forEach(c =>
    before.set(c.dataset.hid, c.getBoundingClientRect()));

  mutate();

  document.querySelectorAll('#screen-today .habit[data-hid]').forEach(c => {
    const b = before.get(c.dataset.hid);
    if (!b) return;
    const a = c.getBoundingClientRect();
    const dx = b.left - a.left, dy = b.top - a.top;
    if (!dx && !dy) return;
    c.style.animation = 'none';                 // гасим fadeUp, иначе спорит с переездом
    c.style.transition = 'none';
    c.style.transform = `translate(${dx}px, ${dy}px)`;
    requestAnimationFrame(() => {
      c.style.transition = 'transform 420ms cubic-bezier(0.22, 1, 0.36, 1)';
      c.style.transform = '';
      setTimeout(() => { c.style.transition = ''; c.style.animation = ''; }, 440);
    });
  });
}

function togglePin(id) {
  const h = habits.find(x => x.id === id);
  if (!h) return;
  flipHabits(() => {
    h.pinned = !h.pinned;
    save();
    apiCall('PUT', `/habits/${h.id}`, h);
    render();
  });
}

/* ---------- ЭКРАН «КАЛЕНДАРЬ» ---------- */
function dayState(d) {
  const key = dateKey(d);
  const sched = habits.filter(h => h.createdAt <= key && isScheduledOn(h, d));
  if (!sched.length) return 'off';
  const done = sched.filter(h => doneOn(h, key)).length;
  if (done === sched.length) return 'done';
  if (done > 0) return 'part';
  // провал засчитываем, только если день был обязателен хоть для одного обещания
  const wasRequired = sched.some(h => isRequiredOn(h, d));
  return (key < TODAY && wasRequired) ? 'fail' : 'plain';
}

function renderCalendar() {
  if (!calCursor) {
    const now = new Date();
    calCursor = { y: now.getFullYear(), m: now.getMonth() };
  }
  const { y, m } = calCursor;
  const first = new Date(y, m, 1);
  const daysInMonth = new Date(y, m + 1, 0).getDate();

  document.getElementById('cal-title').textContent =
    first.toLocaleDateString('ru-RU', { month: 'long', year: 'numeric' }).replace(' г.', '');

  const now = new Date();
  const isCurrentMonth = y === now.getFullYear() && m === now.getMonth();
  document.getElementById('cal-today-btn').hidden = isCurrentMonth;

  const grid = document.getElementById('cal-grid');
  grid.innerHTML = '';

  for (let i = 0; i < dayIdx(first); i++) {
    const ghost = document.createElement('div');
    ghost.className = 'cal-cell ghost';
    grid.appendChild(ghost);
  }

  for (let day = 1; day <= daysInMonth; day++) {
    const d = new Date(y, m, day);
    const key = dateKey(d);
    const isFuture = key > TODAY;
    const state = calendarStatus(d);

    const cell = document.createElement('button');
    cell.type = 'button';
    cell.className = `cal-cell ${state}` + (key === TODAY ? ' today' : '');
    cell.disabled = isFuture;
    cell.setAttribute('aria-label', calendarDayDescription(key));
    cell.dataset.day = key;
    if (key === TODAY) cell.setAttribute('aria-current', 'date');
    cell.setAttribute('aria-pressed', String(key === daySheetKey));
    cell.innerHTML = `<span class="cnum">${day}</span><span class="cal-status-mark" aria-hidden="true">${({done:'✓',min:'м',skip:'Ⅱ',part:'•',fail:'×',off:'·'})[state] || ''}</span>`;
    if (!isFuture) cell.addEventListener('click', () => openDaySheet(key));
    grid.appendChild(cell);
  }

  renderCalMonthStats(y, m, daysInMonth);
}

function renderCalMonthStats(y, m, daysInMonth) {
  let doneCount = 0, failCount = 0;
  for (let day = 1; day <= daysInMonth; day++) {
    const d = new Date(y, m, day);
    const key = dateKey(d);
    if (key > TODAY) break;
    habits.forEach(h => {
      if (h.createdAt > key || !isScheduledOn(h, d)) return;
      if (doneOn(h, key)) doneCount++;
      else if (key < TODAY && !isSkipOn(h,key) && isRequiredOn(h, d)) failCount++;
    });
  }
  const prefix = `${y}-${String(m + 1).padStart(2, '0')}-`;
  const lost = ledger
    .filter(e => e.day.startsWith(prefix))
    .reduce((s, e) => s + e.amount, 0);

  document.getElementById('cal-month-stats').innerHTML = `
    <div class="cal-stats-row">
      <div class="cal-stat good"><b>${doneCount}</b><span>выполнено</span></div>
      <div class="cal-stat bad"><b>${failCount}</b><span>пропусков</span></div>
      <div class="cal-stat gold"><b>${rub(lost)}</b><span>удержано</span></div>
    </div>`;
}

function shiftMonth(delta) {
  const d = new Date(calCursor.y, calCursor.m + delta, 1);
  calCursor = { y: d.getFullYear(), m: d.getMonth() };
  renderCalendar();
}

/* История доступна только для просмотра. Дату проверяем заново на каждом
   действии, чтобы открытая ночью вкладка не могла изменить вчерашний день. */
function isEditableDay(key) {
  return key === dateKey(new Date());
}

function openDaySheet(key) {
  daySheetKey = key;
  renderCalendar();
  if(document.getElementById('screen-calendar').classList.contains('active')) {
    document.querySelector(`#cal-grid [data-day="${key}"]`)?.focus({preventScroll:true});
  }
  document.getElementById('day-title').textContent = formatDay(key);
  renderDaySheet();
  openSheet('day-overlay');
}

function renderDaySheet() {
  const key = daySheetKey;
  const d = keyToDate(key);
  const body = document.getElementById('day-body');
  const scheduled = habits.filter(h => h.createdAt <= key && isScheduledOn(h, d));
  const editable = isEditableDay(key);

  let html = `<p class="day-summary">${escapeHtml(calendarDayDescription(key))}</p>`;
  if (!scheduled.length) html += `<p class="hint day-empty">На этот день ничего не запланировано.</p>`;
  html += scheduled.map(h => {
    const done = doneOn(h, key), min = isMinOn(h, key), skip = isSkipOn(h, key);
    const count = h.goal.type === 'count' ? ` · ${editable ? shownCount(h) : h.counts?.[key] || 0} из ${h.goal.target}` : '';
    const text = (skip ? 'пропуск, серия сохранена' : min ? 'минимум, серия сохранена' : done ? 'выполнено' : 'не выполнено') + count;
    const error = editable && habitMarkErrors.get(h.id);
    // Прошлый день закрыт: показываем результат, менять его нечем.
    const control = editable && !h.archived ? markControl(h)
      : `<span class="day-mark ${skip || min ? 'skip' : done ? 'ok' : ''}" aria-hidden="true">${skip ? icon('i-pause') : done ? icon('i-check') : '—'}</span>`;
    return `<div class="day-habit-row${done ? ' done' : ''}" style="--habit-color:${safeColor(h.color)}">
      <div class="habit-icon">${iconOf(h.icon)}</div>
      <div class="ledger-main"><div class="ledger-name">${escapeHtml(h.name)}</div><div class="ledger-day">${escapeHtml(text)}</div></div>
      ${control}${editable && !h.archived ? minimumButton(h) : ''}
      ${error ? `<p class="habit-error" role="alert">${escapeHtml(error)} Нажми отметку, чтобы повторить.</p>` : ''}
    </div>`;
  }).join('');

  const charges = ledger.filter(e => e.day === key);
  if (charges.length) {
    html += `<p class="field-label">Удержано из депозита</p>`;
    html += charges.map(e => `
      <div class="ledger-row">
        <span class="ledger-icon">${iconOf(e.icon)}</span>
        <div class="ledger-main"><div class="ledger-name">${escapeHtml(e.name || '')}</div></div>
        <span class="ledger-amount">−${rub(e.amount)}</span>
      </div>`).join('');
  }

  if (scheduled.length && !editable) {
    html += `<p class="hint">Этот день закрыт, изменить его нельзя.</p>`;
  }

  body.innerHTML = html;
}

/* ---------- ЭКРАН «СТАТИСТИКА» ---------- */

// доля выполнения за неделю, начинающуюся с monday (только прошедшие дни)
function weekCompletion(monday) {
  let sched = 0, done = 0;
  for (let i = 0; i < 7; i++) {
    const d = addDays(monday, i);
    const key = dateKey(d);
    if (key > TODAY) break;
    habits.forEach(h => {
      if (h.createdAt > key || !isScheduledOn(h, d)) return;
      sched++;
      if (doneOn(h, key)) done++;
    });
  }
  return sched ? Math.round((done / sched) * 100) : null;
}

function renderWeekChart() {
  const now = new Date();
  const monday = addDays(now, -dayIdx(now));
  const lastMonday = addDays(monday, -7);

  const thisPct = weekCompletion(monday);
  const lastPct = weekCompletion(lastMonday);

  document.getElementById('wc-pct').textContent = thisPct === null ? 'Нет плана' : thisPct + '%';
  const deltaEl = document.getElementById('wc-delta');
  if (thisPct !== null && lastPct !== null) {
    const diff = thisPct - lastPct;
    deltaEl.textContent = diff > 0 ? `+${diff}% к прошлой неделе` : diff < 0 ? `${diff}% к прошлой неделе` : 'На уровне прошлой недели';
    deltaEl.className = 'wc-delta ' + (diff > 0 ? 'up' : diff < 0 ? 'downish' : 'neutral');
  } else {
    deltaEl.textContent = '';
    deltaEl.className = 'wc-delta neutral';
  }

  // бары по дням недели
  const W = 320, H = 132, top = 16, lblH = 18;
  const barW = 26, gap = (W - 7 * barW) / 8;
  let bars = '';
  const weekText = [];
  for (let i = 0; i < 7; i++) {
    const d = addDays(monday, i);
    const key = dateKey(d);
    const x = gap + i * (barW + gap);
    const isFuture = key > TODAY;
    const isToday = key === TODAY;

    let pct = 0, dayDone = 0, dayTotal = 0;
    if (!isFuture) {
      let sched = 0, done = 0;
      habits.forEach(h => {
        if (h.createdAt > key || !isScheduledOn(h, d)) return;
        sched++;
        if (doneOn(h, key)) done++;
      });
      dayDone = done; dayTotal = sched;
      pct = sched ? done / sched : 0;
    }
    weekText.push(`${DAY_NAMES[i]}: ${isFuture ? 'ещё впереди' : dayTotal ? `${dayDone} из ${dayTotal}` : 'нет плана'}`);
    const maxH = H - top - lblH;
    const bh = Math.max(4, Math.round(maxH * pct));
    const y = top + (maxH - bh);

    bars += `<rect class="bar-bg" x="${x}" y="${top}" width="${barW}" height="${maxH}" rx="6"/>`;
    if (!isFuture && pct > 0) {
      bars += `<rect class="bar-fill ${isToday ? '' : 'muted'}" x="${x}" y="${y}" width="${barW}" height="${bh}" rx="6"/>`;
    }
    if (!isFuture && dayTotal) bars += `<text class="bar-num" x="${x + barW / 2}" y="${Math.max(top + 11, y - 4)}">${dayDone}/${dayTotal}</text>`;
    bars += `<text class="bar-lbl ${isToday ? 'today' : ''}" x="${x + barW / 2}" y="${H - 3}">${DAY_NAMES[i]}</text>`;
  }
  document.getElementById('week-chart-box').innerHTML =
    `<svg class="week-chart" viewBox="0 0 ${W} ${H}" role="img"
       aria-label="${escapeHtml(weekText.join('; '))}">${bars}</svg>`;
}

function renderStats() {
  const curStreak = bestCurrentStreak();
  const bestStreak = habits.length ? Math.max(...habits.map(computeBestStreak)) : 0;
  const totalDone = habits.reduce(
    (s, h) => s + Object.keys(h.history).filter(k => doneOn(h, k)).length, 0);

  document.getElementById('st-current-streak').textContent = curStreak;
  document.getElementById('st-best-streak').textContent = bestStreak;
  document.getElementById('st-total-done').textContent = totalDone;
  const held = holdsTotal(ledger);
  document.getElementById('st-lost').textContent = rub(held);
  document.getElementById('st-lost').closest('.stat-card').hidden = !held && !habits.some(activeMoneyTerms);

  renderWeekChart();
  renderHmChips();
  renderHeatmap();
  renderStreakList();
  renderLedger();
}

function renderHmChips() {
  if (hmFilter !== 'all' && !habits.some(h=>h.id===hmFilter)) hmFilter='all';
  const box = document.getElementById('hm-chips');
  box.innerHTML = '';
  const mk = (id, label) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'chip' + (hmFilter === id ? ' active' : '');
    b.textContent = label;
    b.setAttribute('aria-pressed', String(hmFilter === id));
    b.addEventListener('click', () => {
      hmFilter = id;
      renderHmChips();
      renderHeatmap();
      [...box.querySelectorAll('button')].find(b=>b.getAttribute('aria-pressed')==='true')?.focus({preventScroll:true});
    });
    box.appendChild(b);
  };
  mk('all', 'Все');
  habits.forEach(h => mk(h.id, h.name));
  if (hmFilter !== 'all' && !habits.find(h => h.id === hmFilter)) hmFilter = 'all';
}

function hmLevel(d) {
  const key = dateKey(d);
  if (key > TODAY) return 'future';

  const pool = hmFilter === 'all' ? habits : habits.filter(h => h.id === hmFilter);
  const sched = pool.filter(h => h.createdAt <= key && isScheduledOn(h, d));
  if (!sched.length) return 'off';

  const done = sched.filter(h => doneOn(h, key)).length;
  const ratio = done / sched.length;

  if (ratio === 0) return key === TODAY || !sched.some(h=>!isSkipOn(h,key) && isRequiredOn(h,d)) ? 'l0' : 'fail';
  if (ratio === 1) return 'l3';
  return ratio >= 0.5 ? 'l2' : 'l1';
}

function renderHeatmap() {
  const box = document.getElementById('heatmap');
  box.innerHTML = '';
  document.getElementById('hm-weeks-label').textContent = `последние ${HEATMAP_WEEKS} недель`;

  const now = new Date();
  const thisMonday = addDays(now, -dayIdx(now));

  for (let w = HEATMAP_WEEKS - 1; w >= 0; w--) {
    const col = document.createElement('div');
    col.className = 'hm-col';
    const monday = addDays(thisMonday, -7 * w);
    for (let i = 0; i < 7; i++) {
      const d = addDays(monday, i);
      const cell = document.createElement('i');
      cell.className = 'hm-cell ' + hmLevel(d);
      cell.title = formatDay(dateKey(d));
      cell.setAttribute('aria-hidden','true');
      col.appendChild(cell);
    }
    box.appendChild(col);
  }
  renderStatsText();
}

function renderStreakList() {
  const box = document.getElementById('streak-list');
  if (!habits.length) {
    box.innerHTML = `<p class="hint">Серии появятся с первым обещанием.</p>`;
    return;
  }
  const rows = habits
    .map(h => ({ h, cur: computeStreak(h), best: computeBestStreak(h) }))
    .sort((a, b) => b.cur - a.cur);

  box.innerHTML = rows.map(({ h, cur, best }) => `
    <div class="ledger-row">
      <span class="ledger-icon">${iconOf(h.icon)}</span>
      <div class="ledger-main">
        <div class="ledger-name">${escapeHtml(h.name)}</div>
        <div class="ledger-day">рекорд ${best}</div>
      </div>
      <span class="streak-big ${cur ? '' : 'zero'}">${icon('i-flame')}${cur}</span>
    </div>`).join('');
}

function renderLedger() {
  const box = document.getElementById('ledger-list');
  box.closest('section').hidden = !ledger.length;
  box.innerHTML = ledger.slice(-30).reverse().map(e => `
    <div class="ledger-row">
      <span class="ledger-icon">${iconOf(e.icon)}</span>
      <div class="ledger-main">
        <div class="ledger-name">${escapeHtml(e.name)}</div>
        <div class="ledger-day">${formatDay(e.day)}</div>
      </div>
      <span class="ledger-amount">−${rub(e.amount)}</span>
    </div>`).join('');
}

/* ---------- ЭКРАН «ПРОФИЛЬ» ---------- */
function avatarHtml(p) {
  if (p.photo) return `<img src="${escapeHtml(p.photo)}" alt="" />`;
  if (p.mark?.startsWith('face:')) return disbitFaceHtml(p.mark.slice(5));
  if (p.mark === 'traveler') return travelerPortrait();
  if (p.mark) return `<img class="mark" src="${markSrc(p.mark)}" alt="" />`;   // вписывается, а не обрезается
  if (p.emoji) return escapeHtml(p.emoji);
  const name = (p.name || '').trim();
  return name ? escapeHtml(name[0]) : travelerPortrait();
}
function applyAvatar(el, p) {
  el.classList.toggle('emoji', !p.photo && !p.mark && !!p.emoji);
  // выбранный цвет — фон и под эмодзи, и под монограммой (раньше для эмодзи
  // ставилась пустая строка, и побеждал серый фон из класса .avatar.emoji).
  // У фото и знака свой фон — подложка не нужна.
  el.style.background = (p.photo || p.mark) ? 'transparent' : (p.color || COLORS[0]);
  el.innerHTML = avatarHtml(p);
}

/* ---------- ДЕПОЗИТ ----------
   Деньги на кону лежат заранее; при пропуске сервер списывает их отсюда.
   Суммы с сервера приходят в КОПЕЙКАХ — на экран переводим в рубли. */
let wallet = null;

// «50 ₽», «311,40 ₽»: копейки либо не пишем, либо пишем обе цифры. Пробелы неразрывные.
const rub = kop => {
  const digits = kop % 100 ? 2 : 0;
  return (kop / 100).toLocaleString('ru-RU', { minimumFractionDigits: digits, maximumFractionDigits: digits })
    .replace(/\s/g, '\u00a0') + '\u00a0₽';
};

// Wallet presentation and guarded requests live in path-insights.js.

// Приглашение из адреса (?add=<логин>, ?join=<код>) запоминаем сразу при
// загрузке, ещё до входа: гость сначала регистрируется или входит (часто через
// Google-редирект, который адрес теряет), а bootstrapData для гостя не идёт.
// Раньше параметры читались только в bootstrapData — у гостя ссылка молча терялась.
const PENDING_ADD_KEY = 'disbit_pending_add_v1';
const pendingInvite = { add: null, join: null };   // запас, если хранилище недоступно
function pendingInviteKey(kind) { return kind === 'add' ? PENDING_ADD_KEY : PENDING_JOIN_KEY; }
function takePendingInvite(kind) {
  let value = pendingInvite[kind];
  try { value = localStorage.getItem(pendingInviteKey(kind)) || value; localStorage.removeItem(pendingInviteKey(kind)); } catch {}
  pendingInvite[kind] = null;
  return value;
}
let inviteAuthNote = '';
// Подзаголовок экрана входа виден во всех режимах (подсказка auth-note на
// экране регистрации скрыта), поэтому объяснение ставим туда.
function showInviteAuthNote() {
  const subtitle = document.getElementById('auth-subtitle');
  if (!subtitle || !inviteAuthNote || authToken) return;
  subtitle.textContent = inviteAuthNote;
  subtitle.hidden = false;
}
// params — из адреса страницы или из ссылки, которой открыли приложение
function captureInviteParams(params = new URLSearchParams(location.search), fromAddress = true) {
  const add = params.get('add')?.trim(), join = params.get('join')?.trim();
  if (!add && !join) return false;
  // для add храним и токен ссылки: с ним дружба оформляется без заявки
  const values = { add: add && JSON.stringify({ login: add, token: params.get('t')?.trim() || '' }), join };
  for (const kind of ['add', 'join']) {
    if (!values[kind]) continue;
    pendingInvite[kind] = values[kind];
    try { localStorage.setItem(pendingInviteKey(kind), values[kind]); } catch {}
  }
  if (fromAddress) {
    params.delete('add'); params.delete('join'); params.delete('t');
    const rest = params.toString();
    history.replaceState(null, '', location.pathname + (rest ? '?' + rest : '') + location.hash);   // чистим адрес
  }
  if (!authToken) {
    // Ссылка из мессенджера часто открывается в браузере, где человек не вошёл
    // (в приложении он вошёл). Говорим это прямо на экране входа, а не только
    // всплывашкой, которую экран входа тут же закрывает.
    inviteAuthNote = join
      ? 'Тебя зовут делать обещание вместе. Войди в тот же аккаунт, что в приложении, — приглашение откроется сразу после входа.'
      : `@${add} зовёт тебя в друзья. Войди в свой аккаунт или создай новый — и вы станете друзьями.`;
    showInviteAuthNote();
  }
  return true;
}
// приложение открыли ссылкой https://disbit.ru/invite?… (App Links)
async function openInviteUrl(url) {
  let address;
  try { address = new URL(url); } catch { return; }
  if (address.hostname !== 'disbit.ru' || address.pathname !== '/invite') return;
  if (!captureInviteParams(address.searchParams, false) || !authToken) return;
  await handleInviteLink();
  await handleJoinLink();
}

// перешёл по ссылке-приглашению (?add=login) — добавляем сразу после входа
async function handleInviteLink() {
  if (!API || !authToken) return;
  const raw = takePendingInvite('add');
  if (!raw) return;
  let add = { login: raw, token: '' };              // старый формат — просто логин
  try { const v = JSON.parse(raw); if (v && typeof v.login === 'string') add = v; } catch {}
  if (!add.login) return;
  await addFriendByLogin(add.login, true, typeof add.token === 'string' ? add.token : '');
  switchScreen('friends');
}

let authGateActive = false;
let authEmailOpen = false;
let authReturnHash = '#today';
const GATE_KEY = 'disbit_gate_v1';

function openAuthSheet(mode) {
  document.getElementById('reset-form').hidden = true;
  document.getElementById('auth-tabs').hidden = false;
  document.getElementById('auth-overlay').querySelector('.sheet-actions').hidden = false;
  authGateActive = false;
  document.getElementById('auth-cancel').hidden = false;
  document.getElementById('auth-local').hidden = true;
  setAuthMode(mode);
  document.getElementById('auth-error').hidden = true;
  openSheet('auth-overlay');
  document.getElementById('auth-title').focus({preventScroll:true});
}

// обязательный гейт при входе в приложение
function openAuthGate() {
  authGateActive = true;
  document.getElementById('auth-cancel').hidden = true;      // «Позже» нет
  document.getElementById('auth-local').hidden = !!API;      // локальный режим — только без сервера
  document.getElementById('auth-note').textContent = API
    ? 'Для работы с disbit нужен аккаунт: обещания хранятся на сервере и не потеряются.'
    : 'Сервер недоступен — можно продолжить локально, данные останутся на этом устройстве.';
  const requested = location.hash.slice(1);
  setAuthMode(requested === 'login' ? 'login' : 'register', requested === 'register-email');
  document.getElementById('auth-error').hidden = true;
  openSheet('auth-overlay');
}
function passGate() {
  authGateActive = false;
  localStorage.setItem(GATE_KEY, '1');
}
function setAuthMode(mode, email = false, updateURL = true) {
  if (document.getElementById('auth-submit').disabled || googleBusy || resetBusy) return;
  authMode = mode;
  authEmailOpen = mode === 'register' && email;
  const overlay = document.getElementById('auth-overlay');
  const view = mode === 'login' ? 'login' : email ? 'register-email' : 'register';
  overlay.dataset.view = view;
  document.getElementById('reset-form').hidden = true;
  document.getElementById('auth-title').textContent = mode === 'login' ? 'С возвращением' : email ? 'Создать аккаунт' : 'Начни свой путь';
  document.getElementById('auth-eyebrow').textContent = mode === 'login' ? 'Вход' : 'Регистрация';
  document.getElementById('auth-subtitle').textContent = mode === 'login' ? 'Твои обещания ждут тебя.' : email ? 'Твой путь останется с тобой на любом устройстве.' : 'Обещай себе. Действуй. Двигайся вперёд.';
  document.getElementById('auth-subtitle').hidden = false;
  document.getElementById('auth-submit').textContent = mode === 'login' ? 'Войти' : 'Создать аккаунт';
  document.getElementById('auth-login-form').hidden = mode !== 'login';
  document.getElementById('auth-register-form').hidden = !authEmailOpen;
  overlay.querySelector('.sheet-actions').hidden = view === 'register';
  document.getElementById('auth-tabs').hidden = false;
  document.getElementById('auth-methods-back').hidden = !authEmailOpen;
  document.getElementById('auth-switch-label').textContent = mode === 'login' ? 'Ещё нет аккаунта?' : 'Уже есть аккаунт?';
  const switchLink = document.getElementById('auth-switch-link');
  switchLink.href = mode === 'login' ? '#register' : '#login';
  switchLink.textContent = mode === 'login' ? 'Зарегистрироваться' : 'Войти';
  document.getElementById('auth-error').hidden = true;
  document.getElementById('auth-note').hidden = true;
  showInviteAuthNote();   // пришли по приглашению — объяснение остаётся на экране входа
  if (updateURL && location.hash !== '#' + view) {
    if (!['#login','#register','#register-email'].includes(location.hash)) {
      authReturnHash = location.hash || '#today';
      history.replaceState(null, '', '#' + view);
    } else history.pushState(null, '', '#' + view);
  }
  updateGoogleControls();
}
let googleAvailable = false;
let googleBusy = false;
function updateGoogleControls() {
  const login = document.getElementById('google-login');
  const link = document.getElementById('profile-google');
  if (login) login.hidden = !!authUser || authEmailOpen || !document.getElementById('reset-form').hidden;
  const button = document.getElementById('google-login-button');
  if (button) button.disabled = !googleAvailable || googleBusy;
  document.getElementById('google-availability').hidden = googleAvailable;
  document.getElementById('auth-email-button').hidden = authMode === 'login';
  document.getElementById('auth-divider').hidden = authMode !== 'login';
  if (link) link.hidden = !googleAvailable || !authUser;
}
async function googleRequest(route, body) {
  const response = await fetch(API + '/auth/oauth/' + route, {
    method: body === undefined ? 'GET' : 'POST', credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', 'X-Disbit-OAuth': '1', ...(authToken ? { Authorization: 'Bearer ' + authToken } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(15000)
  });
  const result = await response.json();
  if (!response.ok) throw Error(result.error || 'Не удалось завершить вход. Попробуй ещё раз.');
  return result;
}
async function loadGoogleAvailability() {
  // Embedded WebViews need a separate native auth flow; never open Google here.
  if (!API || isNativeApp || !sameOrigin) return;
  try { googleAvailable = (await googleRequest('providers')).google === true; }
  catch { googleAvailable = false; }
  updateGoogleControls();
}
// Registration consents: both boxes, never pre-ticked (152-FZ art. 9).
function registerConsents() {
  return {
    acceptTerms: document.getElementById('rg-accept-terms').checked,
    acceptPersonalData: document.getElementById('rg-accept-pd').checked
  };
}
function requireConsents() {
  const consents = registerConsents();
  const missing = !consents.acceptTerms ? 'rg-accept-terms' : !consents.acceptPersonalData ? 'rg-accept-pd' : '';
  for (const id of ['rg-accept-terms', 'rg-accept-pd']) document.getElementById(id).removeAttribute('aria-invalid');
  if (!missing) return true;
  showAuthError('Отметь согласие с соглашением и на обработку персональных данных');
  const box = document.getElementById(missing);
  box.setAttribute('aria-invalid', 'true'); box.focus();
  return false;
}
async function startGoogleSignIn(mode) {
  if (googleBusy || !googleAvailable) return;
  const link = mode === 'link';
  if (!link && authToken) return;
  if (!link && authMode === 'register' && !requireConsents()) return;
  const button = document.getElementById(link ? 'google-link-submit' : 'google-login-button');
  const error = document.getElementById(link ? 'google-link-error' : 'auth-error');
  const password = document.getElementById('google-link-password');
  error.hidden = true;
  const buttonLabel = link ? button : document.getElementById('google-login-label');
  googleBusy = true; button.disabled = true; buttonLabel.textContent = 'Открываем Google…'; button.setAttribute('aria-busy','true');
  const owner = authToken;
  try {
    if (link) {
      clearTimeout(statePushTimer);
      const saved = await pushState();
      if (!saved?.ok) throw Error('Не удалось сохранить данные. Проверь связь и повтори привязку.');
    }
    if (owner !== authToken) return;
    const result = await googleRequest('google/start', { mode, ...(link ? { password: password.value } : registerConsents()) });
    if (owner !== authToken) return;
    const destination = new URL(result.url);
    if (destination.origin !== 'https://accounts.google.com' || destination.pathname !== '/o/oauth2/v2/auth') throw Error('Некорректный адрес входа. Попробуй позже.');
    password.value = '';
    location.assign(destination.href);
  } catch (err) { error.textContent = err.message || 'Нет связи. Попробуй ещё раз.'; error.hidden = false; error.focus(); }
  finally {
    googleBusy = false; button.disabled = false; buttonLabel.textContent = link ? 'Выбрать Google' : 'Продолжить с Google'; button.setAttribute('aria-busy','false');
  }
}
async function finishGoogleSignIn() {
  const address = new URL(location.href);
  address.searchParams.delete('oauth');
  history.replaceState(null, '', address.pathname + address.search + address.hash);
  try {
    const result = await googleRequest('google/result', {});
    if (result.result === 'login') {
      // A newer account opened in another tab must not be overwritten.
      if (authToken) throw Error('Вы уже вошли в аккаунт. Выйди из него перед сменой пользователя.');
      setAuth(result.token, result.user);
      if (claimDeviceFor(result.user)) return;
      passGate(); closeSheet('auth-overlay'); renderAccount(); await apiBootstrap();
      toast('Вход через Google выполнен'); return;
    }
    if (result.result === 'linked') { switchScreen('profile'); toast('Google привязан к этому аккаунту'); return; }
    const messages = {
      link_required: 'На эту почту уже есть аккаунт. Войди с паролем и нажми «Привязать Google» в профиле.',
      identity_in_use: 'Этот Google уже привязан к другому аккаунту Disbit. Выбери другой.',
      already_linked: 'К этому профилю уже привязан другой Google.',
      session_expired: 'Сессия завершена. Войди снова и повтори привязку.',
      cancelled: 'Вход через Google отменён. Можно выбрать другой способ.',
      expired: 'Время входа истекло. Начни снова.',
      consent_required: 'Для этого Google ещё нет аккаунта. Отметь согласия и нажми «Продолжить с Google» ещё раз.'
    };
    if (result.result === 'consent_required' && !authToken) { openAuthSheet('register'); showAuthError(messages.consent_required); return; }
    throw Error(messages[result.result] || 'Не удалось завершить вход через Google. Попробуй ещё раз.');
  } catch (err) {
    if (authToken) toast(err.message);
    else { openAuthSheet('login'); showAuthError(err.message); }
  }
}
let resetStep = 'request';
let resetBusy = false;
let resetResendAt = 0;
let resetTimer = null;
function updateResetResend() {
  const button = document.getElementById('reset-resend');
  const seconds = Math.max(0, Math.ceil((resetResendAt - Date.now()) / 1000));
  button.hidden = resetStep !== 'confirm';
  button.disabled = resetBusy || seconds > 0;
  button.textContent = seconds ? `Повторить через ${seconds} с` : 'Отправить код повторно';
}
function toggleReset(open) {
  if (resetBusy) return;
  clearInterval(resetTimer);
  const overlay = document.getElementById('auth-overlay');
  document.getElementById('reset-form').hidden = !open;
  updateGoogleControls();
  document.getElementById('auth-tabs').hidden = open;
  overlay.querySelector('.sheet-actions').hidden = open;
  document.getElementById('auth-login-form').hidden = open;
  document.getElementById('auth-register-form').hidden = true;
  document.getElementById('auth-title').textContent = open ? 'Восстановление пароля' : 'Вход';
  overlay.dataset.view = open ? 'reset' : 'login';
  document.getElementById('auth-eyebrow').textContent = 'Доступ к аккаунту';
  document.getElementById('auth-subtitle').hidden = open;
  document.getElementById('auth-methods-back').hidden = true;
  document.getElementById('reset-message').hidden = true;
  if (open) {
    resetStep = 'request';
    for (const id of ['reset-token','reset-password','reset-password-repeat']) document.getElementById(id).value = '';
    document.getElementById('reset-email').readOnly = !!authUser;
    document.getElementById('reset-email').value = authUser?.email || '';
    document.getElementById('reset-hint').textContent = authUser
      ? 'После смены пароля потребуется вход на всех устройствах. Перед сохранением проверим синхронизацию; локальные данные и черновики сохранятся.'
      : 'Укажи подтверждённую почту аккаунта. После смены пароля потребуется вход на всех устройствах.';
    document.getElementById('reset-back').textContent = authUser ? 'Вернуться в профиль' : 'Вернуться ко входу';
    document.getElementById('reset-resend').hidden = true;
    document.getElementById('reset-confirm-fields').hidden = true;
    document.getElementById('reset-email-field').hidden = false;
    document.getElementById('reset-submit').textContent = 'Отправить код';
    document.getElementById('reset-email').focus();
  } else {
    for (const id of ['reset-token','reset-password','reset-password-repeat']) document.getElementById(id).value = '';
    setAuthMode('login');
    document.getElementById('li-id').focus();
  }
}
async function submitReset(resend = false) {
  const button = document.getElementById('reset-submit');
  const message = document.getElementById('reset-message');
  if (resetBusy || (resend && Date.now() < resetResendAt)) return;
  const request = resend || resetStep === 'request';
  const email = document.getElementById('reset-email').value.trim().toLowerCase();
  const token = document.getElementById('reset-token').value.trim().toLowerCase();
  const password = document.getElementById('reset-password').value;
  const repeat = document.getElementById('reset-password-repeat').value;
  const show = (text, error = true) => {
    message.textContent = text; message.hidden = false;
    message.classList.toggle('auth-error', error);
    message.classList.toggle('hint', !error);
  };
  const invalid = (id, text) => { show(text); document.getElementById(id).focus(); };
  if (request && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return invalid('reset-email', 'Укажи корректную почту.');
  if (!request && !/^[a-f0-9]{64}$/.test(token)) return invalid('reset-token', 'Вставь полный код из письма: 64 символа.');
  if (!request && (password.length < 6 || password.length > 1024)) return invalid('reset-password', 'Пароль должен содержать от 6 до 1024 символов.');
  if (!request && password !== repeat) return invalid('reset-password-repeat', 'Пароли не совпадают. Повтори новый пароль.');
  resetBusy = true;
  button.disabled = true;
  button.textContent = request ? 'Отправляем…' : 'Сохраняем…';
  document.getElementById('reset-form').setAttribute('aria-busy', 'true');
  document.getElementById('reset-back').disabled = true;
  document.querySelectorAll('#reset-form input').forEach(input => { input.disabled = true; });
  updateResetResend();
  const owner = authToken;
  try {
    if (!request && owner) {
      clearTimeout(statePushTimer);
      const saved = await pushState();
      if (!saved?.ok) return show('Не удалось синхронизировать данные. Пароль не изменён. Проверь связь и повтори сохранение.');
    }
    if (owner !== authToken) return;
    const result = await apiCallStrict('POST', request ? '/auth/password-reset/request' : '/auth/password-reset/confirm', request ? {email} : {email,token,password});
    if (owner !== authToken) return;
    if (result.error) return show(result.error);
    if (request) {
      resetStep = 'confirm';
      resetResendAt = Date.now() + 60000;
      clearInterval(resetTimer);
      resetTimer = setInterval(updateResetResend, 1000);
      document.getElementById('reset-email-field').hidden = true;
      document.getElementById('reset-confirm-fields').hidden = false;
      document.getElementById('reset-hint').textContent = `Если ${email} — почта аккаунта, код придёт в письме. Код действует 15 минут. После смены пароля войди заново на всех устройствах.`;
      button.textContent = 'Сохранить пароль';
      show('Проверь входящие и «Спам». Если письма нет, повтори отправку через минуту (не более 3 запросов в час).', false);
    } else {
      clearInterval(resetTimer);
      clearTimeout(statePushTimer);
      // Keep owner-scoped local data and drafts. A different account is still
      // isolated by claimDeviceFor; never run logout's destructive cleanup here.
      setAuth(null, null);
      sessionStorage.setItem('disbit-password-reset-complete', email);
      location.reload();
    }
  } catch { show('Не удалось получить ответ. Проверь связь. Если пароль уже изменён, попробуй войти с новым.'); }
  finally {
    resetBusy = false;
    button.disabled = false;
    button.textContent = resetStep === 'request' ? 'Отправить код' : 'Сохранить пароль';
    document.getElementById('reset-form').setAttribute('aria-busy', 'false');
    document.getElementById('reset-back').disabled = false;
    document.querySelectorAll('#reset-form input').forEach(input => { input.disabled = false; });
    updateResetResend();
    if (request && resetStep === 'confirm') document.getElementById('reset-token').focus();
  }
}
function showAuthError(msg) {
  const el = document.getElementById('auth-error');
  el.textContent = msg;
  el.hidden = false;
  el.focus();
}
async function submitAuth() {
  const btn = document.getElementById('auth-submit');
  if (btn.disabled) return;
  const fields = authMode === 'login' ? ['li-id','li-pass'] : ['rg-login','rg-email','rg-pass'];
  for (const id of fields) {
    const input=document.getElementById(id);
    const invalid=!input.value.trim() || (id==='rg-email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.value)) || (id==='rg-pass' && input.value.length<6);
    if(invalid) {showAuthError(id==='rg-pass'?'Пароль должен содержать не менее 6 символов':id==='rg-email'?'Укажи корректную почту':'Заполни поле');input.setAttribute('aria-invalid','true');input.setAttribute('aria-describedby','auth-error');input.focus();return;}
  }
  if (authMode === 'register' && !requireConsents()) return;
  btn.disabled = true;
  btn.textContent = 'Секунду…';
  try {
    let res;
    if (authMode === 'login') {
      res = await apiCallStrict('POST', '/auth/login', {
        id: document.getElementById('li-id').value.trim(),
        password: document.getElementById('li-pass').value
      });
    } else {
      res = await apiCallStrict('POST', '/auth/register', {
        login: document.getElementById('rg-login').value.trim(),
        email: document.getElementById('rg-email').value.trim(),
        password: document.getElementById('rg-pass').value,
        ...registerConsents()
      });
    }
    if (res.error) { showAuthError(res.error); return; }

    setAuth(res.token, res.user);
    if(res.pendingRegistration){openVerifySheet(res.user.email,res.verificationEmailSent);return;}
    // вошёл другой человек — стираем данные прежнего владельца и перезагружаемся
    if (claimDeviceFor(res.user)) return;
    passGate();
    closeSheet('auth-overlay');
    toast(authMode === 'login'
      ? `С возвращением, ${res.user.login}!`
      : `Аккаунт создан. Привет, ${res.user.login}!`);
    renderAccount();
    apiBootstrap();   // подтянуть/залить данные аккаунта
    if (res.needVerify) openVerifySheet(res.user?.email, res.verificationEmailSent);
  } catch {
    showAuthError('Не удалось связаться с сервером. Проверь подключение и попробуй ещё раз.');
  } finally {
    btn.disabled = false;
    btn.textContent = authMode === 'login' ? 'Войти' : 'Создать аккаунт';
  }
}
/* ---------- ПОДТВЕРЖДЕНИЕ ПОЧТЫ ----------
   После регистрации на почту уходит код из 6 цифр. Подтверждение не блокирует
   работу приложения (можно «Позже»), но пока почта не подтверждена — восстановить
   доступ к аккаунту будет нечем, поэтому мягко напоминаем. */
function openVerifySheet(email, emailSent = null) {
  const err = document.getElementById('verify-error');
  if (err) err.hidden = true;
  const input = document.getElementById('verify-code');
  if (input) input.value = '';
  const mail = document.getElementById('verify-email');
  if (mail) mail.textContent = email || authUser?.email || '';
  const instruction = document.getElementById('verify-instruction');
  if (instruction) instruction.textContent = emailSent === true
    ? 'Мы отправили код из 6 цифр. Введи его ниже.'
    : emailSent === false
      ? 'Не удалось отправить письмо. Попробуй запросить код позже.'
      : 'Введи код из письма или запроси его повторно.';
  openSheet('verify-overlay');
  setTimeout(() => input?.focus(), 100);
}

async function submitVerify() {
  const button=document.getElementById('verify-submit');
  if(button.disabled) return;
  const code = document.getElementById('verify-code').value.trim();
  const err = document.getElementById('verify-error');
  if (!/^\d{6}$/.test(code)) {
    err.hidden = false; err.textContent = 'Код — 6 цифр';
    return;
  }
  button.disabled=true;button.textContent='Проверяем…';
  const owner=authToken;
  const r = await apiCallStrict('POST', '/auth/verify', { code });
  button.disabled=false;button.textContent='Подтвердить';
  if(owner!==authToken) return;
  if (r?.error) { err.hidden = false; err.textContent = r.error; return; }
  if(r.token&&r.user){
    setAuth(r.token,r.user);
    if(claimDeviceFor(r.user))return;
    passGate();closeSheet('auth-overlay');apiBootstrap();
  }
  if (authUser) { authUser.emailVerified = true; setAuth(authToken, authUser); }
  closeSheet('verify-overlay');
  renderAccount();
  toast('Почта подтверждена ✅');
}

async function resendVerify() {
  const button=document.getElementById('verify-resend');
  if(button.disabled) return;
  button.disabled=true;
  const err = document.getElementById('verify-error');
  const r = await apiCallStrict('POST', '/auth/resend');
  button.disabled=false;
  if (r?.error) { err.hidden = false; err.textContent = r.error; return; }
  err.hidden = true;
  toast(r?.configured === false
    ? 'Отправка писем пока не настроена. Подтверждение почты сейчас недоступно.'
    : 'Код отправлен ещё раз ✉️');
}

/* Выход ЧИСТИТ устройство. Раньше данные оставались, и следующий вошедший
   видел чужие обещания. Перед чисткой досылаем состояние на сервер, чтобы
   выход не стоил несинхронизированных изменений. */
async function logout() {
  if (API && authToken) {
    clearTimeout(statePushTimer);
    const pushed = await pushState();
    if (pushed?.error && !(await confirmAction('Выйти без сохранения?',
      'Не удалось отправить последние изменения на сервер. Если выйти сейчас, они потеряются.', 'Выйти'))) return;
  }
  await apiCall('POST', '/auth/logout');
  setAuth(null, null);
  clearUserData();
  localStorage.removeItem(OWNER_KEY);
  location.reload();         // гейт откроется сам: токена больше нет
}


/* ---------- BIT — игровая валюта ----------
   Старый баланс profile.bit используется только для косметики. Покупка
   пропусков с денежными последствиями проверяет отдельные серверные биты.
   Правовую и store-квалификацию этой механики проверяем перед live-релизом. */
const BIT_PRICE = { theme: 40, scene: 120, gear: 60, icon: 25, grace: 20, mark: 80 };
const BIT_FREE  = { theme: ['blue'], scene: ['desert', 'ocean'], gear: ['', 'hat', 'cap', 'goggles'], icon: [], mark: [] };

/* Знаки — картинки-аватары вместо фото/эмодзи/монограммы. Это НЕ иконка
   приложения: сменить её из веба нельзя (у PWA иконка запекается при установке,
   на Android/iOS для этого нужен нативный плагин). Вернуться к этому — на
   нативном этапе, там знаки уже будут нарисованы. */
const MARKS = [
  { id: 'knot-glass', name: 'Узел' },
  { id: 'knot-steel', name: 'Сталь' },
  { id: 'ring',       name: 'Кольцо' },
  { id: 'spiral',     name: 'Спираль' },
  { id: 'cross',      name: 'Крест' },
  { id: 'layers',     name: 'Слои' },
  { id: 'orbs',       name: 'Сферы' }
];
function markSrc(id) { return `icons/marks/${id}.png`; }

/* Снаряжение путника. Берём ровно те предметы, которые walkFigure уже умеет
   рисовать: пеший путник (пустыня, Луна, джунгли). У заплыва, восхождения и
   метели экипировка вшита в позу — там выбор не применяется, и об этом честно
   написано в интерфейсе. Новые предметы = новые пути в фигуре, отдельная работа. */
const GEAR = [
  { id: '',        name: 'По сцене' },
  { id: 'cap',     name: 'Кепка'    },
  { id: 'goggles', name: 'Очки'     },
  { id: 'helmet',  name: 'Шлем'     },
  { id: 'cane',    name: 'Трость'   }
];
// выбранное снаряжение перекрывает сценовое; не выбрано или не открыто — по сцене
function gearOf(sc) {
  if (['swim', 'climb', 'trudge'].includes(sc.motion)) return sc.gear;
  return profile.gear && isOwned('gear', profile.gear) ? profile.gear : sc.gear;
}

function isOwned(kind, id) {
  return BIT_FREE[kind].includes(id) || profile.owned.includes(`${kind}:${id}`);
}
// +1 за выполненное обещание, −1 если отметку сняли: иначе баланс фармится
// переключением галочки туда-обратно
function addBit(n) {
  if (!n) return;
  profile.bit = Math.max(0, profile.bit + n);
  saveJson(PROFILE_KEY, profile);
  renderBit();
}
// баланс показываем везде, где он нужен для решения: витрины и пикер сцен
function renderBit() {
  document.querySelectorAll('.bit-chip').forEach(el => { el.textContent = profile.bit; });
  const hero = document.getElementById('bit-balance');
  if (hero) hero.textContent = profile.bit;
}
// покупка косметики: true — открыли, false — не хватило или передумал
async function buyCosmetic(kind, id, title) {
  if (isOwned(kind, id)) return true;
  const price = BIT_PRICE[kind];
  if (profile.bit < price) {
    if (await confirmAction('Не хватает битов', `Нужно ${price} бит, у тебя ${profile.bit}. Выполняй обещания, чтобы заработать биты.`, 'К обещаниям', cosmeticPreview(kind, id))) {
      document.querySelectorAll('.sheet-overlay:not([hidden])').forEach(el => closeSheet(el.id)); switchScreen('today');
    }
    return false;
  }
  const owner = localStorage.getItem(OWNER_KEY);
  if (!(await confirmAction('Открыть ' + title + '?', `Стоимость: ${price} бит. У тебя ${profile.bit} бит.`, 'Открыть за ' + price, cosmeticPreview(kind, id)))) return false;
  if (owner !== localStorage.getItem(OWNER_KEY)) return false;
  if (isOwned(kind, id)) return true;
  if (profile.bit < price) { toast(`Нужно ${price} бит, у тебя ${profile.bit}. Выполняй обещания, чтобы заработать биты.`); return false; }
  profile.bit -= price;
  profile.owned.push(`${kind}:${id}`);
  saveJson(PROFILE_KEY, profile);
  renderBit();
  toast(`Открыто: ${title}`);
  return true;
}

/* ---------- ЭКРАН «АВАТАР»: всё, что открывается за биты ---------- */
let avatarRenderedSignature;
function renderAvatar() {
  document.getElementById('bit-balance').textContent = profile.bit;
  renderBit();
  renderGrace();
  const signature=JSON.stringify([authToken,profile,settings]);
  if(signature===avatarRenderedSignature)return;
  avatarRenderedSignature=signature;
  renderThemeGrid();
  renderGearPicker();
  renderIconShop();
  renderTravelerPreview();
  buildScenePicker('journey-scene-shop', null);
}

// превью снаряжения — та же фигурка, что в марафоне, только голова крупным планом
function gearPreview(id) {
  return `<svg class="gp-svg" viewBox="35 0 150 190" aria-hidden="true">${pathTravelerArtwork(id || 'hat')}</svg>`;
}
function renderGearPicker() {
  const box = document.getElementById('gear-picker');
  if (!box) return;
  box.innerHTML = '';
  GEAR.forEach(g => {
    const locked = !isOwned('gear', g.id);
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'gear-pick' + (profile.gear === g.id ? ' selected' : '') + (locked ? ' locked' : '');
    b.innerHTML = `<span class="gp-art">${gearPreview(g.id)}</span>
      <span class="gp-name">${escapeHtml(g.name)}</span>
      <span class="gear-status">${locked ? BIT_PRICE.gear + ' бит' : profile.gear === g.id ? 'Выбрано' : 'Открыто'}</span>`;
    b.dataset.gear = g.id;
    b.setAttribute('aria-pressed', String(profile.gear === g.id));
    b.addEventListener('click', async () => {
      if (locked && !(await buyCosmetic('gear', g.id, `снаряжение «${g.name}»`))) return;
      profile.gear = g.id;
      saveJson(PROFILE_KEY, profile);
      renderGearPicker();
      renderTravelerPreview();
      render();               // путник на главной должен переодеться сразу
      box.querySelector('[aria-pressed="true"]')?.focus({ preventScroll: true });
    });
    box.appendChild(b);
  });
}

function renderIconShop() {
  const box = document.getElementById('icon-shop');
  if (!box) return;
  box.innerHTML = '';
  HABIT_ICONS_PAID.forEach(ic => {
    const locked = !isOwned('icon', ic);
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'icon-buy' + (locked ? ' locked' : ' owned');
    b.innerHTML = iconOf(ic) +
      (locked ? `<span class="lock-price">${BIT_PRICE.icon}</span>`
              : `<span class="ib-owned">${icon('i-check')}</span>`);
    b.setAttribute('aria-label', locked ? `Открыть иконку за ${BIT_PRICE.icon} бит` : 'Иконка открыта');
    b.disabled = !locked;
    b.addEventListener('click', async () => {
      if (await buyCosmetic('icon', ic, 'иконку')) renderIconShop();
    });
    box.appendChild(b);
  });
}

/* Грэйс-дни отдельно от пропусков пруфа. Сервер определяет покупку и лимит;
   локальный счётчик служит только для показа доступных дней. */
function renderGrace() {
  const left = document.getElementById('grace-left');
  const sub = document.getElementById('grace-sub');
  const btn = document.getElementById('btn-buy-grace');
  if (!left) return;
  const canBuy = (skips.bought || 0) < GRACE_MAX_BOUGHT;
  left.textContent = skipsLeft();
  sub.textContent = canBuy
    ? `осталось в этом месяце · куплено ${skips.bought || 0} из ${GRACE_MAX_BOUGHT}${trustedSkipBits === null ? '' : ` · доступно ${trustedSkipBits} подтверждённых битов`}`
    : 'осталось в этом месяце · больше в этом месяце не открыть';
  btn.disabled = !canBuy;
  btn.textContent = canBuy ? `Купить за ${BIT_PRICE.grace} бит` : 'Лимит месяца';
}
let graceBuying = false;
const GRACE_PURCHASE_KEY = 'disbit_grace_purchase_pending_v1';
async function buyGrace() {
  if (graceBuying) return;
  if (!API || !authToken) { toast('Для покупки пропуска нужен аккаунт и связь с сервером'); return; }
  await refreshPromiseSkipQuota();
  const owner = localStorage.getItem(OWNER_KEY);
  let pending;
  try { pending = JSON.parse(localStorage.getItem(GRACE_PURCHASE_KEY)); } catch {}
  if (pending?.owner !== owner || pending?.month !== skips.month) pending = null;
  if ((skips.bought || 0) >= GRACE_MAX_BOUGHT) {
    localStorage.removeItem(GRACE_PURCHASE_KEY);
    toast('В этом месяце больше грэйс-дней не открыть');
    return;
  }
  if (trustedSkipBits === null) { toast('Не удалось проверить биты на сервере'); return; }
  if (!pending && trustedSkipBits < BIT_PRICE.grace) {
    toast(`Нужно ${BIT_PRICE.grace} подтверждённых битов, доступно ${trustedSkipBits}`);
    return;
  }
  graceBuying = true;
  const accepted = await confirmAction('Открыть грэйс-день?', `Стоимость: ${BIT_PRICE.grace} подтверждённых битов. Доступно ${trustedSkipBits}. Уже зафиксированный штраф не отменяется.`, 'Открыть', cosmeticPreview('grace'));
  skipsLeft();
  if (!accepted || owner !== localStorage.getItem(OWNER_KEY) || (skips.bought || 0) >= GRACE_MAX_BOUGHT) { graceBuying = false; return; }
  const requestId = pending?.requestId || crypto.randomUUID();
  localStorage.setItem(GRACE_PURCHASE_KEY, JSON.stringify({ owner, month: skips.month, requestId }));
  const quota = await apiCallStrict('POST', '/habits/skips/purchase', { requestId });
  graceBuying = false;
  if (quota.error) {
    if (quota.status === 409) localStorage.removeItem(GRACE_PURCHASE_KEY);
    toast(quota.error); await refreshPromiseSkipQuota(); return;
  }
  localStorage.removeItem(GRACE_PURCHASE_KEY);
  applyPromiseSkipQuota(quota);
  toast(quota.duplicate ? 'Покупка уже учтена' : 'Грэйс-день открыт');
}

function applyTheme() {
  applyMotion();
  const t = THEMES.find(x => x.id === settings.theme) ? settings.theme : 'blue';
  if (t === 'blue') delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = t;
  // Обводка выбранного свотча живёт в сетке тем, а та — на экране «Аватар»:
  // ни render(), ни renderProfile() её не перерисовывают. Обновляем здесь, в
  // единственном месте смены темы, иначе цвет приложения менялся, а кружок
  // оставался на прежнем цвете (так же после импорта и синка с сервером).
  renderThemeGrid();
  applyStatusBar();      // в приложении статус-бар едет за цветом темы
}
function renderThemeGrid() {
  const box = document.getElementById('theme-grid');
  if (!box) return;              // вызов из applyTheme() возможен до отрисовки экрана
  box.innerHTML = '';
  THEMES.forEach(t => {
    const locked = !isOwned('theme', t.id);
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'theme-swatch' + (settings.theme === t.id ? ' active' : '') +
                  (locked ? ' locked' : '');
    b.style.background = t.c;
    b.setAttribute('aria-pressed', String(settings.theme === t.id));
    b.setAttribute('aria-label',
      locked ? `Цвет ${t.name} — ${BIT_PRICE.theme} бит` : 'Цвет ' + t.name);
    if (locked) b.innerHTML = `<span class="lock-price">${BIT_PRICE.theme}</span>`;
    b.addEventListener('click', async (event) => {
      if (locked && !(await buyCosmetic('theme', t.id, `цвет «${t.name}»`))) return;
      await revealDisbitTheme(b, event.detail !== 0, () => {
      settings.theme = t.id;
      saveJson(SETTINGS_KEY, settings);
      applyTheme();             // он же перерисует сетку и передвинет обводку
      renderProfile();          // баланс бит и остальные витрины
      });
      box.querySelector('[aria-pressed="true"]')?.focus({ preventScroll: true });
    });
    box.appendChild(b);
  });
}

/* шторка профиля (имя + аватар) */
function openProfileSheet() {
  avaDraft = {
    name: profile.name || '',
    color: profile.color || COLORS[0],
    photo: profile.photo || null,
    emoji: profile.emoji || null,
    mark: profile.mark || null
  };
  buildMarkPicker();
  document.getElementById('pf-name-input').value = avaDraft.name;
  buildColorPicker('pf-color-picker', avaDraft.color, col => {
    avaDraft.color = col;          // цвет виден в превью сразу, а не после сохранения
    updateAvaPreview();
  });
  buildEmojiGrid('ava-emoji-grid', avaDraft.emoji, em => {
    avaDraft.emoji = em;
    avaDraft.photo = null;
    avaDraft.mark = null;        // знак и эмодзи — взаимоисключающие
    updateAvaPreview();
  });
  updateAvaPreview();
  mountFacePicker();
  openSheet('profile-overlay');
  document.getElementById('pf-name-input').focus();
}
function updateAvaPreview() {
  avaDraft.name = document.getElementById('pf-name-input').value;
  applyAvatar(document.getElementById('ava-preview'), avaDraft);
  syncFacePicker();
}
// знаки: закрытые открываются за биты прямо отсюда, выбор виден в превью сразу
function buildMarkPicker() {
  const box = document.getElementById('ava-mark-grid');
  if (!box) return;
  box.innerHTML = '';
  MARKS.forEach(m => {
    const locked = !isOwned('mark', m.id);
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'mark-pick' + (avaDraft.mark === m.id ? ' selected' : '') + (locked ? ' locked' : '');
    b.innerHTML = `<img src="${markSrc(m.id)}" alt="" loading="lazy" />
      <span class="mp-name">${escapeHtml(m.name)}</span>
      ${locked ? `<span class="lock-price">${BIT_PRICE.mark}</span>` : ''}`;
    b.setAttribute('aria-label', locked ? `Знак ${m.name} — ${BIT_PRICE.mark} бит` : 'Знак ' + m.name);
    b.addEventListener('click', async () => {
      if (locked && !(await buyCosmetic('mark', m.id, `знак «${m.name}»`))) return;
      avaDraft.mark = m.id;
      avaDraft.photo = null;
      avaDraft.emoji = null;     // знак заменяет собой фото и эмодзи
      buildMarkPicker();
      updateAvaPreview();
    });
    box.appendChild(b);
  });
}
// уменьшаем фото до 256px и сохраняем как JPEG dataURL
function processPhoto(file) {
  const img = new Image();
  const url = URL.createObjectURL(file);
  img.onload = () => {
    const size = 256;
    const canvas = document.createElement('canvas');
    canvas.width = size; canvas.height = size;
    const ctx = canvas.getContext('2d');
    const s = Math.min(img.width, img.height);
    ctx.drawImage(img,
      (img.width - s) / 2, (img.height - s) / 2, s, s,
      0, 0, size, size);
    avaDraft.photo = canvas.toDataURL('image/jpeg', 0.82);
    avaDraft.emoji = null;
    avaDraft.mark = null;
    URL.revokeObjectURL(url);
    updateAvaPreview();
  };
  img.onerror = () => {
    URL.revokeObjectURL(url);
    alert('Не удалось прочитать изображение');
  };
  img.src = url;
}
function saveProfile() {
  profile.name = document.getElementById('pf-name-input').value.trim();
  const sel = document.querySelector('#pf-color-picker .selected');
  if (sel) profile.color = sel.dataset.color;
  profile.photo = avaDraft.photo;
  profile.emoji = avaDraft.emoji;
  profile.mark = avaDraft.mark;
  if (!profile.createdAt) profile.createdAt = TODAY;
  try {
    saveJson(PROFILE_KEY, profile);
  } catch {
    profile.photo = null;   // страховка от переполнения localStorage
    saveJson(PROFILE_KEY, profile);
    alert('Фото слишком большое для хранилища — сохранено без фото');
  }
  closeSheet('profile-overlay');
  renderProfile();
  // мой аватар есть и на карточках совместных обещаний, и в доске друзей
  if (todayVisible()) renderHabits();
  renderFriends();
  if (!document.getElementById('hstat-overlay').hidden) renderHabitStats();
}
// «Сегодня» на экране; скрытый экран обновится сам при переходе (render())
function todayVisible() { return !!document.getElementById('screen-today')?.classList.contains('active'); }

/* ---------- ЭКСПОРТ / ИМПОРТ / ОЧИСТКА ---------- */
async function exportData() {
  let server = null;
  if (authToken) {
    try { server = await apiCallStrict('GET', '/account/export'); }
    catch { dataStatus('Не удалось получить данные аккаунта. Проверь подключение и повтори экспорт.'); return; }
  }
  const data = {
    app: 'disbit',
    version: 5,
    server,
    exportedAt: new Date().toISOString(),
    habits, ledger, profile, settings, friends, goals, rewards, backlog, skips,
    settled: localStorage.getItem(SETTLED_KEY)
  };
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `disbit-backup-${TODAY}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  dataStatus('Экспорт подготовлен. Проверь загрузки: файл содержит личные данные, храни его в безопасном месте.');
}

function importData(file) {
  return restoreLocalBackup(file);
}

// всё содержимое аккаунта в этом браузере; токен, гейт и владелец — отдельно
function clearUserData() {
  habitDrafts.clear();
  try { Object.keys(sessionStorage).filter(key => key.startsWith('disbit-path-draft:')).forEach(key => sessionStorage.removeItem(key)); } catch {}
  [STORAGE_KEY, LEDGER_KEY, SETTLED_KEY, PROFILE_KEY, SETTINGS_KEY,
   FRIENDS_KEY, GOALS_KEY, REWARDS_KEY, BACKLOG_KEY, SKIPS_KEY, STATE_TS_KEY,
   STATE_BASE_KEY, GUEST_PUSH_KEY, SEEN_HOLDS_KEY]
    .forEach(k => localStorage.removeItem(k));
}

/* Локальные данные не привязаны к аккаунту — они просто лежат в localStorage.
   Если на устройстве входит ДРУГОЙ человек, их надо стереть до загрузки: иначе
   он увидит чужие обещания, а apiBootstrap ещё и отправит их на сервер его
   аккаунта (ветка «на сервере пусто → заливаем локальные»).
   Возвращает true, если ящик был чужой и мы уходим на перезагрузку. */
function claimDeviceFor(user) {
  const login = user?.login;
  if (!login) return false;
  const prev = localStorage.getItem(OWNER_KEY);
  localStorage.setItem(OWNER_KEY, login);
  // До первого входа отметка времени относится к пустому состоянию браузера.
  // Она не должна побеждать уже сохранённый профиль нового владельца на сервере.
  if (!prev) {
    localStorage.removeItem(STATE_TS_KEY);
    localStorage.removeItem(STATE_BASE_KEY);
    clearTimeout(statePushTimer);
    if (habits.length) localStorage.setItem(GUEST_PUSH_KEY, '1');
  }
  if (prev && prev !== login) {
    clearUserData();
    location.reload();
    return true;
  }
  return false;
}

function wipeData() {
  return wipeLocalData();
}

/* ---------- НАВИГАЦИЯ (hash-роутинг) ---------- */
function switchScreen(name, updateHash = true) {
  if (!SCREENS.includes(name)) name = 'today';
  const previous = document.querySelector('.screen.active')?.id.slice(7);
  const changed = previous !== name;
  if (!changed) return;
  const navStarted=window.DisbitPerf?.start('navigation')??null;
  if (changed && previous) pathScroll.set(previous, window.scrollY);
  document.getElementById('screen-' + previous)?.classList.remove('active');
  document.getElementById('screen-' + name).classList.add('active');
  const dock = document.getElementById('dock');
  if (previous === 'deposit' && paymentReturnKind !== 'info') paymentResult('');
  if (name === 'calendar') {
    const source = updateHash ? previous : history.state?.calendarFrom || previous;
    document.getElementById('screen-calendar').dataset.origin = source === 'stats' ? 'stats' : 'today';
  }
  const parent = screenTab(name);
  const current = dock.querySelector('.active');
  const next = dock.querySelector('[data-screen="' + parent + '"]');
  if (next && current !== next) {
    current?.classList.remove('active');
    current?.removeAttribute('aria-current');
    next.classList.add('active');
    next.setAttribute('aria-current', 'page');
    dock.style.setProperty('--slot', [...dock.children].indexOf(next));
  }
  if (updateHash && location.hash !== '#' + name) {
    history.pushState(name === 'calendar' ? {calendarFrom: screenParent('calendar')} : null, '', '#' + name);
  }
  if (name === 'today') renderToday();
  if (name === 'marathon') renderGoals();
  if (name === 'stats') renderStats();
  if (name === 'calendar') { renderCalendar(); }
  if (name === 'avatar') renderAvatar();
  if (name === 'friends') {
    renderFriends();
    // подтягиваем свежие серии друзей при каждом заходе на вкладку
    loadFriends();
  }
  if (name === 'medals') renderMedalsScreen();
  if (screenTab(name) === 'profile' && !['stats', 'medals', 'operations'].includes(name)) {
    renderProfile();
    if (name === 'rewards') renderRewards();
    if (name === 'archive') renderBacklog();
    if (['profile', 'deposit'].includes(name)) refreshVisibleDeposit();
  }
  if (name === 'operations' && changed) loadOperationHistory(true);
  syncPathNavigation(name);
  if (changed) {
    window.scrollTo({ top: pathScroll.get(name) || 0, behavior: 'instant' });
    if (updateHash || name === 'operations') document.getElementById('screen-' + name).focus({ preventScroll: true });
  }
  window.DisbitPerf?.end('navigation',navStarted);
  window.DisbitPerf?.frame('navigation',navStarted);
}


/* ---------- ШТОРКИ ---------- */
function openSheet(id) {
  const el = document.getElementById(id);
  if (id === 'auth-overlay') document.querySelector('.app').inert = true;
  // Finish an outgoing sheet before opening its successor; no overlapping forms.
  document.querySelectorAll('.sheet-overlay[hidden]').forEach(overlay => overlay.getAnimations({subtree:true}).forEach(animation => { try { animation.finish(); } catch {} }));
  el.inert = false;
  pathSheetFocus.delete(id); pathSheetFocus.set(id, document.activeElement);
  el.hidden = false;
  // Все шторки на z-index 100, и при равенстве побеждает порядок в разметке:
  // приглашение и выбор друга стоят раньше карточки обещания и открывались под ней.
  // Шторка, открытая поверх другой, встаёт выше самой верхней (до 149 — тосты выше).
  const under = [...document.querySelectorAll('.sheet-overlay:not([hidden])')].filter(o => o !== el);
  el.style.zIndex = under.length
    ? String(Math.min(149, 1 + Math.max(...under.map(o => Number(getComputedStyle(o).zIndex) || 100))))
    : '';
  if (id === 'add-overlay') { document.getElementById('habit-form-error').hidden = true; updateHabitForm(); }
  queueMicrotask(() => {
    if (!el.isConnected || el.hidden || el.inert || el.contains(document.activeElement)) return;
    const touch = matchMedia('(pointer: coarse)').matches && document.documentElement.dataset.input !== 'keyboard';
    const target = (touch || id === 'auth-overlay') ? (el.querySelector('.sheet-title, .sheet h2, .sheet h3') || el.querySelector('.sheet'))
      : (el.querySelector('.topup-chip.on') || (id === 'topup-overlay' && el.querySelector('#topup-custom')) || el.querySelector('input:not([disabled]), button:not([disabled])'));
    if (touch && target && !target.hasAttribute('tabindex')) target.tabIndex = -1;
    target?.focus({preventScroll: true});
  });
}
function closeSheet(id) {
  if (id === 'auth-overlay' && resetBusy) return;
  if (id === 'auth-overlay' && authGateActive) return;   // гейт не закрывается
  if (id === 'auth-overlay' && !document.getElementById('reset-form').hidden) {
    if (document.getElementById('reset-password').value && !confirm('Выйти из формы? Введённый новый пароль не будет сохранён.')) return;
    toggleReset(false);
  }
  if (id === 'add-overlay' && habitFormSaving) return;
  if (id === 'add-overlay') rememberHabitDraft();
  document.getElementById(id).inert = true;
  document.getElementById(id).hidden = true;
  if (id === 'auth-overlay') {
    document.querySelector('.app').inert = false;
    if (['#login','#register','#register-email'].includes(location.hash)) history.replaceState(null, '', authReturnHash);
  }
  const returnFocus = pathSheetFocus.get(id); pathSheetFocus.delete(id);
  queueMicrotask(() => { if (returnFocus?.isConnected) returnFocus.focus({ preventScroll: true }); });
  if (id === 'add-overlay') { editingId = null; pendingBacklogId = null; }
  if (id === 'day-overlay') {
    const selected=daySheetKey;daySheetKey=null;
    queueMicrotask(()=>document.querySelector(`#cal-grid [data-day="${selected}"]`)?.focus({preventScroll:true}));
  }
  if (id === 'goal-overlay') editingGoalId = null;
}
function anyOpenSheet() {
  return [...pathSheetFocus.keys()].reverse().map(id => document.getElementById(id)).find(o => !o.hidden)
    || [...document.querySelectorAll('.sheet-overlay')].find(o => !o.hidden);
}

/* ---------- ПИКЕРЫ ---------- */
function buildIconPicker(containerId, selectedIcon) {
  const ip = document.getElementById(containerId);
  ip.innerHTML = '';
  // базовые + только те платные, что уже открыты на экране «Аватар»
  HABIT_ICONS.concat(HABIT_ICONS_PAID.filter(i => isOwned('icon', i))).forEach(ic => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'pick' + (ic === selectedIcon ? ' selected' : '');
    b.innerHTML = iconOf(ic);
    b.dataset.icon = ic;
    b.setAttribute('aria-label', 'Иконка');
    b.addEventListener('click', () => selectIn(ip, b));
    ip.appendChild(b);
  });
}
// пикер сцен путника: превью неба/земли + название
function buildScenePicker(containerId, selectedScene) {
  const sp = document.getElementById(containerId);
  sp.innerHTML = '';
  SCENES.forEach(sc => {
    const locked = !isOwned('scene', sc.id);
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'scene-pick' + (sc.id === selectedScene ? ' selected' : '') +
                  (locked ? ' locked' : '');
    b.dataset.scene = sc.id;
    b.setAttribute('aria-label', 'Сцена: ' + sc.name);
    // цвет фигурки задаёт сцена (на снегу — тёмная), как и в самой карточке
    b.style.setProperty('--w-ink', sc.ink || '#F3EDE4');
    // превью — та же сцена, что и в марафоне: небо, рельеф, финиш и фигурка
    // на середине пути. Это стоп-кадр: анимации в пикере выключены (CSS).
    const p = walkerPath(sc, 0.45);
    b.innerHTML = `
      <span class="sp-art">
        <svg class="sp-svg" viewBox="0 0 320 132" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
          <defs>
            <linearGradient id="sp-sky-${containerId}-${sc.id}" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stop-color="${sc.sky[0]}"/>
              <stop offset="0.55" stop-color="${sc.sky[1]}"/>
              <stop offset="1" stop-color="${sc.sky[2]}"/>
            </linearGradient>
          </defs>
          <rect width="320" height="132" fill="url(#sp-sky-${containerId}-${sc.id})"/>
          ${walkerSky(sc)}
          ${walkerTerrain(sc)}
          ${walkerFinish(sc)}
          <g transform="translate(${p.x},${p.y})">${walkerFigure(sc)}</g>
          ${walkerForeground(sc)}
        </svg>
      </span>
      <span class="sp-name">${escapeHtml(sc.name)}</span>
      <span class="scene-status">${locked ? BIT_PRICE.scene + ' бит' : sc.id === selectedScene ? 'Выбрано' : 'Открыто'}</span>`;
    b.setAttribute('aria-pressed', String(sc.id === selectedScene));
    b.addEventListener('click', async () => {
      // закрытая сцена: сначала покупка, и только потом выбор
      if (b.classList.contains('locked')) {
        if (!(await buyCosmetic('scene', sc.id, `сцену «${sc.name}»`))) return;
        b.classList.remove('locked');
        b.querySelector('.lock-price')?.remove();
      }
      selectIn(sp, b);
      sp.querySelectorAll('[data-scene]').forEach(node => {
        node.setAttribute('aria-pressed', String(node === b));
        const owned = isOwned('scene', node.dataset.scene);
        node.querySelector('.scene-status').textContent = !owned ? BIT_PRICE.scene + ' бит' : node === b ? (containerId === 'journey-scene-shop' ? 'Открыто' : 'Выбрано') : 'Открыто';
      });
      updateJourneyForm();
    });
    sp.appendChild(b);
  });
  renderBit();          // шторка марафона открывается — баланс должен быть свежим
}
function buildColorPicker(containerId, selectedColor, onPick) {
  const cp = document.getElementById(containerId);
  cp.innerHTML = '';
  COLORS.forEach(col => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'pick color' + (col === selectedColor ? ' selected' : '');
    b.style.background = col;
    b.dataset.color = col;
    b.setAttribute('aria-label', 'Цвет ' + col);
    b.addEventListener('click', () => { selectIn(cp, b); onPick?.(col); });
    cp.appendChild(b);
  });
}
function buildEmojiGrid(containerId, selected, onPick) {
  const box = document.getElementById(containerId);
  box.innerHTML = '';
  AVA_EMOJIS.forEach(em => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'pick' + (em === selected ? ' selected' : '');
    b.textContent = em;
    b.dataset.emoji = em;
    b.addEventListener('click', () => {
      selectIn(box, b);
      if (onPick) onPick(em);
    });
    box.appendChild(b);
  });
}
function buildPickers() {
  buildIconPicker('icon-picker', HABIT_ICONS[0]);
  buildColorPicker('color-picker', COLORS[0]);
}
// одиночный выбор в пикере: снимаем выделение с ЛЮБОГО выбранного элемента
// контейнера (не только .pick — иначе сцены с классом .scene-pick не сбрасывались
// и выбиралось несколько сразу, а сохранялась всегда первая = пустыня)
function selectIn(container, btn) {
  container.querySelectorAll('.selected').forEach(p => p.classList.remove('selected'));
  btn.classList.add('selected');
}

function updateDaysCount() {
  const el = document.getElementById('days-count');
  if (!el) return;
  const n = selectedDays().length;
  el.textContent = n === 7 ? 'каждый день' : `${n} в неделю`;
}
function buildDayPicker(selected = [0,1,2,3,4,5,6]) {
  const dp = document.getElementById('day-picker');
  dp.innerHTML = '';
  DAY_NAMES.forEach((n, i) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'dpick' + (selected.includes(i) ? ' selected' : '');
    b.textContent = n;
    b.dataset.day = i;
    b.setAttribute('aria-pressed', selected.includes(i));
    b.addEventListener('click', () => {
      b.classList.toggle('selected');
      b.setAttribute('aria-pressed', b.classList.contains('selected'));
      updateDaysCount();
    });
    dp.appendChild(b);
  });
  updateDaysCount();
}
function selectedDays() {
  return [...document.querySelectorAll('#day-picker .dpick.selected')]
    .map(b => Number(b.dataset.day));
}

/* Camera or selected gallery media; the moderator sees the declared source.
   Completion awaits upload or an available proof skip. */
let proofHabit = null, proofStream = null, proofBlob = null, proofType = 'photo';
let proofSource = 'camera', proofSelectionRequest = 0;
let proofFacing = 'user', proofRecorder = null, proofChunks = [], proofRecTimer = null, proofMirrorRAF = null;
let proofRecordStream = null;
let proofSending = false, proofCameraRequest = 0;
let proofPreviewUrl = null, proofReturnFocus = null;

// Шаги экрана: start (выбор), camera (съёмка), preview (проверка снимка).
function proofStep(step) {
  document.getElementById('proof-overlay').dataset.step = step;
  document.getElementById('proof-start').hidden = step !== 'start';
}
function openProofBanner(h, quota = null) {
  proofReturnFocus = document.activeElement;
  proofHabit = h;
  proofBlob = null;
  proofType = 'photo';
  proofSource = 'camera'; proofSelectionRequest++;
  document.getElementById('proof-source').hidden = true;
  document.getElementById('proof-gallery').disabled = false;
  document.getElementById('proof-habit-name').textContent = [h.name || 'Обещание', moneyLine(h)].filter(Boolean).join(' · ');
  const skip = document.getElementById('proof-skip');
  skip.disabled = false;
  skip.hidden = !quota?.remaining;
  if (quota) skip.textContent = `Без фото · осталось ${quota.remaining} из ${quota.limit}`;
  proofShowCapture();
  proofStep('start');
  document.getElementById('proof-start-label').textContent = 'Открыть камеру';
  document.getElementById('proof-overlay').hidden = false;
  document.getElementById('proof-cap').hidden = true;
  document.getElementById('proof-cam-err').hidden = true;
  document.getElementById('proof-upload-error').hidden = true;
  document.getElementById('proof-start').focus();
}

function proofShowCapture() {
  document.getElementById('proof-cam').hidden = false;
  document.getElementById('proof-preview').hidden = true;
  document.getElementById('proof-preview-vid').hidden = true;
  document.getElementById('proof-cap').hidden = false;
  document.getElementById('proof-confirm').hidden = true;
  document.getElementById('proof-rec').hidden = true;
}

async function startProofCam() {
  proofSelectionRequest++;
  proofSource = 'camera';
  stopProofCam();
  proofStep('camera');
  document.getElementById('proof-cap').hidden = false;
  document.getElementById('proof-photo').disabled = true;
  document.getElementById('proof-video').disabled = true;
  const request = ++proofCameraRequest;
  const err = document.getElementById('proof-cam-err');
  err.hidden = true;
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    err.hidden = false;
    err.textContent = 'Камера здесь недоступна. Выбери снимок из галереи.';
    proofStep('start'); document.getElementById('proof-cap').hidden = true;
    return;
  }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: proofFacing }, audio: false
    });
    if (request !== proofCameraRequest || !proofHabit) {
      stream.getTracks().forEach(track => track.stop());
      return;
    }
    proofStream = stream;
    document.getElementById('proof-photo').disabled = false;
    document.getElementById('proof-video').disabled = !window.MediaRecorder;
    const cam = document.getElementById('proof-cam');
    cam.srcObject = proofStream;
    cam.muted = true;
    // фронталку показываем зеркально (селфи-ощущение); результат снимем так же
    cam.classList.toggle('mirror', proofFacing === 'user');
  } catch (e) {
    if (request !== proofCameraRequest || !proofHabit) return;
    err.hidden = false;
    proofStep('start'); document.getElementById('proof-cap').hidden = true;
    document.getElementById('proof-start-label').textContent = 'Попробовать снова';
    // e.name различает причины, которые раньше тонули в одном тексте:
    // NotAllowedError — отказ в разрешении (в т.ч. «залипший» отказ WebView,
    //   который системные Настройки не сбрасывают — помогает только очистка
    //   хранилища приложения); NotFoundError — на устройстве нет камеры/микро-
    //   фона; NotReadableError — камера занята другим приложением.
    const hints = {
      NotAllowedError: 'Нет доступа к камере. Разреши её в настройках сайта или приложения и нажми «Попробовать снова».',
      NotFoundError: 'Камера или микрофон не найдены на этом устройстве.',
      NotReadableError: 'Камера занята другим приложением — закрой его и попробуй снова.',
      OverconstrainedError: 'Не удалось включить выбранную камеру устройства.',
      SecurityError: 'Камера заблокирована настройками безопасности устройства.'
    };
    err.textContent = hints[e.name] || 'Не удалось включить камеру. Попробуй снова или выбери файл из галереи.';
  }
}
function stopProofCam() {
  proofCameraRequest++;
  if (proofRecordStream && proofRecordStream !== proofStream) {
    proofRecordStream.getTracks().forEach(t => t.stop());
  }
  proofRecordStream = null;
  if (proofStream) { proofStream.getTracks().forEach(t => t.stop()); proofStream = null; }
  const camera = document.getElementById('proof-cam');
  if (camera) camera.srcObject = null;
}

function suspendProofCamera() {
  // A completed preview (and an in-flight upload) must survive backgrounding.
  if (!proofHabit || proofBlob) return;
  if (proofRecorder) {
    proofRecorder.onstop = null;
    proofRecorder.ondataavailable = null;
    if (proofRecorder.state !== 'inactive') { try { proofRecorder.stop(); } catch {} }
    proofRecorder = null;
  }
  clearInterval(proofRecTimer); proofRecTimer = null;
  cancelAnimationFrame(proofMirrorRAF); proofMirrorRAF = null;
  proofChunks = [];
  stopProofCam();
  proofShowCapture();
  document.getElementById('proof-flip').disabled = false;
  document.getElementById('proof-video').textContent = '● Видео';
  document.getElementById('proof-cap').hidden = true;
  proofStep('start');
  document.getElementById('proof-start-label').textContent = 'Открыть камеру';
  document.getElementById('proof-cam-err').hidden = false;
  document.getElementById('proof-cam-err').textContent = 'Камера остановлена, пока приложение было в фоне. Включи её снова.';
}

function proofCapturePhoto() {
  const cam = document.getElementById('proof-cam');
  if (!proofHabit || !cam.videoWidth || proofRecorder?.state === 'recording') return;
  const currentHabit = proofHabit, currentRequest = proofCameraRequest;
  const c = document.createElement('canvas');
  c.width = cam.videoWidth; c.height = cam.videoHeight;
  const ctx = c.getContext('2d');
  // зеркалим кадр так же, как превью на фронталке — что видел, то и снял
  if (proofFacing === 'user') { ctx.translate(c.width, 0); ctx.scale(-1, 1); }
  ctx.drawImage(cam, 0, 0);
  c.toBlob(b => {
    if (proofHabit !== currentHabit || proofCameraRequest !== currentRequest) return;
    if (!b) { document.getElementById('proof-cam-err').hidden = false; document.getElementById('proof-cam-err').textContent = 'Не удалось сохранить снимок. Попробуй ещё раз.'; return; }
    proofBlob = b; proofType = 'photo';
    proofShowPreview(URL.createObjectURL(b), 'photo');
  }, 'image/jpeg', 0.85);
}

function proofPickVideoMime() {
  const opts = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm', 'video/mp4'];
  return (window.MediaRecorder && MediaRecorder.isTypeSupported)
    ? (opts.find(m => MediaRecorder.isTypeSupported(m)) || '') : '';
}
async function proofToggleVideo() {
  if (proofRecorder && proofRecorder.state === 'recording') { proofRecorder.stop(); return; }
  if (!proofStream || !window.MediaRecorder) return;
  const activeStream = proofStream;
  document.getElementById('proof-video').disabled = true;
  if (!proofStream.getAudioTracks().length) {
    try {
      const audio = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (proofStream !== activeStream || !proofHabit) { audio.getTracks().forEach(t => t.stop()); return; }
      audio.getAudioTracks().forEach(track => activeStream.addTrack(track));
    } catch {
      if (proofStream !== activeStream || !proofHabit) return;
      toast('Микрофон недоступен. Видео будет без звука.');
    }
  }
  document.getElementById('proof-video').disabled = false;
  document.getElementById('proof-photo').disabled = true;
  document.getElementById('proof-flip').disabled = true;

  // источник записи: фронталку зеркалим через canvas, чтобы видео совпало с превью.
  // если не поддерживается/падает — пишем поток как есть, видео не ломается.
  let recordStream = proofStream;
  const cam = document.getElementById('proof-cam');
  if (proofFacing === 'user' && cam.videoWidth && typeof HTMLCanvasElement.prototype.captureStream === 'function') {
    try {
      const canvas = document.createElement('canvas');
      canvas.width = cam.videoWidth; canvas.height = cam.videoHeight;
      const ctx = canvas.getContext('2d');
      const draw = () => {
        ctx.save(); ctx.translate(canvas.width, 0); ctx.scale(-1, 1);
        ctx.drawImage(cam, 0, 0); ctx.restore();
        proofMirrorRAF = requestAnimationFrame(draw);
      };
      draw();
      const cs = canvas.captureStream(30);
      const audio = proofStream.getAudioTracks()[0];
      if (audio) cs.addTrack(audio);
      recordStream = cs;
    } catch { cancelAnimationFrame(proofMirrorRAF); proofMirrorRAF = null; recordStream = proofStream; }
  }
  proofRecordStream = recordStream;

  proofChunks = [];
  try { proofRecorder = new MediaRecorder(recordStream, { mimeType: proofPickVideoMime() || undefined, videoBitsPerSecond: 2000000, audioBitsPerSecond: 64000 }); }
  catch { cancelAnimationFrame(proofMirrorRAF); proofMirrorRAF = null; if (proofRecordStream !== proofStream) proofRecordStream?.getVideoTracks().forEach(t => t.stop()); proofRecordStream = null; document.getElementById('proof-photo').disabled = false; document.getElementById('proof-flip').disabled = false; toast('Запись видео недоступна. Можно сделать фото.'); return; }
  proofRecorder.ondataavailable = e => { if (e.data && e.data.size) proofChunks.push(e.data); };
  proofRecorder.onstop = () => {
    clearInterval(proofRecTimer);
    cancelAnimationFrame(proofMirrorRAF); proofMirrorRAF = null;
    document.getElementById('proof-rec').hidden = true;
    document.getElementById('proof-photo').disabled = false;
    document.getElementById('proof-flip').disabled = false;
    const b = new Blob(proofChunks, { type: proofRecorder.mimeType || 'video/webm' });
    proofChunks = [];
    proofRecorder = null;
    if (b.size > 10 * 1024 * 1024) { toast('Видео больше 10 МБ. Запиши более короткое видео.'); return; }
    proofBlob = b; proofType = 'video';
    proofShowPreview(URL.createObjectURL(b), 'video');
  };
  proofRecorder.start();
  let t = 0;
  const rec = document.getElementById('proof-rec');
  rec.hidden = false;
  document.getElementById('proof-rec-time').textContent = '0';
  document.getElementById('proof-video').textContent = '■ Стоп';
  proofRecTimer = setInterval(() => {
    t++; document.getElementById('proof-rec-time').textContent = t;
    if (t >= 15 && proofRecorder.state === 'recording') proofRecorder.stop();  // максимум 15с
  }, 1000);
}

function proofShowPreview(url, type) {
  const sourceLabel = document.getElementById('proof-source');
  sourceLabel.textContent = proofSource === 'gallery' ? 'Из галереи, проверяющий увидит эту отметку' : 'Снято камерой приложения';
  sourceLabel.hidden = false;
  // The captured Blob remains available for retry, but live tracks are no
  // longer needed while the user reviews it.
  stopProofCam();
  if (proofPreviewUrl) URL.revokeObjectURL(proofPreviewUrl);
  proofPreviewUrl = url;
  document.getElementById('proof-upload-error').hidden = true;
  document.getElementById('proof-cam').hidden = true;
  document.getElementById('proof-video').textContent = '● Видео';
  const img = document.getElementById('proof-preview');
  const vid = document.getElementById('proof-preview-vid');
  if (type === 'photo') { img.src = url; img.hidden = false; vid.hidden = true; }
  else { vid.src = url; vid.hidden = false; img.hidden = true; }
  proofStep('preview');
  document.getElementById('proof-cap').hidden = true;
  document.getElementById('proof-confirm').hidden = false;
}
function proofRetake() {
  document.getElementById('proof-source').hidden = true;
  proofBlob = null;
  if (proofPreviewUrl) URL.revokeObjectURL(proofPreviewUrl);
  proofPreviewUrl = null;
  const previewVideo = document.getElementById('proof-preview-vid');
  previewVideo.pause(); previewVideo.removeAttribute('src');
  document.getElementById('proof-preview').removeAttribute('src');
  document.getElementById('proof-upload-error').hidden = true;
  proofShowCapture();
  startProofCam();
}

async function proofSelectFile(file) {
  if (!proofHabit || proofSending) return;
  const request = ++proofSelectionRequest, habit = proofHabit;
  const error = document.getElementById('proof-upload-error');
  error.hidden = true;
  const video = ['video/mp4','video/webm','video/quicktime'].includes(file.type);
  if (!video && !['image/jpeg','image/png','image/webp'].includes(file.type)) {
    error.textContent = 'Выбери фото JPEG, PNG, WebP или видео MP4, MOV, WebM. Для HEIC используй копию в JPEG.';
    error.hidden = false; return;
  }
  if (!file.size || file.size > (video ? 10 : 5)*1024*1024) {
    error.textContent = video ? 'Выбери видео до 10 МБ и 15 секунд.' : 'Выбери непустое фото до 5 МБ.';
    error.hidden = false; return;
  }
  const url = URL.createObjectURL(file);
  try {
    await new Promise((resolve,reject)=>{
      const media = document.createElement(video ? 'video' : 'img');
      const timer = setTimeout(()=>finish(Error('Не удалось прочитать файл. Выбери другой.')),10000);
      const finish = err => {
        clearTimeout(timer);media.onload=null;media.onloadedmetadata=null;media.onerror=null;
        media.removeAttribute('src'); if(video)media.load();
        err ? reject(err) : resolve();
      };
      if(video){media.preload='metadata';media.onloadedmetadata=()=>finish(Number.isFinite(media.duration)&&media.duration>0&&media.duration<=15.1 ? null : Error('Видео должно быть не длиннее 15 секунд.'));}
      else media.onload=()=>finish(media.naturalWidth>0 ? null : Error('Не удалось открыть фото.'));
      media.onerror=()=>finish(Error('Этот файл не удалось открыть. Выбери другой формат.'));
      media.src=url;
    });
    if(request!==proofSelectionRequest || habit!==proofHabit || proofSending)return;
    if(proofRecorder){proofRecorder.onstop=null;proofRecorder.ondataavailable=null;if(proofRecorder.state!=='inactive')proofRecorder.stop();proofRecorder=null;}
    clearInterval(proofRecTimer);cancelAnimationFrame(proofMirrorRAF);proofChunks=[];
    proofBlob=file;proofType=video?'video':'photo';proofSource='gallery';
    document.getElementById('proof-cam-err').hidden=true;
    proofShowPreview(URL.createObjectURL(file),proofType);
  } catch(e) {
    if(request===proofSelectionRequest&&habit===proofHabit){error.textContent=e.message;error.hidden=false;}
  } finally { URL.revokeObjectURL(url); }
}

async function proofSend() {
  if (!proofBlob || !proofHabit || proofSending) return;
  const uploadError = document.getElementById('proof-upload-error');
  uploadError.hidden = true;
  const maxProofBytes = (proofType === 'video' ? 10 : 5) * 1024 * 1024;
  if (!proofBlob.size || proofBlob.size > maxProofBytes) {
    uploadError.textContent = proofBlob.size ? (proofType === 'video' ? 'Видео больше 10 МБ. Пересними более короткое видео.' : 'Фото больше 5 МБ. Пересними фото.') : 'Файл пуст. Пересними момент.';
    uploadError.hidden = false; return;
  }
  if (!API || !authToken) { toast('Для отправки фото нужен аккаунт.'); return; }
  const h = proofHabit;
  const q = new URLSearchParams({ habitId: h.id, day: TODAY, type: proofType, name: h.name || '', source: proofSource });
  const mime = proofBlob.type || (proofType === 'video' ? 'video/webm' : 'image/jpeg');
  const blob = proofBlob;
  proofSending = true;
  const controls = ['proof-send', 'proof-retake', 'proof-skip', 'proof-close', 'proof-gallery'];
  controls.forEach(id => document.getElementById(id).disabled = true);
  document.getElementById('proof-send').textContent = 'Отправляем…';
  document.getElementById('proof-send').setAttribute('aria-busy', 'true');
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 30000);
  try {
    const headers = { 'Content-Type': mime, 'X-Time-Zone': clientTimeZone, ...(window.DisbitClientHeaders || {}) };
    if (authToken) headers.Authorization = 'Bearer ' + authToken;
    const r = await fetch(API + '/proofs?' + q.toString(), { method: 'POST', headers, body: blob, signal: controller.signal });
    if (!r.ok) throw new Error(r.status === 413 ? (proofType === 'video' ? 'Видео больше 10 МБ.' : 'Фото больше 5 МБ.') : (await r.json().catch(() => ({}))).error || 'Не удалось отправить файл.');
    proofSending = false;
    closeProofBanner('sent');
  } catch (error) {
    uploadError.textContent = (error.name === 'AbortError' ? 'Загрузка прервалась по тайм-ауту.' : error.message) + ' Снимок остался в этом окне. Повтори отправку.';
    uploadError.hidden = false;
  } finally {
    clearTimeout(timeout);
    proofSending = false;
    controls.forEach(id => document.getElementById(id).disabled = false);
    document.getElementById('proof-send').textContent = uploadError.hidden ? 'Отправить' : 'Повторить';
    document.getElementById('proof-send').removeAttribute('aria-busy');
  }
}

async function proofSkip() {
  if (proofSending || !proofHabit) return;
  proofSending = true;
  const button = document.getElementById('proof-skip'); button.disabled = true;
  const result = await apiCallStrict('POST', '/proofs/skip', {habitId:proofHabit.id, day:TODAY});
  proofSending = false;
  if (result.error) { toast(result.error); button.disabled = false; return; }
  closeProofBanner('skipped');
}

function closeProofBanner(result = '') {
  if (proofSending) return;
  const authorized = typeof result === 'string' ? result : '';      // из onclick приходит событие
  proofSelectionRequest++;
  if (proofRecorder) proofRecorder.onstop = null;
  if (proofRecorder && proofRecorder.state === 'recording') { try { proofRecorder.stop(); } catch {} }
  clearInterval(proofRecTimer);
  cancelAnimationFrame(proofMirrorRAF); proofMirrorRAF = null;
  stopProofCam();
  if (proofPreviewUrl) URL.revokeObjectURL(proofPreviewUrl);
  proofPreviewUrl = null;
  const previewVideo = document.getElementById('proof-preview-vid');
  previewVideo.pause(); previewVideo.removeAttribute('src');
  document.getElementById('proof-preview').removeAttribute('src');
  proofChunks = [];
  const fromBot = window.DisbitTelegram?.proofFromBot;
  if (fromBot) {
    window.DisbitTelegram.proofFromBot = null;
    // Снимок по ссылке из бота уже на сервере: сразу отмечаем обещание.
    const h = proofHabit;
    if (authorized && h?.id === fromBot && !isDoneToday(h) && h.goal.type !== 'count') queueMicrotask(() => markToday(h, true));
  }
  proofHabit = null; proofBlob = null; proofRecorder = null;
  document.getElementById('proof-flip').disabled = false;
  document.getElementById('proof-video').textContent = '● Видео';
  document.getElementById('proof-overlay').hidden = true;
  if (proofGateResolve) { const resolve = proofGateResolve; proofGateResolve = null; resolve(authorized); }
  queueMicrotask(() => { if (proofReturnFocus?.isConnected) proofReturnFocus.focus({ preventScroll: true }); });
}

function wireProof() {
  const $ = id => document.getElementById(id);
  if (!$('proof-overlay')) return;
  $('proof-photo').onclick = proofCapturePhoto;
  $('proof-video').onclick = proofToggleVideo;
  $('proof-retake').onclick = proofRetake;
  $('proof-send').onclick = proofSend;
  $('proof-gallery').onclick = () => { if (!proofSending) $('proof-file').click(); };
  $('proof-file').onchange = async event => {
    const file = event.target.files?.[0]; event.target.value = '';
    if (file) await proofSelectFile(file);
  };
  $('proof-skip').onclick = proofSkip;
  $('proof-flip').onclick = () => { proofFacing = proofFacing === 'user' ? 'environment' : 'user'; startProofCam(); };
  document.addEventListener('visibilitychange', () => { if (document.hidden) suspendProofCamera(); });
  window.addEventListener('pagehide', suspendProofCamera);
}

/* ---------- First-launch introduction, completed once per device ---------- */
const INTRO_KEY = 'disbit_intro_v1';

function introYears(hours) {
  const lose = Math.max(1, Math.round(hours * 2.5));   // лет в телефон за ~60 лет
  const gain = Math.max(1, Math.round(lose * 0.4));    // сколько реально вернуть дисциплиной
  return { lose, gain };
}
// плавный счёт от 0 до value за ms — драматичный вылет числа
function countUp(el, value, ms = 1100) {
  if (!el) return;
  const start = performance.now();
  const step = now => {
    const t = Math.min(1, (now - start) / ms);
    const eased = 1 - Math.pow(1 - t, 3);              // ease-out
    el.textContent = Math.round(eased * value);
    if (t < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

function openIntro(done) {
  window.DisbitIntro.open({
    initial: profile.intro || {},
    onFinish(answers) {
      profile.intro = { ...profile.intro, ...answers };
      saveJson(PROFILE_KEY, profile);
      localStorage.setItem(INTRO_KEY, '1');
      done?.();
    }
  });
}

/* ---------- ОНБОРДИНГ (3 экрана в первый запуск) ---------- */
const ONBOARD_KEY = 'disbit_onboard_v1';
// код приглашения, по которому пришли без входа — примем сразу после регистрации
const PENDING_JOIN_KEY = 'disbit_pending_join_v1';
function openOnboarding(done) {
  const box = document.getElementById('onboard');
  const slidesWrap = document.getElementById('ob-slides');
  const slides = [...slidesWrap.querySelectorAll('.ob-slide')];
  const dotsBox = document.getElementById('ob-dots');
  const nextBtn = document.getElementById('ob-next');
  if (!box || !slides.length) { done?.(); return; }

  let i = 0;
  dotsBox.innerHTML = slides.map((_, k) => `<i class="ob-dot ${k === 0 ? 'on' : ''}"></i>`).join('');
  const dots = [...dotsBox.querySelectorAll('.ob-dot')];

  const show = n => {
    i = Math.max(0, Math.min(slides.length - 1, n));
    slidesWrap.style.transform = `translateX(${-i * 100}%)`;
    dots.forEach((d, k) => d.classList.toggle('on', k === i));
    nextBtn.textContent = i === slides.length - 1 ? 'Начать' : 'Далее';
    document.getElementById('ob-back').disabled = i === 0;
    slides.forEach((slide,k)=>{slide.inert=k!==i;slide.setAttribute('aria-hidden',String(k!==i));});
  };
  const finish = () => {
    localStorage.setItem(ONBOARD_KEY, '1');
    box.hidden = true;
    document.querySelector('.app').inert = false;
    done?.();
  };

  box.hidden = false;
  show(0);
  nextBtn.onclick = () => (i === slides.length - 1 ? finish() : show(i + 1));
  document.getElementById('ob-back').onclick = () => show(i - 1);
  document.querySelector('.app').inert = true;
  document.getElementById('ob-skip').onclick = finish;

  // свайп пальцем между экранами
  let x0 = null;
  slidesWrap.ontouchstart = e => { x0 = e.touches[0].clientX; };
  slidesWrap.ontouchend = e => {
    if (x0 === null) return;
    const dx = e.changedTouches[0].clientX - x0;
    if (dx < -40) show(i + 1);
    else if (dx > 40) show(i - 1);
    x0 = null;
  };
}

/* ---------- ПЕРЕКЛЮЧАТЕЛЬ (порт AppleSwitch на ваниль) ----------
   Оригинал на motion/react; здесь то же поведение без React:
   • клик переключает;
   • ползунок можно ПОТЯНУТЬ — на отпускании доводится к ближнему краю;
   • при нажатии «капля» растягивается (класс .grabbing);
   • клик, который браузер шлёт сразу после перетаскивания, гасим. */
const SWITCH_TRAVEL = 22;            // 62 − 32 − 4*2, метрики размера md из оригинала

function setSwitchPosition(el, px) {
  const value = Math.min(SWITCH_TRAVEL, Math.max(0, Number(px) || 0));
  el._switchPosition = value;
  const thumb = el.querySelector('.as-thumb');
  if (thumb) thumb.style.transform = `translate(${value}px, -50%)`;
}

function initSwitch(el, onChange) {
  if (!el || el.dataset.asWired) return;
  el.dataset.asWired = '1';

  let pointerId = null, startX = 0, startThumb = 0, dragging = false, suppressClick = false;
  const isOn = () => el.getAttribute('aria-checked') === 'true';
  const setX = px => setSwitchPosition(el, px);
  const curX = () => el._switchPosition || 0;

  const apply = (on, notify) => {
    el.setAttribute('aria-checked', String(on));
    setX(on ? SWITCH_TRAVEL : 0);
    if (notify) onChange?.(on);
  };
  setX(isOn() ? SWITCH_TRAVEL : 0);          // стартовое положение без анимации

  el.addEventListener('pointerdown', e => {
    if (el.disabled) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    el.setPointerCapture(e.pointerId);
    pointerId = e.pointerId;
    startX = e.clientX;
    startThumb = isOn() ? SWITCH_TRAVEL : 0;
    dragging = false;
    el.classList.add('grabbing');
  });

  el.addEventListener('pointermove', e => {
    if (pointerId === null || e.pointerId !== pointerId) return;
    const dx = e.clientX - startX;
    if (Math.abs(dx) > 3) {
      dragging = true;
      el.classList.add('dragging');          // снимает доводчик: идём за пальцем
    }
    if (!dragging) return;
    e.preventDefault();
    setX(Math.min(SWITCH_TRAVEL, Math.max(0, startThumb + dx)));
  });

  const finish = (e, cancelled = false) => {
    if (pointerId === null) return;
    if (e?.pointerId != null && el.hasPointerCapture?.(e.pointerId)) {
      el.releasePointerCapture(e.pointerId);
    }
    pointerId = null;
    el.classList.remove('grabbing', 'dragging');
    if (!dragging) return;                   // это был обычный клик — обработает click
    dragging = false;
    if (cancelled) { setX(isOn() ? SWITCH_TRAVEL : 0); return; }
    suppressClick = true;
    const next = curX() >= SWITCH_TRAVEL / 2;
    apply(next, next !== isOn());
  };
  el.addEventListener('pointerup', e => finish(e));
  el.addEventListener('pointercancel', e => finish(e, true));

  el.addEventListener('click', () => {
    if (el.disabled) return;
    if (suppressClick) { suppressClick = false; return; }
    apply(!isOn(), true);                    // сюда же приходят Space/Enter с клавиатуры
  });

  // клик по подписи строки тоже переключает — как <label> в оригинале.
  // Клики по самому переключателю пропускаем, иначе сработает дважды.
  const row = el.closest('.setting-row');
  if (row) {
    row.addEventListener('click', e => {
      if (el.disabled || e.target.closest('.aswitch')) return;
      el.click();
    });
  }
}

/* ---------- БЛОКИРОВКА: на сколько ---------- */
const LOCK_MINUTES_DEFAULT = 60;
function lockMinutesValue() {
  const raw = Number(document.getElementById('f-lock-mins')?.value) || LOCK_MINUTES_DEFAULT;
  return Math.max(15, Math.min(1440, Math.round(raw / 15) * 15));   // 15 мин … сутки
}
// 60 → «1 ч», 90 → «1 ч 30 мин», 45 → «45 мин»
function formatLock(mins) {
  const m = Math.max(0, Number(mins) || 0);
  if (!m) return '';
  const h = Math.floor(m / 60), rest = m % 60;
  if (!h) return `${rest} мин`;
  return rest ? `${h} ч ${rest} мин` : `${h} ч`;
}
/* Склонение существительного при числе: plural(3, 'шаг','шага','шагов') → 'шага'.
   Раньше писали `n === 1 ? 'шаг' : 'шага'` — на 5 получалось «5 шага». */
function plural(n, one, few, many) {
  const abs = Math.abs(n) % 100, last = abs % 10;
  if (abs > 10 && abs < 20) return many;   // 11–19 всегда «шагов»
  if (last === 1) return one;
  if (last >= 2 && last <= 4) return few;
  return many;
}
// подпись рядом с полем показывает человекочитаемую длительность
function updateLockSuffix() {
  const el = document.getElementById('f-lock-suffix');
  if (el) el.textContent = `мин — это ${formatLock(lockMinutesValue())} за пропуск`;
}

/* ---------- «СКОЛЬКО ДНЕЙ В НЕДЕЛЮ» (гибкий режим) ---------- */
let wtValue = 0;                       // 0 = выкл, строго по дням недели
function setWeekTarget(n, animate = true) {
  wtValue = Math.max(0, Math.min(7, n));
  const card = document.getElementById('wt-card');
  const count = document.getElementById('wt-count');
  if (!card || !count) return;

  const on = wtValue > 0;
  card.classList.toggle('off', !on);
  document.getElementById('day-picker').classList.toggle('dimmed', on);
  document.querySelectorAll('#day-picker button').forEach(button => button.disabled = on);
  document.getElementById('wt-minus').disabled = wtValue <= 1;      // режим меняется только переключателем
  document.getElementById('wt-plus').disabled = wtValue >= 7;

  // при открытии шторки показываем значение без анимации: снимаем прошлое
  // состояние счётчика (именно delete — присваивание undefined положило бы
  // в data-атрибут строку "undefined", и она бы улетала в анимации)
  if (!animate) delete count.dataset.acValue;
  animateCount(count, on ? wtValue : '—');
  updateHabitForm();
}
function wireWeekTarget() {
  const minus = document.getElementById('wt-minus');
  const plus = document.getElementById('wt-plus');
  if (!minus || !plus) return;
  minus.addEventListener('click', () => setWeekTarget(Math.max(1, wtValue - 1)));
  plus.addEventListener('click', () => setWeekTarget(wtValue + 1));
}

function wireSeg(segId, onChange) {
  const seg = document.getElementById(segId);
  seg.querySelectorAll('.seg-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      seg.querySelectorAll('.seg-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      if (onChange) onChange(btn);
    });
  });
}
function segValue(segId, attr) {
  return document.querySelector(`#${segId} .seg-btn.active`).dataset[attr];
}

/* ---------- ДЕНЕЖНОЕ УСЛОВИЕ (раздел 6 соглашения) ----------
   Работает, только когда сервер подключил ЮKassa. Без отметки штраф деньгами —
   запись в журнале; с отметкой — неустойка из депозита со следующего дня. */
function acceptedMoneyTerms(id) {
  return id ? (wallet?.terms || []).find(t => t.habitId === id) : null;
}
/* Деньги включаются отдельным шагом: сумма и явное согласие. Без согласия
   обещание остаётся без денег. */
function updateMoneyTerms() {
  const $ = id => document.getElementById(id);
  const box = $('money-terms'), row = $('money-terms-row'), check = $('f-money-accept'), state = $('money-terms-state');
  const accepted = acceptedMoneyTerms(editingId);
  const live = !!(API && authToken && wallet?.payments?.live);
  const amount = Math.max(0, Number($('f-amount').value) || 0);
  const lock = segValue('stake-mode', 'stake') === 'lock';
  const canLock = !!window.DisbitBlocking?.ready?.();
  $('stake-mode').hidden = !canLock && !lock;
  $('lock-unavailable').hidden = $('stake-mode').hidden;
  $('money-step-title').textContent = accepted ? 'Деньги' : 'Добавить деньги';
  $('add-overlay').classList.toggle('terms-locked', !!accepted);
  $('terms-lock-note').hidden = !accepted;
  if (accepted) $('terms-lock-note').textContent = `${scheduleText(habits.find(h => h.id === editingId))}. Дни, минимум и счётчик закреплены денежным условием. Чтобы изменить их, создай новое обещание.`;
  const status = text => { $('money-step-state').textContent = text; };
  if (lock) { status('Блокировка приложений'); return; }
  row.hidden = !!accepted; $('no-stake').hidden = !!accepted || !amount; $('f-amount').disabled = !!accepted;
  box.hidden = !live && !accepted;
  if (accepted) {
    check.checked = false;
    state.textContent = `${rub(accepted.amount)} из депозита за каждый пропуск, с ${formatDayLong(accepted.effectiveDay)}.`;
    status(`${rub(accepted.amount)} за пропуск`);
    enhanceHoldButton($('btn-save'), false);
    return;
  }
  if (!live) {
    check.checked = false; $('f-amount').value = 0;
    state.textContent = !API || !authToken ? 'Деньги доступны после входа в аккаунт.' : 'Сейчас деньги недоступны. Обещание будет без денег.';
    status('Сейчас без денег');
    enhanceHoldButton($('btn-save'), false);
    return;
  }
  let startDate = addDays(wallet.accountDay ? keyToDate(wallet.accountDay) : new Date(), 1);
  if (wtValue > 0) startDate = addDays(startDate, (7 - dayIdx(startDate)) % 7);
  const start = startDate.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' });
  const schedule = wtValue > 0 ? `${wtValue} ${plural(wtValue, 'день', 'дня', 'дней')} в неделю` : selectedDays().length === 7 ? 'каждый день' : selectedDays().map(i => DAY_NAMES[i]).join(', ') || 'выбери дни';
  $('money-terms-text').textContent =
    `Соглашаюсь: с ${start} за пропуск${wtValue > 0 ? ', когда норма недели уже недостижима,' : ''} из депозита списывается неустойка ${amount} ₽ в пользу Исполнителя. Расписание: ${schedule}. ` +
    `Списание после окончания дня${wallet.accountZone ? ` (${zoneText(wallet.accountZone)})` : ''}. Полная отметка с фото, видео или без фото из лимита, а также минимум и пропуск дня отменяют списание. ` +
    'Оспорить можно 30 дней: disbitx1@gmail.com.';
  const legalOk = wallet?.legal?.current !== false, valid = legalOk && amount >= 10 && Number.isSafeInteger(amount);
  row.hidden = !amount;
  // Согласие относится к конкретным условиям: изменились условия, галочка снимается.
  const agreementKey = JSON.stringify([editingId, start, wallet.accountZone, $('f-name').value, $('f-unit').value, amount, wtValue, selectedDays(), segValue('goal-type', 'goal'), $('f-target').value, $('f-min').value]);
  if (check.dataset.termsKey !== agreementKey) check.checked = false;
  check.dataset.termsKey = agreementKey;
  check.dataset.effectiveDay = dateKey(startDate);
  check.disabled = !valid;
  if (!valid) check.checked = false;
  state.textContent = !legalOk ? 'Сначала прими новую редакцию соглашения: Профиль, Депозит.'
    : amount && amount < 10 ? 'Сумма от 10 ₽.'
    : `Деньги спишутся только из депозита. Свободно ${rub(wallet.balance)}.`;
  status(check.checked ? `${amount} ₽ за пропуск с ${formatDayLong(dateKey(startDate))}` : amount ? 'Нужно согласие' : 'Сейчас без денег');
  // Удерживать кнопку нужно, только когда включаются деньги.
  enhanceHoldButton($('btn-save'), check.checked);
}
function formatDayLong(day) {
  const d = new Date(day + 'T12:00:00Z');
  return Number.isNaN(d.valueOf()) ? day : d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', timeZone: 'UTC' });
}

/* ---------- ФОРМА ОБЕЩАНИЯ ---------- */
function openAddSheet(preset = null) {
  editingId = null;
  document.getElementById('add-title').textContent = 'Новое обещание';
  document.getElementById('btn-save').textContent = 'Создать';
  resetAddForm();
  if (preset) {
    document.getElementById('f-name').value = preset.name;
    document.getElementById('f-min').value = preset.min || '';
    setPickSelected('icon-picker', 'icon', preset.icon);
    habitIconChosen = true;
    if (preset.goal) {
      setSegActive('goal-type', 'goal', 'count');
      document.getElementById('count-fields').hidden = false;
      document.getElementById('f-target').value = preset.goal.target;
      document.getElementById('f-unit').value = preset.goal.unit;
    }
  } else restoreHabitDraft('new');
  document.getElementById('f-money-accept').checked = false;
  window.DisbitBlocking?.syncLockForm();
  updateHabitForm(); updateMoneyTerms();
  openSheet('add-overlay');
  if (!preset) document.getElementById('f-name').focus();
  // Свежий остаток и условия нужны до того, как откроют шаг «Добавить деньги».
  if (API && authToken && !wallet && !walletLoading) void loadWallet().then(updateMoneyTerms);
}

function openEditSheet(id) {
  const h = habits.find(x => x.id === id);
  if (!h) return;
  editingId = id;
  document.getElementById('add-title').textContent = 'Изменить обещание';
  document.getElementById('btn-save').textContent = 'Сохранить';

  document.querySelectorAll('#add-overlay details').forEach(node => { node.open = false; });
  habitIconChosen = true;
  buildPickers();
  setPickSelected('icon-picker', 'icon', h.icon);
  setPickSelected('color-picker', 'color', h.color);
  buildDayPicker(h.schedule);
  setWeekTarget(Number(h.weekTarget) || 0, false);
  document.getElementById('f-name').value = h.name;
  document.getElementById('f-min').value = h.min || '';

  setSegActive('goal-type', 'goal', h.goal.type);
  document.getElementById('count-fields').hidden = h.goal.type !== 'count';
  document.getElementById('f-target').value = h.goal.target || 5;
  document.getElementById('f-unit').value = h.goal.unit || '';

  setSegActive('stake-mode', 'stake', h.stake.mode);
  const isMoney = h.stake.mode === 'money';
  document.getElementById('stake-money').hidden = !isMoney;
  document.getElementById('stake-lock').hidden = isMoney;
  if (isMoney) {
    const terms = acceptedMoneyTerms(id);
    document.getElementById('f-amount').value = terms ? terms.amount / 100 : 0;      // без условия денег нет
  } else {
    document.getElementById('f-apps').value = (h.stake.apps || []).join(', ');
    document.getElementById('f-lock-mins').value = h.stake.minutes || LOCK_MINUTES_DEFAULT;
    updateLockSuffix();
  }

  restoreHabitDraft(id);
  document.getElementById('f-money-accept').checked = false;
  window.DisbitBlocking?.syncLockForm();
  updateHabitForm(); updateMoneyTerms();
  openSheet('add-overlay');
}

function setPickSelected(containerId, attr, value) {
  document.getElementById(containerId)
    .querySelectorAll('.pick')
    .forEach(p => p.classList.toggle('selected', p.dataset[attr] === value));
}
function setSegActive(segId, attr, value) {
  document.getElementById(segId)
    .querySelectorAll('.seg-btn')
    .forEach(b => b.classList.toggle('active', b.dataset[attr] === value));
}
function resetAddForm() {
  habitIconChosen = false;
  document.querySelectorAll('#add-overlay details').forEach(node => { node.open = false; });
  document.querySelectorAll('#add-overlay [aria-invalid]').forEach(el => el.removeAttribute('aria-invalid'));
  document.getElementById('f-name').value = '';
  document.getElementById('f-target').value = 5;
  document.getElementById('f-unit').value = '';
  document.getElementById('f-amount').value = 0;
  document.getElementById('f-apps').value = '';
  document.getElementById('f-lock-mins').value = LOCK_MINUTES_DEFAULT;
  updateLockSuffix();
  document.getElementById('f-min').value = '';
  buildPickers();
  buildDayPicker();
  setWeekTarget(0, false);
  ['goal-type','stake-mode'].forEach(id => {
    const seg = document.getElementById(id);
    seg.querySelectorAll('.seg-btn').forEach((b, i) => b.classList.toggle('active', i === 0));
  });
  document.getElementById('count-fields').hidden = true;
  document.getElementById('stake-money').hidden = false;
  document.getElementById('stake-lock').hidden = true;
}

async function submitHabit() {
  if (habitFormSaving) return;
  document.getElementById('habit-form-error').hidden = true;
  const name = document.getElementById('f-name').value.trim();
  if (!name) { habitFormError('Введи название обещания.', 'f-name'); return; }

  // в гибком режиме конкретные дни не важны — обещание доступно в любой день
  const weekTarget = wtValue;
  const schedule = weekTarget > 0 ? [0,1,2,3,4,5,6] : selectedDays();
  if (!weekTarget && !schedule.length) {
    habitFormError('Выбери хотя бы один день недели.', 'day-picker');
    return;
  }

  const goalType = segValue('goal-type', 'goal');
  const stakeMode = segValue('stake-mode', 'stake');
  const stakeValue = document.getElementById('f-amount');
  const accepted = acceptedMoneyTerms(editingId);
  const amount = Number(stakeValue.value) || 0;
  if (stakeMode === 'money' && !accepted && (stakeValue.validity.badInput || !Number.isSafeInteger(amount) || amount < 0)) {
    habitFormError('Укажи целую сумму в рублях или выбери «Без денег».', 'f-amount'); return;
  }
  if (stakeMode === 'money' && !accepted && amount > 0 && !document.getElementById('f-money-accept').checked) {
    habitFormError(amount < 10 ? 'Сумма от 10 ₽. Или выбери «Без денег».' : 'Поставь галочку согласия или выбери «Без денег».', amount < 10 ? 'f-amount' : 'f-money-accept'); return;
  }
  if (stakeMode === 'lock' && !window.DisbitBlocking?.ready() && !habits.some(h => h.id === editingId && h.stake.mode === 'lock')) {
    toast('Блокировка приложений пока недоступна'); return;
  }

  const data = {
    name,
    // цвет или иконка из старой палитры не выделены в пикере — сохраняем прежние
    icon: document.querySelector('#icon-picker .selected')?.dataset.icon || habits.find(x => x.id === editingId)?.icon || HABIT_ICONS[0],
    color: document.querySelector('#color-picker .selected')?.dataset.color || habits.find(x => x.id === editingId)?.color || COLORS[0],
    schedule,
    weekTarget,
    min: document.getElementById('f-min').value.trim(),
    goal: {
      type: goalType,
      target: goalType === 'count' ? Math.max(1, Number(document.getElementById('f-target').value) || 1) : 1,
      unit: goalType === 'count' ? document.getElementById('f-unit').value.trim() : ''
    },
    stake: stakeMode === 'money'
      ? {
          mode: 'money',
          amount: accepted ? accepted.amount / 100 : amount,
          recipient: 'creators'
        }
      : {
          mode: 'lock',
          minutes: lockMinutesValue(),
          apps: document.getElementById('f-apps').value
            .split(',').map(s => s.trim()).filter(Boolean)
        }
  };

  const old = habits.find(h => h.id === editingId);
  const draftKey = editingId || 'new';
  const moneyAccept = stakeMode === 'money' && !accepted && amount > 0;
  const consent = moneyAccept ? {
    rule: 'minimum-v1', accountZone:wallet?.accountZone, effectiveDay: document.getElementById('f-money-accept').dataset.effectiveDay,
    amount: data.stake.amount * 100, weekTarget: data.weekTarget, schedule: [...data.schedule],
    goalType: data.goal.type, goalTarget: data.goal.target
  } : null;
  const h = old ? { ...old, ...data } : { id: 'h' + Date.now(), ...data, createdAt: TODAY, counts: {}, history: {} };
  const savingToken = authToken;
  habitFormSaving = true;
  const saveButton = document.getElementById('btn-save');
  let label = saveButton.textContent;
  saveButton.disabled = true; saveButton.setAttribute('aria-busy', 'true'); saveButton.textContent = 'Сохраняем…';
  document.getElementById('btn-cancel').disabled = true;
  let succeeded = false;
  try {
    if (API && authToken) {
      const result = await apiCallStrict(old ? 'PUT' : 'POST', old ? `/habits/${h.id}` : '/habits', h);
      if (savingToken !== authToken) return;
      if (result.error) { habitFormError(result.error + ' Данные формы сохранены. Повтори попытку.'); return; }
    }
    if (old) Object.assign(old, data);
    else habits.push(h);
    // идея из бэклога стала обещанием — убираем её из списка
    if (pendingBacklogId) {
      backlog = backlog.filter(x => x.id !== pendingBacklogId);
      saveJson(BACKLOG_KEY, backlog);
      pendingBacklogId = null;
    }
    save(); succeeded = true;
    if (moneyAccept) {
      const terms = await apiCallStrict('POST', '/wallet/terms', { habitId: h.id, accept: true, consent });
      if (savingToken !== authToken) return;
      if (terms.error) {
        editingId = h.id;
        discardHabitDraft(draftKey);
        document.getElementById('f-money-accept').checked = false;
        await loadWallet();
        if (savingToken !== authToken) return;
        if (!acceptedMoneyTerms(h.id)) {
          label = 'Сохранить';
          updateMoneyTerms();
          updateHabitForm();
          habitFormError('Обещание сохранено. Деньги не включены. ' + terms.error + ' Проверь условия и поставь галочку заново.');
          return;
        }
        toast('Деньги включены');
      }
      else {
        toast(`Деньги включены: ${rub(terms.amount)} за пропуск с ${formatDayLong(terms.effectiveDay)}`);
        loadWallet();
      }
    }
  } finally {
    habitFormSaving = false;
    saveButton.disabled = false; saveButton.removeAttribute('aria-busy'); saveButton.textContent = label;
    document.getElementById('btn-cancel').disabled = false;
  }
  if (succeeded) {
    closeSheet('add-overlay'); discardHabitDraft(draftKey); render();
    if (!old && !moneyAccept) toast('Обещание создано');
  }
}

/* ---------- ИТОГ ДНЯ (СИМУЛЯЦИЯ, вручную) ---------- */
/* итог дня по марафонам: сколько шагов сделано сегодня и что стоит на кону.
   Пропуск бьёт не только рублём — путник сегодня не сдвинется с места. */
function marathonSummaryHtml() {
  const list = goals.filter(isMarathon);
  if (!list.length) return '';

  const rows = list.map(g => {
    const total = g.steps;
    const done = Math.min(stepsDone(g), total);
    const scheduled = marathonHabits(g).filter(isScheduledToday);
    const madeToday = scheduled.filter(isDoneToday).length;
    const pending = scheduled.length - madeToday;
    const streak = marathonStreak(g);

    // дошёл — хвалим; идёт с непройденными на сегодня — путник стоит; иначе — плюс шаги
    const status = goalPct(g) >= 100
      ? `<b style="color:var(--primary)">финиш пройден — путник дошёл 🎉</b>`
      : pending > 0
        ? `<b style="color:var(--danger)">путник стоит: не выполнено ${pending} ${plural(pending, 'обещание', 'обещания', 'обещаний')}</b>`
        : `<b style="color:var(--primary)">+${madeToday} ${plural(madeToday, 'шаг', 'шага', 'шагов')} сегодня</b>`;

    return `
      <div class="summary-row">
        <span class="big">${iconOf(g.icon)}</span>
        <div>
          <div>${escapeHtml(g.name)}</div>
          ${status}
          <div class="ledger-day">${done} / ${total} ${plural(total,"шаг","шага","шагов")}${streak ? ` · серия ${streak} дн.` : ''}</div>
        </div>
      </div>`;
  }).join('');

  return `<h3 class="section-title" style="margin-top:18px">Марафон</h3>${rows}`;
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, c =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
/* Цвет приходит из ЧУЖОГО профиля (друг сам пишет свой стейт) и подставляется
   в атрибут style. Сырым пускать нельзя: кавычка в значении закрывает атрибут,
   дальше дописывается обработчик события — и чужой скрипт выполняется в твоём
   origin, вместе с доступом к токену сессии. Пропускаем только настоящий цвет. */
function safeColor(c) {
  return /^#[0-9a-f]{3,8}$/i.test(String(c || '')) ? String(c) : 'var(--surface-2)';
}
function createDayLabelFormatter() {
  return new Intl.DateTimeFormat('ru-RU', { weekday: 'short', day: 'numeric', month: 'long' });
}
let dayLabelFormatter = createDayLabelFormatter();
function formatDay(key) {
  return dayLabelFormatter.format(keyToDate(key));
}

/* ---------- НАТИВНАЯ ОБОЛОЧКА (Capacitor) ----------
   Всё через window.Capacitor.Plugins: в браузере плагинов нет, каждая функция
   молча выходит, и веб-версия работает ровно как раньше. */

function nativePlugin(name) {
  return isNativeApp ? (window.Capacitor?.Plugins?.[name] || null) : null;
}

/* Приглашение: системное меню «Поделиться». В приложении — плагин Share
   (в Android WebView нет navigator.share), в браузере — Web Share API,
   иначе копируем текст вместе со ссылкой, чтобы сообщение не было голой ссылкой. */
async function shareInvite(data) {
  const Share = nativePlugin('Share');
  try {
    if (window.DisbitPlatform?.share && await window.DisbitPlatform.share(data)) return;
    if (Share) { await Share.share({ title: data.title, text: data.text, url: data.url, dialogTitle: 'Позвать друга' }); return; }
    if (navigator.share) { await navigator.share(data); return; }
  } catch (error) {
    if (error?.name === 'AbortError' || /cancel/i.test(String(error?.message || error))) return;
  }
  await copyText(`${data.text}\n${data.url}`, 'Приглашение скопировано, отправь его другу');
}

/* Статус-бар красим в фон текущей темы. Цвет берём из вычисленного --bg, а не
   из таблицы в коде: тем восемь, и любая новая подхватится сама. */
function isLightBg(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex).trim());
  if (!m) return false;
  const n = parseInt(m[1], 16);
  const r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255 > 0.55;   // яркость по sRGB
}
async function applyStatusBar() {
  const SB = nativePlugin('StatusBar');
  if (!SB) return;
  const bg = getComputedStyle(document.documentElement)
    .getPropertyValue('--bg').trim() || '#0C1422';
  try {
    // На Android не прокручиваем содержимое под системные часы и индикаторы.
    if (window.Capacitor?.getPlatform?.() === 'android') {
      await SB.setOverlaysWebView({ overlay: false });
    }
    await SB.setBackgroundColor({ color: bg });
    // У плагина 'DARK' означает СВЕТЛЫЙ текст (для тёмного фона), 'LIGHT' —
    // тёмный. Названия от фона, а не от текста: легко перепутать наоборот.
    await SB.setStyle({ style: isLightBg(bg) ? 'LIGHT' : 'DARK' });
  } catch (e) { console.warn('[statusbar]', e?.message); }
}

/* Вибрация. Отметка — лёгкий тычок, закрытый день — «успех», штрафы — «внимание».
   Ошибки глотаем: на устройстве без вибромотора вызов бросает, и из-за этого не
   должна падать отметка обещания. */
function hapticTap()     { nativePlugin('Haptics')?.impact({ style: 'LIGHT' })?.catch?.(() => {}); }
function hapticSuccess() { nativePlugin('Haptics')?.notification({ type: 'SUCCESS' })?.catch?.(() => {}); }
function hapticWarn()    { nativePlugin('Haptics')?.notification({ type: 'WARNING' })?.catch?.(() => {}); }

/* Кнопка «назад» на Android. По умолчанию Capacitor закрывает приложение на
   первом же нажатии — а у нас поверх экрана бывает шторка или баннер пруфа, и
   выход из них ожидается раньше выхода из приложения. */
function onBackButton() {
  const dialog = document.querySelector('dialog[open]');
  if (dialog) { dialog.close('cancel'); return; }
  if (!document.getElementById('intro')?.hidden) return;   // интро не пропускаем
  if (!document.getElementById('auth-overlay').hidden) {
    if (resetBusy || googleBusy || document.getElementById('auth-submit').disabled) return;
    if (!document.getElementById('reset-form').hidden) { document.getElementById('reset-back').click(); return; }
    if (document.getElementById('auth-overlay').dataset.view !== 'register') { setAuthMode('register'); return; }
  }
  if (authGateActive) return;                              // гейт обязателен

  const proof = document.getElementById('proof-overlay');
  if (proof && !proof.hidden) { closeProofBanner(); return; }

  const sheet = anyOpenSheet();
  if (sheet) { closeSheet(sheet.id); return; }

  const screen = document.querySelector('.screen.active')?.id;
  if (screen && screen !== 'screen-today') { switchScreen('today'); return; }

  nativePlugin('App')?.minimizeApp();
}

/* Вернулись в приложение. Если за это время наступили новые сутки, экран считает
   по старой дате: TODAY вычисляется один раз при загрузке, и на нём висят
   отметки, автоитог и штрафы. Латать по кусочкам ненадёжно — перезагружаем
   страницу, и день пересчитывается с нуля вместе с settlePastDays(). */
/* Друг мог принять наше приглашение, пока приложение было свёрнуто: сервер
   уже связал обещания, а локальная копия об этом не знает. Подтягиваем только
   поле buddy — остальное локальное состояние не трогаем. */
let buddySyncAt = 0;
async function syncBuddiesFromServer() {
  if (!API || !authToken || Date.now() - buddySyncAt < 20000) return;
  buddySyncAt = Date.now();
  const owner = authToken;
  const remote = await apiCall('GET', '/habits?includeArchived=1');
  if (owner !== authToken || !Array.isArray(remote)) return;
  let changed = false;
  for (const r of remote) {
    const h = habits.find(x => x.id === r.id);
    if (h && (h.buddy || '') !== (r.buddy || '')) { h.buddy = r.buddy || ''; changed = true; }
  }
  if (!changed) return;
  save(); render();
  if (!document.getElementById('hstat-overlay').hidden) renderHabitStats();
  loadFriends(true);
}
function onAppResume() {
  refreshClientTimeZone();
  if (dateKey() !== TODAY) { location.reload(); return; }
  syncBuddiesFromServer();
  checkNotifPermission();
  scheduleNotifSync();          // расписание тоже могло протухнуть
  // вернулись со страницы оплаты ЮKassa (она открывается в браузере) — спросим сервер
  if (wallet?.payments?.live && wallet.pending && !walletLoading) loadWallet();
  else refreshVisibleDeposit();
}

/* В браузере и PWA события resume нет, а вкладка может жить сутками. Без этой
   проверки после полуночи экран показывал вчерашний день, и отметка упиралась в
   «День сменился. Обнови приложение». Открытую шторку или диалог не рвём —
   перезагрузимся, как только их закроют. */
function reloadIfDayChanged() {
  if (dateKey() === TODAY) return false;
  if (document.hidden || document.querySelector('.sheet-overlay:not([hidden]), dialog[open]')) return false;
  location.reload();
  return true;
}
function msToNextDay() {
  syncBuddiesFromServer();
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 5) - now;
}
function scheduleDayCheck(delay = msToNextDay()) {
  setTimeout(() => {
    if (dateKey() === TODAY) scheduleDayCheck();
    else if (!reloadIfDayChanged()) scheduleDayCheck(30000);
  }, Math.min(delay, 2147483647));
}
document.addEventListener('visibilitychange', () => { if (!document.hidden && !reloadIfDayChanged()) syncBuddiesFromServer(); });
scheduleDayCheck();

/* Клавиатура.
   1. resize 'native' — WebView сжимается под клавиатуру, и поле ввода вместе с
      липким подвалом шторки остаётся на виду. Требует adjustResize в манифесте.
   2. setScroll(isDisabled) — гасим автопрокрутку WebView. Именно она дёргала
      шторки при фокусе: система уводила всю страницу вверх поверх нашей вёрстки.
   3. Док висит fixed над контентом — при сжатии он оказывается ровно над
      клавиатурой и закрывает поле. На время ввода убираем его вниз.
   Высоту отдаём в --kb-h: сама вёрстка ей сейчас не пользуется (сжатия хватает),
   но она нужна на устройствах, где resize не сработал. */
function wireKeyboard() {
  const KB = nativePlugin('Keyboard');
  if (!KB) return;
  KB.setResizeMode?.({ mode: 'native' })?.catch?.(() => {});
  KB.setScroll?.({ isDisabled: true })?.catch?.(() => {});

  const root = document.documentElement;
  const show = info => {
    root.style.setProperty('--kb-h', (info?.keyboardHeight || 0) + 'px');
    document.body.classList.add('kb-open');
  };
  const hide = () => {
    root.style.setProperty('--kb-h', '0px');
    document.body.classList.remove('kb-open');
  };
  // will* приходят до анимации — док успевает уехать вместе с клавиатурой.
  // did* дублируем: на части прошивок will* не стреляет.
  KB.addListener('keyboardWillShow', show);
  KB.addListener('keyboardDidShow', show);
  KB.addListener('keyboardWillHide', hide);
  KB.addListener('keyboardDidHide', hide);
}

function wireNativeShell() {
  applyStatusBar();
  wireKeyboard();
  const App = nativePlugin('App');
  if (App) {
    App.addListener('backButton', onBackButton);
    App.addListener('resume', onAppResume);
    // ссылки-приглашения: приложение уже запущено / запущено самой ссылкой
    App.addListener('appUrlOpen', e => { openInviteUrl(e?.url); });
    App.getLaunchUrl?.()?.then?.(r => { if (r?.url) openInviteUrl(r.url); })?.catch?.(() => {});
  }
  // Сплэш держится до этого момента (launchAutoHide выключен в конфиге):
  // прячем его, только когда экран уже отрисован, иначе видна белая вспышка.
  nativePlugin('SplashScreen')?.hide()?.catch?.(() => {});
}

/* ---------- НАПОМИНАНИЯ (локальные уведомления) ----------
   Живут только в приложении: в браузере плагина нет, и модуль молча выключается,
   а блок настроек остаётся скрытым.

   Расписание раскладываем на NOTIF_DAYS вперёд ОТДЕЛЬНЫМИ датами, а не одним
   «повторять каждый день»: у каждого дня свой текст («сегодня 3 обещания, под
   штрафом 250 ₽»), а повторяющееся уведомление запекает текст один раз — и он
   протухает на второй же день. Каждое открытие приложения пересобирает
   расписание, а заходят сюда ежедневно, так что оно само себя чинит.

   Точные будильники (SCHEDULE_EXACT_ALARM) намеренно НЕ просим: напоминанию о
   привычке хватает неточного, а разрешение тянет отдельный экран доступа в
   системе и лишние вопросы при ревью в Play. */

const NOTIF_DAYS = 14;
const NOTIF_MORNING_BASE = 1000;      // id = база + номер дня вперёд
const NOTIF_EVENING_BASE = 2000;

function notifPlugin() { return nativePlugin('LocalNotifications'); }
function notifCfg() {
  const base = { on: false, morning: '09:00', evening: '21:00', eveningOn: true };
  const n = (settings.notif && typeof settings.notif === 'object') ? settings.notif : {};
  return { ...base, ...n };
}
// 'ЧЧ:ММ' → {h, m}; мусор и невозможное время откатываем к запасному
function parseHM(s, fallback) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(s || ''));
  if (!m) return fallback;
  const h = Number(m[1]), mi = Number(m[2]);
  return (h > 23 || mi > 59) ? fallback : { h, m: mi };
}
function pluralPromise(n) {
  const a = Math.abs(n) % 100, b = a % 10;
  if (a > 10 && a < 20) return 'обещаний';
  if (b === 1) return 'обещание';
  if (b > 1 && b < 5) return 'обещания';
  return 'обещаний';
}
// что стоит на дне: сколько обещаний запланировано и на какую сумму штрафа
function dayLoad(d) {
  const key = dateKey(d);
  const list = habits.filter(h => h.createdAt <= key && isScheduledOn(h, d));
  return { key, list, count: list.length };
}

async function scheduleNotifications() {
  const LN = notifPlugin();
  if (!LN) return;
  notifScheduleError = '';
  // Снимаем СВОИ прошлые: без этого после смены времени в очереди остаются и
  // старые, и новые — телефон звонит дважды.
  try {
    const pending = await LN.getPending();
    const mine = (pending?.notifications || [])
      .filter(n => n.id >= NOTIF_MORNING_BASE && n.id < NOTIF_EVENING_BASE + NOTIF_DAYS);
    if (mine.length) await LN.cancel({ notifications: mine.map(n => ({ id: n.id })) });
  } catch { /* очередь пуста или плагин не готов */ }

  const cfg = notifCfg();
  if (!cfg.on) return;
  const permission = await LN.checkPermissions().catch(() => null);
  if (permission?.display !== 'granted') {
    notifPermission = permission?.display === 'denied' ? 'denied' : 'error';
    renderNotifPermission();
    return;
  }

  const mt = parseHM(cfg.morning, { h: 9, m: 0 });
  const et = parseHM(cfg.evening, { h: 21, m: 0 });
  const now = Date.now();
  const items = [];

  for (let i = 0; i < NOTIF_DAYS; i++) {
    const d = addDays(new Date(), i);
    const { key, list, count } = dayLoad(d);
    if (!count) continue;                       // в этот день ничего не запланировано

    const at = t => { const x = new Date(d); x.setHours(t.h, t.m, 0, 0); return x; };

    const morning = at(mt);
    if (morning.getTime() > now) {
      items.push({
        id: NOTIF_MORNING_BASE + i,
        title: 'disbit',
        body: `Сегодня ${count} ${pluralPromise(count)}`,
        schedule: { at: morning, allowWhileIdle: true }
      });
    }

    // Вечернее — только если день ещё не закрыт. Для сегодняшнего это видно
    // сразу; отметил всё — на ближайшей пересборке уведомление снимется.
    const evening = at(et);
    if (cfg.eveningOn && evening.getTime() > now && !list.every(h => doneOn(h, key))) {
      items.push({
        id: NOTIF_EVENING_BASE + i,
        title: 'disbit',
        body: 'День ещё не закрыт — успей до полуночи',
        schedule: { at: evening, allowWhileIdle: true }
      });
    }
  }

  if (!items.length) return;
  try { await LN.schedule({ notifications: items }); }
  catch { notifScheduleError = 'Не удалось запланировать напоминания. Проверь разрешение и повтори.'; renderNotifPermission(); }
}

// Пересборка дёргается из отметок и правки обещаний — там она может случиться
// пачкой, поэтому копим и делаем один раз, как со стейтом профиля.
let notifTimer = null;
function scheduleNotifSync() {
  if (!notifPlugin()) return;
  clearTimeout(notifTimer);
  notifTimer = setTimeout(syncNotifications, 700);
}

function renderNotifSettings() {
  const block = document.getElementById('notif-block');
  if (!block) return;
  const LN = notifPlugin();
  block.hidden = !LN;                 // в вебе напоминаний нет — не дразним
  renderNotifPermission();
  if (!LN) return;

  const cfg = notifCfg();
  const sw = document.getElementById('set-notif');
  sw.setAttribute('aria-checked', String(!!cfg.on));
  setSwitchPosition(sw, cfg.on ? SWITCH_TRAVEL : 0);

  const evSw = document.getElementById('set-notif-evening-on');
  evSw.setAttribute('aria-checked', String(!!cfg.eveningOn));
  setSwitchPosition(evSw, cfg.eveningOn ? SWITCH_TRAVEL : 0);

  document.getElementById('set-notif-morning').value = cfg.morning;
  document.getElementById('set-notif-evening').value = cfg.evening;

  block.querySelectorAll('.notif-sub').forEach(r => { r.hidden = !cfg.on; });
  document.getElementById('notif-evening-time').hidden = !cfg.on || !cfg.eveningOn;

  const hint = document.getElementById('notif-hint');
  const planned = habits.length;
  hint.hidden = !cfg.on;
  hint.textContent = planned
    ? 'Напоминание приходит, только если на день есть обещания.'
    : 'Пока обещаний нет — напоминать не о чем.';
}

function saveNotifCfg(patch) {
  settings.notif = { ...notifCfg(), ...patch };
  saveJson(SETTINGS_KEY, settings);
  renderNotifSettings();
  syncNotifications();
}

async function setNotifEnabled(on) {
  const LN = notifPlugin();
  if (!LN || notifBusy) { renderNotifSettings(); return; }
  notifBusy = true; renderNotifPermission();
  try {
  if (on) {
    // Android 13+ спрашивает разрешение отдельно; отказ — не ошибка, просто
    // не включаем тумблер, иначе он врал бы, что напоминания работают.
    let perm = await LN.checkPermissions().catch(() => null);
    if (perm?.display !== 'granted') perm = await LN.requestPermissions().catch(() => null);
    if (perm?.display !== 'granted') {
      notifPermission = perm?.display === 'denied' ? 'denied' : 'error';
      settings.notif = { ...notifCfg(), on: false }; saveJson(SETTINGS_KEY, settings);
      toast('Уведомления запрещены — включи их для disbit в настройках телефона');
      renderNotifSettings();
      return;
    }
  }
  notifPermission = on ? 'granted' : '';
  saveNotifCfg({ on: !!on });
  if (on) toast('Настройка напоминаний сохранена');
  } finally { notifBusy = false; renderNotifSettings(); }
}

function wireNotifications() {
  if (!document.getElementById('notif-block')) return;
  initSwitch(document.getElementById('set-notif'), on => setNotifEnabled(on));
  initSwitch(document.getElementById('set-notif-evening-on'), on => saveNotifCfg({ eveningOn: on }));
  // поле времени можно очистить — тогда возвращаем значение по умолчанию,
  // иначе в настройках осталась бы пустая строка и напоминание молча пропало бы
  document.getElementById('set-notif-morning').addEventListener('change', e =>
    saveNotifCfg({ morning: e.target.value || '09:00' }));
  document.getElementById('set-notif-evening').addEventListener('change', e =>
    saveNotifCfg({ evening: e.target.value || '21:00' }));
  renderNotifSettings();
  checkNotifPermission();
  syncNotifications();
}

/* ---------- ИНИЦИАЛИЗАЦИЯ ---------- */
function init() {
  const initStarted=window.DisbitPerf?.start('startup')??null;
  wirePathUI();
  wireJourneyUI();
  wireInsightsUI();
  wireSupportUI();
  wireMotionUI();
  applyTheme();
  document.getElementById('header-date').textContent = formatDay(TODAY);
  if (!profile.createdAt) {
    profile.createdAt = TODAY;
    saveJson(PROFILE_KEY, profile);
  }

  buildPickers();
  buildDayPicker();
  wireWeekTarget();
  wireMarathon();
  wireFriends();
  wireHabitStats();
  wireMarks();
  wireProof();
  document.getElementById('verify-submit').addEventListener('click', submitVerify);
  document.getElementById('verify-resend').addEventListener('click', resendVerify);
  document.getElementById('verify-later').addEventListener('click', () => closeSheet('verify-overlay'));
  document.getElementById('verify-code').addEventListener('keydown', e => {
    if (e.key === 'Enter') submitVerify();
  });
  // депозит
  document.getElementById('btn-topup').addEventListener('click', openTopupSheet);
  document.getElementById('topup-cancel').addEventListener('click', () => closeSheet('topup-overlay'));
  document.getElementById('topup-go').addEventListener('click', doTopup);
  document.querySelectorAll('#topup-amounts .topup-chip').forEach(chip =>
    chip.addEventListener('click', () => {
      document.querySelectorAll('#topup-amounts .topup-chip').forEach(c => c.classList.remove('on'));
      chip.classList.add('on');
      document.getElementById('topup-custom').value = '';   // выбрали готовую сумму
      if (typeof updateTopupFee === 'function') updateTopupFee();
    }));

  document.getElementById('join-yes').addEventListener('click', acceptJoin);
  document.getElementById('join-no').addEventListener('click', () => {
    joinCode = null;
    closeSheet('join-overlay');
  });
  document.getElementById('btn-buy-grace').addEventListener('click', buyGrace);
  setWeekTarget(0, false);
  document.getElementById('f-lock-mins').addEventListener('input', updateLockSuffix);
  updateLockSuffix();

  wireSeg('goal-type', btn => {
    document.getElementById('count-fields').hidden = btn.dataset.goal !== 'count';
  });
  wireSeg('stake-mode', btn => {
    const money = btn.dataset.stake === 'money';
    document.getElementById('stake-money').hidden = !money;
    document.getElementById('stake-lock').hidden = money;
    updateMoneyTerms();
  });
  // навигация (клик игнорируем, если это был «хвост» перетаскивания капли)
  document.querySelectorAll('.nav-item[data-screen]').forEach(b =>
    b.addEventListener('click', e => {
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      e.preventDefault(); switchScreen(b.dataset.screen);
    }));
  window.addEventListener('hashchange', () => {
    const view = location.hash.slice(1);
    if (['login','register','register-email'].includes(view) && !authUser) {
      if (googleBusy || resetBusy || document.getElementById('auth-submit').disabled) {
        history.replaceState(null, '', '#' + document.getElementById('auth-overlay').dataset.view);
        return;
      }
      if (!document.getElementById('reset-form').hidden) {
        if (document.getElementById('reset-password').value && !confirm('Выйти из формы? Введённый новый пароль не будет сохранён.')) {
          history.replaceState(null, '', '#login'); return;
        }
        clearInterval(resetTimer);
        for (const id of ['reset-token','reset-password','reset-password-repeat']) document.getElementById(id).value = '';
      }
      setAuthMode(view === 'login' ? 'login' : 'register', view === 'register-email', false);
      if (document.getElementById('auth-overlay').hidden) openSheet('auth-overlay');
      document.getElementById('auth-overlay').scrollTop = 0;
      document.getElementById('auth-title').focus({preventScroll:true});
    } else if (authGateActive) {
      history.replaceState(null, '', '#' + document.getElementById('auth-overlay').dataset.view);
    } else {
      if (!document.getElementById('auth-overlay').hidden) closeSheet('auth-overlay');
      switchScreen(view, false);
    }
  });

  // аккаунт: вход/регистрация
  document.getElementById('reset-open').addEventListener('click', () => toggleReset(true));
  document.getElementById('profile-password').addEventListener('click', () => {
    if (!authUser) { toast('Сначала войди в аккаунт'); return; }
    if (!authUser.emailVerified) { toast('Сначала подтверди почту аккаунта'); return; }
    openAuthSheet('login');
    toggleReset(true);
    document.getElementById('reset-email').value = authUser.email || '';
  });
  document.getElementById('reset-back').addEventListener('click', () => {
    if (resetBusy) return;
    if (document.getElementById('reset-password').value && !confirm('Выйти из формы? Введённый новый пароль не будет сохранён.')) return;
    toggleReset(false);
    if (authUser) closeSheet('auth-overlay');
  });
  document.getElementById('reset-resend').addEventListener('click', () => submitReset(true));
  document.getElementById('reset-form').addEventListener('submit', e => {
    e.preventDefault(); submitReset();
  });
  document.getElementById('auth-submit').addEventListener('click', submitAuth);
  document.getElementById('google-login-button').addEventListener('click', () => startGoogleSignIn('login'));
  document.getElementById('profile-google').addEventListener('click', () => {
    if (!authUser?.emailVerified) { toast('Сначала подтверди почту аккаунта'); return; }
    document.getElementById('google-link-password').value = '';
    document.getElementById('google-link-error').hidden = true;
    openSheet('google-link-overlay');
  });
  document.getElementById('google-link-form').addEventListener('submit', event => { event.preventDefault(); startGoogleSignIn('link'); });
  loadGoogleAvailability();
  document.getElementById('auth-cancel').addEventListener('click', () => closeSheet('auth-overlay'));
  document.querySelectorAll('.ff-eye').forEach(b =>
    b.addEventListener('click', () => {
      const inp = document.getElementById(b.dataset.eye);
      inp.type = inp.type === 'password' ? 'text' : 'password';
    }));
  document.getElementById('auth-local').addEventListener('click', () => {
    passGate();
    closeSheet('auth-overlay');
    toast('Локальный режим: данные хранятся на этом устройстве');
  });
  ['li-pass', 'rg-pass'].forEach(id =>
    document.getElementById(id).addEventListener('keydown', e => {
      if (e.key === 'Enter') submitAuth();
    }));

  // календарь
  document.getElementById('cal-prev').addEventListener('click', () => shiftMonth(-1));
  document.getElementById('cal-next').addEventListener('click', () => shiftMonth(1));
  document.getElementById('cal-today-btn').addEventListener('click', () => {
    calCursor = null;
    renderCalendar();
  });

  // кнопки «Сегодня»
  document.getElementById('btn-add').addEventListener('click', () => {
    openSheet('create-overlay');
  });
  document.getElementById('btn-empty-add').addEventListener('click', () => openAddSheet());
  document.getElementById('btn-cancel').addEventListener('click', () => {
    const key = editingId || 'new'; closeSheet('add-overlay'); discardHabitDraft(key);
  });
  document.getElementById('btn-save').addEventListener('click', submitHabit);

  document.getElementById('btn-summary-close').addEventListener('click', () => closeSheet('summary-overlay'));
  document.getElementById('btn-settle-close').addEventListener('click', () => closeSheet('settle-overlay'));
  document.getElementById('btn-day-close').addEventListener('click', () => closeSheet('day-overlay'));

  // профиль: аватар/имя
  document.getElementById('btn-profile-edit').addEventListener('click', openProfileSheet);
  document.getElementById('pf-cancel').addEventListener('click', () => closeSheet('profile-overlay'));
  document.getElementById('pf-save').addEventListener('click', saveProfile);
  document.getElementById('pf-name-input').addEventListener('input', updateAvaPreview);
  document.getElementById('btn-photo').addEventListener('click', () =>
    document.getElementById('photo-file').click());
  document.getElementById('photo-file').addEventListener('change', e => {
    if (e.target.files?.[0]) processPhoto(e.target.files[0]);
    e.target.value = '';
  });
  document.getElementById('btn-photo-remove').addEventListener('click', () => {
    avaDraft.photo = null;
    updateAvaPreview();
  });
  // без эмодзи аватар возвращается к монограмме (первая буква имени в выбранном цвете)
  document.getElementById('btn-emoji-remove').addEventListener('click', () => {
    avaDraft.emoji = null;
    avaDraft.mark = null;
    document.querySelectorAll('#ava-emoji-grid .pick.selected')
      .forEach(b => b.classList.remove('selected'));
    buildMarkPicker();
    updateAvaPreview();
  });

  // цели, награды, друзья, идеи

  document.getElementById('btn-reward-add').addEventListener('click', () => {
    document.getElementById('rw-days').value = 7;
    document.getElementById('rw-text').value = '';
    openSheet('reward-overlay');
    document.getElementById('rw-text').focus();
  });
  document.getElementById('rw-cancel').addEventListener('click', () => closeSheet('reward-overlay'));
  document.getElementById('rw-save').addEventListener('click', saveReward);

  document.getElementById('btn-backlog-add').addEventListener('click', () => {
    document.getElementById('idea-name').value = '';
    buildIconPicker('idea-icon-picker', HABIT_ICONS[0]);
    openSheet('idea-overlay');
    document.getElementById('idea-name').focus();
  });
  document.getElementById('idea-cancel').addEventListener('click', () => closeSheet('idea-overlay'));
  document.getElementById('idea-save').addEventListener('click', saveIdea);

  // настройки и данные
  initSwitch(document.getElementById('set-offday'), on => {
    settings.showOffday = on;
    saveJson(SETTINGS_KEY, settings);
    renderHabits();
  });
  wireNotifications();      // напоминания: в вебе сам скроет свой блок
  document.getElementById('btn-export').addEventListener('click', exportData);
  document.getElementById('btn-import').addEventListener('click', () =>
    document.getElementById('import-file').click());
  document.getElementById('import-file').addEventListener('change', e => {
    if (e.target.files?.[0]) importData(e.target.files[0]);
    e.target.value = '';
  });
  document.getElementById('btn-wipe').addEventListener('click', wipeData);

  // закрытие шторок
  document.querySelectorAll('.sheet-overlay').forEach(ov => {
    ov.addEventListener('click', e => {
      if (e.target === ov) closeSheet(ov.id);
    });
  });
  document.addEventListener('keydown', e => {
    if (document.querySelector('dialog[open]')) return;
    if (e.key === 'Escape') {
      if (!document.getElementById('proof-overlay').hidden) { closeProofBanner(); return; }
      const open = anyOpenSheet();
      if (open) closeSheet(open.id);
    }
  });

  // стартовый экран из URL
  switchScreen(location.hash.slice(1) || 'today', false);

  // автоитог прошедших дней
  const fresh = settlePastDays();
  render();

  // обязательная регистрация при входе:
  // с сервером — всегда, пока нет токена; без сервера — один раз, с локальным режимом
  const needGate = !authToken && (API || !localStorage.getItem(GATE_KEY));
  // First-run story precedes registration; returning sessions go straight in.
  const afterOnboard = () => {
    if (needGate) {
      openAuthGate();
      const resetEmail = sessionStorage.getItem('disbit-password-reset-complete');
      if (resetEmail) {
        sessionStorage.removeItem('disbit-password-reset-complete');
        setAuthMode('login');
        document.getElementById('li-id').value = resetEmail;
        document.getElementById('auth-note').textContent = 'Пароль изменён. Войди с новым паролем. Локальные данные сохранены на этом устройстве.';
        document.getElementById('auth-note').hidden = false;
      }
    }
    else if (fresh.length) showSettleModal(fresh);
  };
  // «Начало» — интро-воронка при первом входе. Экран плюсов внутри заменяет
  // старый 3-экранный онбординг, поэтому дальше сразу гейт/итог дня.
  captureInviteParams();   // ?add= / ?join= — запомнить до входа
  if (new URLSearchParams(location.search).get('oauth') === 'google' && !isNativeApp && sameOrigin) finishGoogleSignIn();
  else if ((!authToken || window.DisbitTgFresh) && !localStorage.getItem(INTRO_KEY)
    && !sessionStorage.getItem('disbit-password-reset-complete')) openIntro(afterOnboard);
  else afterOnboard();

  wireNativeShell();     // статус-бар, «назад», resume; сплэш убираем последним
  const bootstrap = apiBootstrap();
  if (window.DisbitTelegram) window.DisbitTelegram.bootstrap = bootstrap;
  window.DisbitPerf?.end('startup',initStarted);
  window.DisbitPerf?.frame('startup',initStarted);
}

document.addEventListener('DOMContentLoaded', init);
