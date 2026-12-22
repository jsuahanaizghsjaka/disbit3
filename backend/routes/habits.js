/* ============================================================
   Эндпоинты обещаний — SQLite (db/db.js), данные привязаны
   к пользователю. Все маршруты требуют Bearer-токен: данные строго свои.
   ============================================================ */

import {enforcementEnabled,hasUsableDevice,allowedPackages} from '../lib/blocking-devices.js';
import { Router } from 'express';
import { db, rowToHabit, habitToParams } from '../db/db.js';
import { accountDay, proofRequired, proofSatisfied } from '../proof-policy.js';
import { areFriends } from '../lib/shared-promises.js';
import { transaction, promiseSkipQuota, recordFullDaySkip, purchasePromiseSkip,
  syncTrustedBitAward, trustedCompletionEligible, revokeHabitBitAwards } from '../lib/promise-skips.js';

const router = Router();
const uid = req => req.userId;

/* Гостевого пространства больше нет. Раньше здесь стояло `req.userId || 0`, и всё
   записанное до входа падало в общую корзину user_id = 0 — а её мог прочитать
   ЛЮБОЙ запрос без токена. Регистрация в приложении обязательна, гость писать
   на сервер не должен вовсе. */
function authRequired(req, res, next) {
  if (!req.userId) return res.status(401).json({ error: 'Нужен аккаунт' });
  next();
}
router.use(authRequired);

router.get('/skips/quota', (req, res) => res.json(promiseSkipQuota(db, uid(req), accountDay(req))));
router.post('/skips/purchase', (req, res) => {
  try { res.json(purchasePromiseSkip(db, uid(req), accountDay(req), req.body?.requestId)); }
  catch (error) { res.status(409).json({ error: error.message }); }
});

function getHabit(id, userId) {
  const row = db.prepare(
    'SELECT * FROM habits WHERE id = ? AND user_id = ?'
  ).get(id, userId);
  if (!row) return null;
  const completions = db.prepare('SELECT * FROM completions WHERE habit_id = ?').all(id);
  return rowToHabit(row, completions);
}

// A full-day skip covers scheduled, unfinished promises without overwriting a
// completed mark. The receipt is account-wide and is persisted separately.
function applyFullDaySkip(userId, day) {
  const weekday = (new Date(day + 'T12:00:00Z').getUTCDay() + 6) % 7;
  const weekStart = new Date(Date.parse(day + 'T12:00:00Z') - weekday * 86400000).toISOString().slice(0,10);
  const rows = db.prepare('SELECT * FROM habits WHERE user_id=? AND archived=0 AND created_day<=?').all(userId,day);
  for (const row of rows) {
    if (JSON.parse(row.archive_periods || '[]').some(p=>day>=p.from&&(!p.to||day<p.to))) continue;
    const marks = db.prepare('SELECT * FROM completions WHERE habit_id=? AND day>=? AND day<=?').all(row.id,weekStart,day);
    const isDone = mark => !!mark && !mark.skip && (mark.done || (row.goal_type==='count' && mark.count>=row.goal_target));
    if (isDone(marks.find(m=>m.day===day))) continue;
    const priorDone = marks.filter(m=>m.day<day && isDone(m)).length;
    const scheduled = row.week_target > 0 ? priorDone < row.week_target : JSON.parse(row.schedule || '[]').includes(weekday);
    if (!scheduled) continue;
    db.prepare(`INSERT INTO completions (habit_id,day,skip) VALUES (?,?,1)
      ON CONFLICT(habit_id,day) DO UPDATE SET skip=1,done=0,minimum=0`).run(row.id,day);
    syncTrustedBitAward(db,userId,row.id,day,false);
  }
}

// GET /api/habits — список обещаний пользователя с историей
router.get('/', (req, res) => {
  const rows = db.prepare(
    'SELECT * FROM habits WHERE user_id = ?' + (req.query.includeArchived === '1' ? '' : ' AND archived = 0') + ' ORDER BY created_at'
  ).all(uid(req));
  const stmt = db.prepare('SELECT * FROM completions WHERE habit_id = ?');
  res.json(rows.map(r => rowToHabit(r, stmt.all(r.id))));
});

// A lock promise is accepted only when it can actually be enforced: the server
// switch is on, a phone of this account is enrolled with the current consent,
// and at least one restrictable app is chosen.
function lockRefusal(req) {
  if (!enforcementEnabled()) return { error: 'Блокировка приложений пока не поддерживается', code: 'blocking_disabled' };
  if (!hasUsableDevice(uid(req))) return { error: 'Сначала подключи телефон в настройках блокировки', code: 'device_required' };
  if (!allowedPackages(req.body?.stake?.apps).length) return { error: 'Выбери хотя бы одно приложение для ограничения', code: 'apps_required' };
  return null;
}

