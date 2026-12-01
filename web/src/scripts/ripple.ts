// Touch-point ripples and a light haptic tick for elements marked [data-ripple].
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

function spawnRipple(event: PointerEvent) {
  const host = (event.target as Element | null)?.closest<HTMLElement>('[data-ripple]');
  if (!host || host.matches(':disabled, [aria-disabled="true"]')) return;

  if (!reducedMotion.matches) {
    const rect = host.getBoundingClientRect();
    const size = Math.hypot(rect.width, rect.height) * 2;
    const ripple = document.createElement('span');
    ripple.className = 'ripple';
    ripple.style.width = ripple.style.height = `${size}px`;
    ripple.style.left = `${event.clientX - rect.left - size / 2}px`;
    ripple.style.top = `${event.clientY - rect.top - size / 2}px`;
    host.append(ripple);
    ripple.addEventListener('animationend', () => ripple.remove(), { once: true });
  }

  if (event.pointerType === 'touch' && 'vibrate' in navigator) {
    navigator.vibrate(8);
  }
}

document.addEventListener('pointerdown', spawnRipple, { passive: true });
