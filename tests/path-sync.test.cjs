// Слияние настроек двух устройств: frontend/path-sync.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const { base, merge } = require('../frontend/path-sync.js');
const state = (over = {}) => ({ goals: [{ id: 'g', steps: 7 }], rewards: [], backlog: [], friends: [],
  profile: { name: 'Марина', bit: 10, owned: ['gear:hat'], ...over.profile }, settings: { theme: 'dark', ...over.settings }, ...over.lists });

test('правки разных полей на двух устройствах сохраняются обе', () => {
  const known = base('1', state());
  const { data, local, conflicts } = merge(known, state({ profile: { name: 'Марина К.' } }), state({ settings: { theme: 'light' } }));
  assert.equal(data.profile.name, 'Марина К.'); assert.equal(data.settings.theme, 'light');
  assert.deepEqual(local, ['profile.name']); assert.deepEqual(conflicts, []);
});
test('удалённое на другом устройстве не возвращается со старой копией', () => {
  const known = base('1', state());
  const { data, local } = merge(known, state(), state({ lists: { goals: [] } }));
  assert.deepEqual(data.goals, []); assert.deepEqual(local, []);
});
test('биты складываются, покупки объединяются', () => {
  const known = base('1', state());
  const { data, conflicts } = merge(known, state({ profile: { bit: 13, owned: ['gear:hat', 'gear:cap'] } }), state({ profile: { bit: 6, owned: ['gear:hat', 'scene:ocean'] } }));
  assert.equal(data.profile.bit, 9);
  assert.deepEqual([...data.profile.owned].sort(), ['gear:cap', 'gear:hat', 'scene:ocean']); assert.deepEqual(conflicts, []);
});
test('одно поле изменено с двух сторон: спрашиваем человека', () => {
  const known = base('1', state());
  assert.deepEqual(merge(known, state({ profile: { name: 'А' } }), state({ profile: { name: 'Б' } })).conflicts, ['profile.name']);
  assert.deepEqual(merge(known, state({ profile: { name: 'А' } }), state({ profile: { name: 'А' } })).conflicts, []);
});
test('порядок ключей не считается изменением', () => {
  const known = base('1', state({ lists: { goals: [{ id: 'g', steps: 7 }] } }));
  assert.deepEqual(merge(known, state({ lists: { goals: [{ steps: 7, id: 'g' }] } }), state()).local, []);
});
