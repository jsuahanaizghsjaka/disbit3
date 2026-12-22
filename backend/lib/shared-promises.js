/* Совместные обещания и связь между друзьями: одно место для маршрутов,
   модерации и бота. Прогресс друга считает сервер по его отметкам, связь
   хранится по id обещания, поэтому переименование её не разрывает. */
import { db } from '../db/db.js';
import { sharedStats, zoneOf, localParts } from './telegram-habits.js';

const loginOf = id => db.prepare('SELECT login FROM users WHERE id=?').get(id)?.login || '';

export function areFriends(userId, login) {
  return !!db.prepare(`SELECT 1 FROM friendships f JOIN users u ON u.id=f.friend_id
    WHERE f.user_id=? AND u.login=? AND f.confirmed=1`).get(userId, login);
}

// Удаление дружбы снимает совместность у обоих. История отметок остаётся.
export function unlinkPair(a, b) {
  const clear = db.prepare("UPDATE habits SET buddy='',buddy_habit_id=NULL WHERE user_id=? AND buddy=?");
  clear.run(a, loginOf(b));
  clear.run(b, loginOf(a));
}
export function unlinkEverywhere(userId) {
  const rows = db.prepare('SELECT friend_id AS id FROM friendships WHERE user_id=? UNION SELECT user_id FROM friendships WHERE friend_id=?').all(userId, userId);
  for (const { id } of rows) unlinkPair(userId, id);
}

/* Мои обещания с этим другом → прогресс его обещания. Отдаём только пары, где
   друг тоже отметил обещание совместным со мной. Без сохранённого id (пара
   выбрана вручную) ищем обещание с тем же названием. */
export function linkedProgress(userId, friendId) {
  const me = loginOf(userId), friend = loginOf(friendId), out = {};
  const mine = db.prepare('SELECT id,name,buddy_habit_id FROM habits WHERE user_id=? AND buddy=? AND archived=0').all(userId, friend);
  if (!mine.length) return out;
  const theirs = db.prepare('SELECT * FROM habits WHERE user_id=? AND buddy=? AND archived=0').all(friendId, me);
  const day = localParts(zoneOf(friendId)).day;
  for (const h of mine) {
    const pair = theirs.find(t => t.id === h.buddy_habit_id)
      || theirs.find(t => t.name.trim().toLowerCase() === h.name.trim().toLowerCase());
    if (pair) out[h.id] = { name: pair.name, ...sharedStats(pair, day) };
  }
  return out;
}

export function befriend(a, b) {
  const add = db.prepare('INSERT INTO friendships (user_id,friend_id,confirmed) VALUES (?,?,1) ON CONFLICT(user_id,friend_id) DO UPDATE SET confirmed=1');
  add.run(a, b);
  add.run(b, a);
  dropRequests(a, b);
}
export function dropRequests(a, b) {
  db.prepare('DELETE FROM friend_requests WHERE (sender_id=? AND recipient_id=?) OR (sender_id=? AND recipient_id=?)').run(a, b, b, a);
}
