/* Архив обещаний. Записи не удаляются: история, номера и шаги марафонов остаются. */
'use strict';
function habitPausedOn(habit, day) {
  return Array.isArray(habit.archivePeriods) && habit.archivePeriods.some(p => day >= p.from && (!p.to || day < p.to));
}
let archiveBusy = false;
function wireArchiveUI() {
  document.getElementById('detail-archive').onclick = async () => {
    const h = habits.find(h => h.id === hstatId); if (!h || archiveBusy) return;
    if (h.archived) { await setHabitArchived(h.id, false); return; }
    closeSheet('hstat-overlay'); await setHabitArchived(h.id, true);
  };
  renderArchiveList();
}
async function setHabitArchived(id, archived) {
  if (archiveBusy) return;
  const h = habits.find(h => h.id === id); if (!h) return;
  archiveBusy = true; const token = authToken; renderArchiveList();
  try {
    let next;
    if (API && authToken) {
      next = await apiCallStrict('PUT', `/habits/${id}/archive`, {archived,day:TODAY});
      if (token !== authToken) return;
      if (next.error) {
        // A lost response may hide a successful operation. Reconcile, never claim success.
        const remote = await apiCallStrict('GET', '/habits?includeArchived=1');
        if (token !== authToken) return;
        const actual = Array.isArray(remote) && remote.find(x => x.id === id);
        if (!actual || actual.archived !== archived) { toast(next.error); return; }
        next = actual;
      }
    } else {
      next = structuredClone(h); next.archived = archived; next.archivePeriods ||= [];
      if (archived) next.archivePeriods.push({from:TODAY,to:null});
      else if (next.archivePeriods.at(-1)?.to === null) next.archivePeriods.at(-1).to = TODAY;
    }
    if (token !== authToken || !habits.includes(h)) return;
    Object.assign(h, next); save(); render(); renderProfile();
    if (!document.getElementById('hstat-overlay').hidden) renderHabitStats();
    if (archived) toast(`«${h.name}» в архиве`, {action: 'Отменить', onAction: () => setHabitArchived(id, false)});
    else toast(`«${h.name}» снова в списке`);
  } finally { archiveBusy = false; renderArchiveList(); }
}
function renderArchiveList() {
  const list = document.getElementById('archive-list'); if (!list) return;
  const archived = habits.filter(h => h.archived);
  list.innerHTML = archived.length ? archived.map(h => `<div class="menu-row"><span><b>${escapeHtml(h.name)}</b><small>Выполнено ${Object.keys(h.history).filter(day => doneOn(h, day)).length}</small></span>
    <button class="text-btn" type="button" data-restore="${escapeHtml(h.id)}" aria-label="Восстановить: ${escapeHtml(h.name)}"${archiveBusy ? ' disabled' : ''}>Восстановить</button></div>`).join('')
    : '<p class="menu-note">Сюда попадают обещания на паузе. История и шаги марафонов сохраняются.</p>';
  list.querySelectorAll('[data-restore]').forEach(b => b.onclick = () => setHabitArchived(b.dataset.restore, false));
}
