import { animate, stagger } from './vendor/anime.esm.min.js';
const box = document.getElementById('intro');
const steps = [...box.querySelectorAll('.intro-step')];
const next = document.getElementById('intro-next');
const dots = document.getElementById('intro-pagination');
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const last = steps.length - 1;
let page = 0, finished = true, entrance = [], finishCallback, initialAnswers, touch = null;

function stopEntrance() { entrance.forEach(a => a.revert()); entrance = []; }
function finish(pledged) {
  if (finished) return;
  finished = true; stopEntrance();
  box.hidden = true; document.querySelector('.app').inert = false;
  finishCallback?.({ ...initialAnswers, pledged });
}
function show(index) {
  if (finished) return;
  const previous = page;
  page = Math.max(0, Math.min(last, index)); stopEntrance();
  box.dataset.step = steps[page].dataset.step;
  steps.forEach((step, i) => { step.hidden = i !== page; step.inert = i !== page; });
  [...dots.children].forEach((dot, i) => dot.classList.toggle('on', i === page));
  document.getElementById('intro-position').textContent = `Экран ${page + 1} из ${steps.length}`;
  next.textContent = page === last ? 'Дать слово и начать' : 'Далее';
  box.scrollTop = 0;
  const title = steps[page].querySelector('h2'); title.tabIndex = -1; title.focus({ preventScroll: true });
  if (reduced.matches) return;
  entrance.push(animate(steps[page], { opacity: [0, 1], translateX: [previous > page ? -20 : 20, 0], duration: 280, ease: 'outCubic' }));
  const targets = steps[page].querySelectorAll('.intro-object, .intro-feature-list li');
  if (targets.length) entrance.push(animate(targets, { opacity: [0, 1], translateY: [14, 0], delay: stagger(40), duration: 300, ease: 'outCubic' }));
}
dots.innerHTML = steps.map(() => '<i></i>').join('');
next.addEventListener('click', () => { if (page === last) finish(true); else show(page + 1); });
document.getElementById('intro-skip').addEventListener('click', () => finish(false));
document.addEventListener('keydown', e => {
  if (box.hidden) return;
  if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { e.preventDefault(); show(page + (e.key === 'ArrowRight' ? 1 : -1)); }
  if (e.key === 'Escape') { e.preventDefault(); finish(false); }
  if (e.key === 'Tab') {
    e.preventDefault();
    const controls = [document.getElementById('intro-skip'), next];
    const current = controls.indexOf(document.activeElement);
    controls[current < 0 ? (e.shiftKey ? 0 : 1) : 1 - current].focus();
  }
});
box.addEventListener('touchstart', e => { touch = e.touches.length === 1 ? { x: e.touches[0].clientX, y: e.touches[0].clientY } : null; }, { passive: true });
box.addEventListener('touchend', e => {
  if (!touch) return;
  const dx = e.changedTouches[0].clientX - touch.x, dy = e.changedTouches[0].clientY - touch.y; touch = null;
  if (Math.abs(dx) > 55 && Math.abs(dx) > Math.abs(dy) * 1.5) show(page + (dx < 0 ? 1 : -1));
});
box.addEventListener('touchcancel', () => { touch = null; });
document.addEventListener('visibilitychange', () => { if (document.hidden) stopEntrance(); });
reduced.addEventListener('change', stopEntrance);
window.DisbitIntro = {
  open({ initial = {}, onFinish } = {}) {
    stopEntrance(); touch = null; page = 0;
    initialAnswers = initial; finishCallback = onFinish; finished = false;
    const traveler = document.getElementById('intro-traveler');
    if (!traveler.childElementCount && typeof pathTravelerArtwork === 'function') traveler.innerHTML = pathTravelerArtwork('cap');
    box.hidden = false; document.querySelector('.app').inert = true; show(0);
  }
};
