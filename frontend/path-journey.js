/* Visual spec 11–15. Progress and purchases still use the existing product rules. */
function journeyScenePreview(sc, uid = 'preview') {
  const p = walkerPath(sc, .45);
  return `<svg viewBox="0 0 320 132" role="img" aria-label="${escapeHtml(sc.name)}: путешественник на маршруте">
    <defs><linearGradient id="${uid}" x2="0" y2="1"><stop stop-color="${sc.sky[0]}"/><stop offset="1" stop-color="${sc.sky[2]}"/></linearGradient></defs>
    <rect width="320" height="132" fill="url(#${uid})"/>${walkerSky(sc)}${walkerTerrain(sc)}${walkerFinish(sc)}
    <g transform="translate(${p.x} ${p.y})">${walkerFigure(sc)}</g></svg>`;
}
function renderTravelerPreview() {
  const box = document.getElementById('traveler-preview');
  box.innerHTML = `<div class="traveler-studio"><svg viewBox="0 0 220 300" role="img" aria-label="Твой путешественник с выбранным снаряжением">${pathTravelerArtwork(profile.gear || 'hat')}</svg><div><span class="journey-eyebrow">Твой спутник</span><h2>Готов к пути</h2><p>Один персонаж.<br>Все твои маршруты.</p></div></div>`;
}
function cosmeticPreview(kind, id) {
  if (kind === 'gear') return `<svg viewBox="0 0 220 300" aria-hidden="true">${pathTravelerArtwork(id || 'hat')}</svg>`;
  if (kind === 'scene') return journeyScenePreview(sceneOf({ scene: id }), 'purchase-sky');
  if (kind === 'mark') return `<img src="${markSrc(id)}" width="96" height="96" alt=""/>`;
  if (kind === 'icon') return iconOf(id);
  if (kind === 'theme') return `<span class="purchase-swatch" style="background:${THEMES.find(t => t.id === id)?.c || '#4E78FF'}"></span>`;
  return icon('i-heart');
}
function wireJourneyUI() {
  document.getElementById('journey-profile-avatar').onclick = openProfileSheet;
  document.getElementById('choose-traveler-avatar').onclick = () => {
    avaDraft.mark = 'traveler'; avaDraft.photo = null; avaDraft.emoji = null;
    updateAvaPreview(); buildMarkPicker();
  };
  const equipment = document.getElementById('gear-picker').closest('section');
  document.getElementById('journey-scene-shop').closest('section').before(equipment);
}
