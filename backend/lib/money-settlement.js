import { randomUUID } from 'node:crypto';
import { settleMoneyPenalty } from './money-core.js';

const nextDay = day => new Date(Date.parse(day+'T12:00:00Z')+86400000).toISOString().slice(0,10);
// A preview does not bind the account. Preserve the historical fallback for existing agreements.
export function moneyZone(db,userId,proposed) {
  const saved=db.prepare('SELECT time_zone FROM users WHERE id=?').get(userId)?.time_zone;
  if(saved)return saved;
  if(!proposed || db.prepare('SELECT 1 FROM money_terms WHERE user_id=? LIMIT 1').get(userId))return 'Europe/Moscow';
  try {
    new Intl.DateTimeFormat('en',{timeZone:proposed});
    return proposed;
  } catch { return 'Europe/Moscow'; }
}
export function accountToday(zone, now) {
  try { return new Intl.DateTimeFormat('en-CA',{timeZone:zone||'Europe/Moscow',year:'numeric',month:'2-digit',day:'2-digit'}).format(now); }
  catch { return new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Moscow',year:'numeric',month:'2-digit',day:'2-digit'}).format(now); }
}

// Called only after the user explicitly accepts the new money agreement.
// Conditions take effect tomorrow: editing a promise cannot rewrite today's
// or yesterday's agreed amount. The public API/consent screen is still gated.
export function acceptMoneyTerms(db, { userId, habitId, agreementVersion, agreementHash, consent = null, proposedZone, now = new Date() }) {
  if (!/^[a-zA-Z0-9._-]{1,40}$/.test(agreementVersion||'') || !/^[a-f0-9]{64}$/.test(agreementHash||''))
    throw Error('Published agreement version and SHA-256 are required');
  const habit = db.prepare('SELECT * FROM habits WHERE id=? AND user_id=?').get(habitId,userId);
  const user = db.prepare('SELECT time_zone FROM users WHERE id=?').get(userId);
  if (!habit || !user || habit.archived || habit.stake_mode!=='money' || habit.stake_recipient!=='creators')
    throw Error('Promise is not eligible for real-money terms');
  if (!Number.isInteger(habit.week_target) || habit.week_target<0 || habit.week_target>7) throw Error('Invalid weekly target');
  const amount = habit.stake_amount*100;
  if (!Number.isSafeInteger(amount) || amount<=0) throw Error('Invalid penalty amount');
  const zone=moneyZone(db,userId,proposedZone);
  if(consent?.accountZone && consent.accountZone!==zone) throw Error('Consent mismatch');
  let effectiveDay = nextDay(accountToday(zone,now));
  // A flexible weekly goal starts on a full Monday-to-Sunday period.
  if (habit.week_target>0) while ((new Date(effectiveDay+'T12:00:00Z').getUTCDay()+6)%7!==0) effectiveDay=nextDay(effectiveDay);
  // minimum_rule only records which text was shown; settlement treats both alike.
  // The new rule is prospective and bound to the displayed terms, never inferred from a date.
  if (consent && (!['full-v1','minimum-v1'].includes(consent.rule) || consent.effectiveDay !== effectiveDay ||
      consent.amount !== amount || amount < 1000 || consent.weekTarget !== habit.week_target ||
      JSON.stringify(consent.schedule) !== JSON.stringify(JSON.parse(habit.schedule)) ||
      consent.goalType !== habit.goal_type || consent.goalTarget !== habit.goal_target)) {
    throw Error('Consent mismatch');
  }
  const previous = db.prepare('SELECT id,effective_day AS effectiveDay,amount FROM money_terms WHERE user_id=? AND habit_id=? ORDER BY effective_day DESC LIMIT 1').get(userId,habitId);
  if (previous) return previous;
  const id=randomUUID();
  db.exec('SAVEPOINT accept_money_zone');
  try {
    db.prepare('UPDATE users SET time_zone=? WHERE id=? AND time_zone IS NULL').run(zone,userId);
    db.prepare(`INSERT INTO money_terms(id,user_id,habit_id,effective_day,schedule,week_target,goal_type,goal_target,amount,recipient,agreement_version,agreement_hash,minimum_rule)
      VALUES (?,?,?,?,?,?,?,?,?,'creators',?,?,?)
      ON CONFLICT(user_id,habit_id,effective_day) DO NOTHING`)
      .run(id,userId,habitId,effectiveDay,habit.schedule,habit.week_target,habit.goal_type,habit.goal_target,amount,agreementVersion,agreementHash,consent?.rule === 'full-v1' ? 1 : 0);
    db.exec('RELEASE accept_money_zone');
  } catch(error) {
    db.exec('ROLLBACK TO accept_money_zone; RELEASE accept_money_zone');
    throw error;
  }
  return { id:db.prepare('SELECT id FROM money_terms WHERE user_id=? AND habit_id=? AND effective_day=?').get(userId,habitId,effectiveDay).id,
    effectiveDay,amount };
}

// Bounded, retry-safe server scan. No date/amount/recipient comes from a phone.
// A pending proof blocks that promise's cursor, so
// a later run can reconsider it instead of silently charging or losing it.
export function settleClosedMoneyDays(db, { now = new Date(), maxDays = 31, userId = null, onAccountError = null } = {}) {
  if (!Number.isInteger(maxDays) || maxDays<1 || maxDays>366) throw Error('Invalid scan limit');
  const targets=db.prepare(`SELECT t.user_id,t.habit_id,MIN(t.effective_day) AS first_day,u.time_zone,c.last_day
    FROM money_terms t JOIN users u ON u.id=t.user_id
    LEFT JOIN money_settlement_cursors c ON c.user_id=t.user_id AND c.habit_id=t.habit_id
    ${userId===null?'':'WHERE t.user_id=?'}
    GROUP BY t.user_id,t.habit_id`).all(...(userId===null?[]:[userId]));
  const results=[];
  const blocked = new Set(), days = new Map();
  for(const target of targets) {
    if (blocked.has(target.user_id)) continue;
    try {
      if(!days.has(target.time_zone)) days.set(target.time_zone,accountToday(target.time_zone,now));
      const today=days.get(target.time_zone);
      let day=target.last_day ? nextDay(target.last_day) : target.first_day;
      let processed=0;
      while(day<today && processed<maxDays) {
        const result=settleMoneyPenalty(db,{userId:target.user_id,habitId:target.habit_id,day,today});
        results.push({userId:target.user_id,habitId:target.habit_id,day,...result});
        if (result.reason==='proof-pending') break;
        db.prepare(`INSERT INTO money_settlement_cursors(user_id,habit_id,last_day,last_result) VALUES (?,?,?,?)
          ON CONFLICT(user_id,habit_id) DO UPDATE SET last_day=excluded.last_day,last_result=excluded.last_result`)
          .run(target.user_id,target.habit_id,day,result.status || result.reason || null);
        day=nextDay(day); processed++;
      }
    } catch (error) {
      // Preserve the order of claims on this balance. Retry from the same cursor.
      if (!onAccountError || db.isTransaction) throw error;
      blocked.add(target.user_id);
      onAccountError(error);
    }
  }
  return results;
}
