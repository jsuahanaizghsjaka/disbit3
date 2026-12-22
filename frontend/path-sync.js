/* Слияние настроек двух устройств по полям. Версию выдаёт сервер, часы телефона
   не участвуют. «Основа» помнит отпечаток каждого поля в последней общей версии:
   по ней видно, что изменилось здесь, а что на другом устройстве. */
(function (root) {
  'use strict';
  const LISTS = ['goals', 'rewards', 'friends', 'backlog'];
  const RECORDS = ['profile', 'settings'];

  // Порядок ключей не важен: разные устройства собирают один и тот же объект по-разному.
  function stable(value) {
    if (Array.isArray(value)) return '[' + value.map(stable).join(',') + ']';
    if (value && typeof value === 'object') return '{' + Object.keys(value).filter(key => value[key] !== undefined).sort()
      .map(key => JSON.stringify(key) + ':' + stable(value[key])).join(',') + '}';
    return JSON.stringify(value ?? null);
  }
  function mark(value) {
    const text = stable(value);
    let a = 0xdeadbeef, b = 0x41c6ce57;
    for (let i = 0; i < text.length; i++) {
      const code = text.charCodeAt(i);
      a = Math.imul(a ^ code, 2654435761); b = Math.imul(b ^ code, 1597334677);
    }
    return (a >>> 0).toString(36) + (b >>> 0).toString(36) + text.length.toString(36);
  }
  function fields(data) {
    const list = LISTS.filter(name => Array.isArray(data?.[name])).map(name => [name, data[name]]);
    for (const name of RECORDS) for (const key of Object.keys(data?.[name] || {})) list.push([name + '.' + key, data[name][key]]);
    return new Map(list);
  }
  function base(version, data) {
    return { v: String(version), bit: Number(data?.profile?.bit) || 0,
      marks: Object.fromEntries([...fields(data)].map(([key, value]) => [key, mark(value)])) };
  }
  // local: поля, которые надо отправить; conflicts: изменены с обеих сторон по-разному.
  function merge(known, localData, remoteData) {
    const mine = fields(localData), theirs = fields(remoteData);
    const data = { ...remoteData, profile: { ...remoteData?.profile }, settings: { ...remoteData?.settings } };
    const local = [], conflicts = [];
    const put = (key, value) => {
      const [name, field] = key.split('.');
      if (field) data[name][field] = value; else data[name] = value;
    };
    for (const [key, value] of mine) {
      const own = mark(value), other = theirs.has(key) ? mark(theirs.get(key)) : undefined;
      if (own === other || own === known.marks[key]) continue;
      if (other === known.marks[key]) { put(key, value); local.push(key); continue; }
      if (key === 'profile.bit') {
        put(key, Math.max(0, (Number(theirs.get(key)) || 0) + (Number(value) || 0) - known.bit)); local.push(key); continue;
      }
      if (key === 'profile.owned') {
        put(key, [...new Set([...(theirs.get(key) || []), ...(value || [])])]); local.push(key); continue;
      }
      conflicts.push(key);
    }
    return { data, local, conflicts };
  }
  root.DisbitSync = { base, merge, mark };
  if (typeof module !== 'undefined' && module.exports) module.exports = root.DisbitSync;
})(typeof globalThis === 'undefined' ? window : globalThis);
