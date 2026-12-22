/* Disbit adaptations of Account Menu, Stack Panel, Wheel Picker, Hold Button,
 * Switch Button and Pull Cord by @dorianbaffier (KokonutUI, MIT).
 * Vanilla DOM/WAAPI; existing business handlers remain the source of truth.
 * Attribution: vendor/KOKONUTUI-NOTICE.md. */
'use strict';

const motionUiMs = Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--motion-ui')) || 180;
function motionReduced() {
  return settings.motion === 'reduce' || document.documentElement.dataset.motion === 'reduce' ||
    matchMedia('(prefers-reduced-motion: reduce)').matches;
}
function motionEnter(node, direction = 1, pointer = true) {
  node.getAnimations().forEach(a => a.cancel());
  if (!pointer || motionReduced()) return;
  node.animate([{opacity: 0, transform: `translateX(${direction * 16}px)`},
    {opacity: 1, transform: 'translateX(0)'}], {duration: motionUiMs, easing: 'cubic-bezier(.23,1,.32,1)'});
}

let activeThemeTransition;
async function revealDisbitTheme(trigger, pointer, update) {
  activeThemeTransition?.skipTransition();
  if (!pointer || motionReduced() || !document.startViewTransition) { update(); return; }
  const box = trigger.getBoundingClientRect();
  const x = box.x + box.width / 2, y = box.y + box.height / 2;
  const radius = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
  const transition = document.startViewTransition(update); activeThemeTransition = transition;
  try {
    await transition.ready;
    if (transition !== activeThemeTransition) return;
    await document.documentElement.animate({clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${radius}px at ${x}px ${y}px)`]},
      {duration: 280, easing: 'cubic-bezier(.23,1,.32,1)', pseudoElement: '::view-transition-new(root)'}).finished;
  } catch { /* Interrupted by another selection or tab visibility; update still ran. */ }
  finally { if (activeThemeTransition === transition) activeThemeTransition = null; }
}

// A hold never commits from an animation's finish event: reduced-motion changes
// can finish animations globally. Only the deliberate interaction timer commits.
const holdControllers = new WeakMap();
function enhanceHoldButton(button, enabled = true) {
  let controller = holdControllers.get(button);
  if (controller) { controller.enable(enabled); return; }
  if (!enabled) return;
  let active = true, timer = 0, progress, fill, bypass = false, pointerId = null;
  const originalDescription = button.getAttribute('aria-describedby');
  const help = document.createElement('div'); help.className = 'hold-help sr-only';
  const hint = document.createElement('p'); hint.className = 'hint'; hint.id = `hold-hint-${button.id || 'confirm'}`;
  hint.textContent = 'Удерживай 1 секунду. С клавиатуры нажми Enter.';
  help.append(hint); button.after(help);
  function cancel() {
    clearTimeout(timer); timer = 0; progress?.cancel(); progress = null; fill?.remove();
    button.classList.remove('is-holding');
    if (pointerId !== null && button.hasPointerCapture(pointerId)) button.releasePointerCapture(pointerId);
    pointerId = null;
  }
  function commit() {
    cancel(); if (!active || button.disabled || !button.isConnected || button.getClientRects().length === 0) return;
    bypass = true; button.click(); bypass = false;
  }
  function start() {
    if (!active || button.disabled || timer) return;
    button.classList.add('is-holding');
    fill = document.createElement('span'); fill.className = 'hold-fill'; fill.setAttribute('aria-hidden', 'true'); button.append(fill);
    if (motionReduced()) fill.style.transform = 'scaleX(1)';
    else progress = fill.animate([{transform: 'scaleX(0)'}, {transform: 'scaleX(1)'}], {duration: 1000, easing: 'linear', fill: 'forwards'});
    timer = setTimeout(commit, 1000);
  }
  button.addEventListener('click', event => {
    if (active && !bypass && event.detail !== 0) { event.preventDefault(); event.stopImmediatePropagation(); hint.setAttribute('role', 'status');
      if (button.id === 'btn-save' || button.id === 'proof-send') toast('Удерживай кнопку 1 секунду'); }
  }, true);
  button.addEventListener('pointerdown', event => {
    if (!active || event.button !== 0 || button.disabled) return;
    pointerId = event.pointerId; button.setPointerCapture(pointerId); start();
  });
  button.addEventListener('pointermove', event => {
    if (pointerId !== event.pointerId) return;
    const r = button.getBoundingClientRect();
    if (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom) cancel();
  });
  ['pointerup', 'pointercancel', 'lostpointercapture', 'blur'].forEach(type => button.addEventListener(type, cancel));
  button.addEventListener('keydown', event => {
    if (!active || event.key !== ' ') return;
    event.preventDefault(); if (!event.repeat) start();
  });
  button.addEventListener('keyup', event => { if ([' ', 'Enter'].includes(event.key)) cancel(); });
  window.addEventListener('blur', cancel); window.addEventListener('pagehide', cancel);
  document.addEventListener('visibilitychange', cancel);
  button.closest('dialog')?.addEventListener('close', cancel);
  controller = {enable(value) {
    cancel(); active = value; help.hidden = !value; button.classList.toggle('hold-button', value);
    if (value) button.setAttribute('aria-describedby', [originalDescription, hint.id].filter(Boolean).join(' '));
    else if (originalDescription) button.setAttribute('aria-describedby', originalDescription);
    else button.removeAttribute('aria-describedby');
  }};
  holdControllers.set(button, controller); controller.enable(enabled);
}

// Perspective wheel from the supplied Wheel Picker: one draft, bounded values,
// pointer drag, wheel and arrow keys. Marathon inputs are backing values only.
function wireMotionUI() {
  wireProfileUI();
  wireArchiveUI();
}

// Navigation uses the existing router. Only horizontal drags consume a click.
(() => {
  const dock = document.getElementById('dock');
  const items = [...dock.querySelectorAll('.dock-item')];
  let drag, suppressClick = false;
  function reset() {
    if (!drag) return;
    cancelAnimationFrame(drag.frame);
    drag = null;
    dock.classList.remove('drag-lens');
    dock.style.removeProperty('--drag-x');
  }
  dock.addEventListener('dragstart', e => e.preventDefault());
  dock.addEventListener('pointerdown', e => {
    suppressClick = false;
    if (!e.isPrimary || e.button || motionReduced() || !e.target.closest('.nav-item')) return;
    drag = {id:e.pointerId, x:e.clientX, y:e.clientY};
  });
  dock.addEventListener('pointermove', e => {
    if (drag?.id !== e.pointerId) return;
    if (!drag.bounds) {
      const dx = Math.abs(e.clientX - drag.x), dy = Math.abs(e.clientY - drag.y);
      if (dy > 8 && dy > dx) return reset();
      if (dx < 8) return;
      dock.setPointerCapture(e.pointerId);
      drag.bounds = items.map(el => el.getBoundingClientRect());
      dock.classList.add('drag-lens');
    }
    const first = drag.bounds[0], last = drag.bounds[items.length - 1];
    const x = Math.max(0, Math.min(last.left - first.left, e.clientX - first.left - first.width/2));
    drag.xNext = x;
    if (!drag.frame) drag.frame = requestAnimationFrame(() => {
      dock.style.setProperty('--drag-x', drag.xNext + 'px');
      drag.frame = 0;
    });
  });
  dock.addEventListener('pointerup', e => {
    if (drag?.id !== e.pointerId) return;
    const index = drag.bounds?.findIndex(r => e.clientX >= r.left && e.clientX <= r.right &&
      e.clientY >= r.top && e.clientY <= r.bottom);
    suppressClick = !!drag.bounds;
    reset();
    if (items[index]?.dataset.screen) switchScreen(items[index].dataset.screen);
  });
  dock.addEventListener('click', e => {
    if (suppressClick && e.detail) { e.preventDefault(); e.stopImmediatePropagation(); }
    suppressClick = false;
  }, true);
  dock.addEventListener('lostpointercapture', e => { if (e.target === dock) reset(); });
  dock.addEventListener('pointercancel', reset);
  window.addEventListener('pointerup', reset);
  window.addEventListener('blur', reset);
  window.addEventListener('resize', reset);

  // Additive scale/translate leave the button's layout and native click intact.
  let press, frame;
  function release() {
    if (!press) return;
    cancelAnimationFrame(frame);
    const {button, animation} = press;
    press = null;
    const style = getComputedStyle(button);
    const scale = style.scale, translate = style.translate;
    animation.cancel();
    if (button.isConnected && !motionReduced()) {
      button.animate([{scale, translate}, {scale:'0.987',translate:'0px',offset:.65},
        {scale:'1',translate:'0px'}], {duration:220,easing:'ease-out'});
    }
  }
  document.addEventListener('pointerdown', e => {
    if (!e.isPrimary || e.button) return;
    release();
    const button = e.target.closest('button, [role="button"], a.btn-primary, a.btn-ghost');
    if (!button || button.matches(':disabled,[aria-disabled=true],.hold-button,#intro-fp,[role=switch]') ||
        motionReduced()) return;
    const animation = button.animate([{scale:'1',translate:'0px'}, {scale:'1.045',translate:'0px'}],
      {duration:110,fill:'forwards',easing:'ease-out'});
    press = {button,animation,id:e.pointerId,x:e.clientX,y:e.clientY};
  }, true);
  document.addEventListener('pointermove', e => {
    if (press?.id !== e.pointerId) return;
    const dx = e.clientX - press.x, dy = e.clientY - press.y;
    if (Math.abs(dx)>60 || Math.abs(dy)>36 || motionReduced()) return release();
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => {
      const offset = (6*Math.tanh(dx/32))+'px '+(4*Math.tanh(dy/24))+'px';
      press.animation.effect.setKeyframes([{scale:'1',translate:'0px'}, {scale:'1.045',translate:offset}]);
    });
  }, {passive:true});
  for (const type of ['pointerup','pointercancel','lostpointercapture']) {
    window.addEventListener(type, e => { if (press?.id === e.pointerId) release(); }, true);
  }
  window.addEventListener('blur',release);
  document.addEventListener('visibilitychange',release);
})();