// POST /api/habits — создать обещание (id может прислать фронтенд)
router.post('/', (req, res) => {
  if (req.body?.stake?.mode === 'lock') {
    const refusal = lockRefusal(req);
    if (refusal) return res.status(422).json(refusal);
  }
  const p = habitToParams({ id: 'h' + Date.now(), ...req.body });
  // без даты от клиента — «сегодня» по часовому поясу аккаунта, а не по UTC:
  // с 00:00 до 03:00 МСК UTC-дата — это вчера, и новое обещание считалось бы пропущенным
  // Дату вперёд сервера не принимаем: такое обещание не показалось бы сегодня.
  if (!req.body?.createdAt || p.created_day > accountDay(req)) p.created_day = accountDay(req);
  if (p.buddy && !areFriends(uid(req), p.buddy)) p.buddy = '';
  if (db.prepare('SELECT id FROM habits WHERE id=?').get(p.id)) {
    return res.status(409).json({ error: 'Обещание с этим id уже существует' });
  }
  if (Object.keys(req.body.history || {}).length || Object.keys(req.body.counts || {}).length) {
    return res.status(422).json({ error: 'Импорт отметок закрыт. Создай обещание без истории, отмечать можно только сегодня.' });
  }
  try {
    transaction(db, () => {
    db.prepare(`
      INSERT OR IGNORE INTO habits
        (id, user_id, name, icon, color, schedule, week_target, buddy, pinned, goal_type, goal_target, goal_unit,
         stake_mode, stake_amount, stake_recipient, stake_apps, stake_minutes, created_day, minimum_action)
      VALUES
        (:id, :user_id, :name, :icon, :color, :schedule, :week_target, :buddy, :pinned, :goal_type, :goal_target, :goal_unit,
         :stake_mode, :stake_amount, :stake_recipient, :stake_apps, :stake_minutes, :created_day, :minimum_action)
    `).run({ ...p, user_id: uid(req) });
    const today = accountDay(req);
    if (db.prepare('SELECT 1 FROM promise_full_day_skips WHERE user_id=? AND day=?').get(uid(req),today)) {
      applyFullDaySkip(uid(req),today);
    }
    });
  } catch (e) {
    return res.status(400).json({ error: 'Не удалось сохранить обещание. Проверь поля.' });
  }

  res.status(201).json(getHabit(p.id, uid(req)));
});

// Archive is a pause, not deletion. Existing completions and charges are immutable.
// Periods are [from, to): restoring today resumes obligations today, not in the gap.
router.put('/:id/archive', (req, res) => {
  const row = db.prepare('SELECT * FROM habits WHERE id = ? AND user_id = ?').get(req.params.id, uid(req));
  if (!row) return res.status(404).json({ error: 'Обещание не найдено' });
  const { archived, day } = req.body || {};
  if (typeof archived !== 'boolean' || typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day) ||
      day !== accountDay(req)) return res.status(400).json({ error: 'Нужны состояние архива и сегодняшний день' });
  if (!!row.archived !== archived) {
    const periods = JSON.parse(row.archive_periods || '[]');
    const last = periods.at(-1);
    if (last && day < (last.to || last.from)) return res.status(409).json({ error: 'Проверь дату на устройстве' });
    if (archived) periods.push({ from: day, to: null });
    else if (last && last.to === null) last.to = day;
    db.prepare('UPDATE habits SET archived = ?, archive_periods = ? WHERE id = ? AND user_id = ?')
      .run(archived ? 1 : 0, JSON.stringify(periods), row.id, uid(req));
  }
  res.json(getHabit(row.id, uid(req)));
});

// PUT /api/habits/:id — обновить обещание (прогресс не трогаем)
router.put('/:id', (req, res) => {
  const exists = db.prepare(
    'SELECT * FROM habits WHERE id = ? AND user_id = ?'
  ).get(req.params.id, uid(req));
  if (!exists) return res.status(404).json({ error: 'Обещание не найдено' });
  if (req.body?.stake?.mode === 'lock' && exists.stake_mode !== 'lock') {
    const refusal = lockRefusal(req);
    if (refusal) return res.status(422).json(refusal);
  }

  const p = habitToParams({ ...req.body, id: req.params.id });
  // Связку «делать вместе» ставит сервер при принятии приглашения, а клиент
  // владельца узнаёт о ней только после обновления. Устаревшая копия присылает
  // buddy: '' — такое сохранение связку не снимает. Снять её можно только явно
  // (buddyChange). Выбрать друга можно и без флага: старые приложения (1.1.1)
  // флаг не присылают, и «Делать с другом» в них иначе не работает.
  if (!p.buddy && exists.buddy && req.body?.buddyChange !== true) p.buddy = exists.buddy;
  // И наоборот: старая копия не возвращает связь с тем, кто уже не в друзьях.
  if (p.buddy && p.buddy !== exists.buddy && !areFriends(uid(req), p.buddy)) p.buddy = '';
  p.created_day = exists.created_day;
  if (db.prepare('SELECT 1 FROM money_terms WHERE user_id=? AND habit_id=? LIMIT 1').get(uid(req),req.params.id)) {
    const fixed=['schedule','week_target','goal_type','goal_target','stake_mode','stake_amount','stake_recipient','minimum_action','created_day'];
    if (fixed.some(key=>String(p[key])!==String(exists[key]))) {
      return res.status(409).json({ error: 'Денежные условия приняты. Для изменения расписания, цели или штрафа нужен новый явный договор' });
    }
  }
  transaction(db, () => {
  db.prepare(`
    UPDATE habits SET
      name = :name, icon = :icon, color = :color, schedule = :schedule, week_target = :week_target, buddy = :buddy, pinned = :pinned,
      goal_type = :goal_type, goal_target = :goal_target, goal_unit = :goal_unit,
      stake_mode = :stake_mode, stake_amount = :stake_amount,
      stake_recipient = :stake_recipient, stake_apps = :stake_apps, stake_minutes = :stake_minutes,
      created_day = :created_day, minimum_action = :minimum_action
    WHERE id = :id
  `).run(p);
  if (p.buddy !== exists.buddy) db.prepare('UPDATE habits SET buddy_habit_id=NULL WHERE id=?').run(exists.id);
  const today = accountDay(req);
  if (db.prepare('SELECT 1 FROM promise_full_day_skips WHERE user_id=? AND day=?').get(uid(req),today)) {
    applyFullDaySkip(uid(req),today);
  }
  });

  res.json(getHabit(req.params.id, uid(req)));
});

