// Tooltips for any element with data-tooltip="...". One floating label, kept
// on <body> so no rounded or clipped container can cut it off. It appears
// after a short hover, at once on keyboard focus, or on a long press on touch
// screens; it sits above the element and flips below near the top edge.
const tip = document.createElement('div');
tip.className = 'lux-tooltip';
tip.id = 'lux-tooltip';
tip.setAttribute('role', 'tooltip');
document.body.append(tip);

let target: HTMLElement | null = null;
let timer = 0;

function place(el: HTMLElement) {
  const r = el.getBoundingClientRect();
  const t = tip.getBoundingClientRect();
  const gap = 10;
  const below = r.top - t.height - gap < 8;
  const left = Math.min(Math.max(8, r.left + r.width / 2 - t.width / 2), innerWidth - t.width - 8);
  tip.style.left = `${left}px`;
  tip.style.top = `${below ? r.bottom + gap : r.top - t.height - gap}px`;
  tip.dataset.side = below ? 'bottom' : 'top';
}

function show(el: HTMLElement) {
  const text = el.dataset.tooltip;
  if (!text) return;
  target = el;
  tip.textContent = text;
  tip.removeAttribute('data-show');
  place(el);
  el.setAttribute('aria-describedby', tip.id);
  requestAnimationFrame(() => tip.setAttribute('data-show', ''));
}

function hide() {
  clearTimeout(timer);
  target?.removeAttribute('aria-describedby');
  target = null;
  tip.removeAttribute('data-show');
}

const owner = (e: Event) => (e.target instanceof Element ? e.target.closest<HTMLElement>('[data-tooltip]') : null);

document.addEventListener('pointerover', (e) => {
  const el = owner(e);
  if (!el || el === target || e.pointerType === 'touch') return;
  clearTimeout(timer);
  timer = window.setTimeout(() => show(el), target ? 0 : 350);
});
document.addEventListener('pointerout', (e) => {
  const el = owner(e);
  if (el && !el.contains(e.relatedTarget as Node | null)) hide();
});
document.addEventListener('focusin', (e) => {
  const el = owner(e);
  if (el?.matches(':focus-visible')) show(el);
});
document.addEventListener('focusout', hide);
document.addEventListener('keydown', (e) => e.key === 'Escape' && hide());
addEventListener('scroll', hide, { passive: true, capture: true });

// Long press on touch screens.
document.addEventListener('pointerdown', (e) => {
  const el = owner(e);
  if (!el || e.pointerType !== 'touch') return;
  clearTimeout(timer);
  timer = window.setTimeout(() => {
    show(el);
    timer = window.setTimeout(hide, 1800);
  }, 500);
});
document.addEventListener('pointerup', (e) => e.pointerType === 'touch' && target === null && clearTimeout(timer));