/* Отметка дня. Вынесена из маршрута, чтобы кнопки бота Telegram и приложение
   проходили через одни и те же проверки и давали одинаковый результат.
   today — «сегодня» по часовому поясу аккаунта (accountDay), решает сервер. */
export function markDay(userId, habitId, day, body, today) {
  const exists = db.prepare(
    'SELECT id, archive_periods, goal_type, goal_target FROM habits WHERE id = ? AND user_id = ?'
  ).get(habitId, userId);
  if (!exists) return { status: 404, json: { error: 'Обещание не найдено' } };
  if (JSON.parse(exists.archive_periods || '[]').some(p => day >= p.from && (!p.to || day < p.to))) {
    return { status: 409, json: { error: 'В этот день обещание было в архиве' } };
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) {
    return { status: 400, json: { error: 'Неверный формат дня, нужен YYYY-MM-DD' } };
  }
  if (day !== today) {
    return { status: 403, json: { error: 'День закрыт: отмечать можно только сегодня' } };
  }

  const skip = body?.skip ? 1 : 0;
  const done = (!skip && body?.done) ? 1 : 0;   // пропуск и «выполнено» взаимоисключаемы
  const count = Math.max(0, Math.min(999, Math.trunc(Number(body?.count) || 0)));
  if ((done || (!skip && exists.goal_type === 'count' && count >= exists.goal_target)) &&
      proofRequired(userId, exists.id, day) && !proofSatisfied(userId, exists.id, day)) {
    return { status: 409, json: { error: 'Нужно фото/видео или один из пяти пропусков пруфа за месяц' } };
  }
  try {
    const quota = transaction(db, () => {
      if (skip) {
        recordFullDaySkip(db,userId,day);
        applyFullDaySkip(userId,day);
        return promiseSkipQuota(db,userId,day);
      }
      db.prepare(`
        INSERT INTO completions (habit_id, day, count, done, skip, minimum) VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(habit_id, day) DO UPDATE SET count = excluded.count, done = excluded.done, skip = excluded.skip, minimum = excluded.minimum
      `).run(habitId, day, count, done, skip, done && body.minimum ? 1 : 0);
      syncTrustedBitAward(db,userId,habitId,day,
        trustedCompletionEligible(db,userId,habitId,day));
      return promiseSkipQuota(db,userId,day);
    });
    const habits = skip ? db.prepare('SELECT * FROM habits WHERE user_id=? ORDER BY created_at').all(userId)
      .map(row=>rowToHabit(row,db.prepare('SELECT * FROM completions WHERE habit_id=?').all(row.id))) : undefined;
    return { status: 200, json: { ok: true, day, done: !!done, skip: !!skip, count, quota, ...(skip ? {habits} : {}) } };
  } catch (error) { return { status: 409, json: { error: error.message } }; }
}

// PUT /api/habits/:id/day/:day — отметка за день { done, count }
router.put('/:id/day/:day', (req, res) => {
  const result = markDay(uid(req), req.params.id, req.params.day, req.body, accountDay(req));
  res.status(result.status).json(result.json);
});

// DELETE /api/habits/:id — удалить обещание (отметки — каскадом)
router.delete('/:id', (req, res) => {
  if (db.prepare('SELECT 1 FROM money_terms WHERE user_id=? AND habit_id=? LIMIT 1').get(uid(req),req.params.id)) {
    return res.status(409).json({ error: 'Обещание с принятыми денежными условиями можно только архивировать; история обязательств сохраняется' });
  }
  const info = transaction(db, () => {
    revokeHabitBitAwards(db,uid(req),req.params.id);
    return db.prepare('DELETE FROM habits WHERE id = ? AND user_id = ?').run(req.params.id, uid(req));
  });
  // Чужое обещание фильтр по user_id и так не тронет, но раньше ответ был 204
  // «удалено» — клиент не отличал успех от промаха. PUT и отметка дня в этом
  // случае отвечают 404; делаем так же.
  if (!info.changes) return res.status(404).json({ error: 'Обещание не найдено' });
  res.status(204).end();
});

export default router;
