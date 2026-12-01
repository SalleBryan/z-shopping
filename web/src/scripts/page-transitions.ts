// When leaving for a product page, name the clicked card's photo so the browser
// morphs it into the product page's main photo (which is named in CSS: .vt-hero).
let lastClicked: Element | null = null;
document.addEventListener('click', (e) => (lastClicked = e.target as Element | null), { capture: true });

window.addEventListener('pageswap', (event: PageSwapEvent) => {
  const { viewTransition, activation } = event;
  const url = activation?.entry?.url;
  if (!viewTransition || !url) return;
  const match = new URL(url).pathname.match(/^\/products\/([a-z0-9-]+)\/?$/);
  if (!match) return;
  // The current page's own hero already carries the name; never use two.
  if (document.querySelector('.vt-hero')) return;
  const selector = `[data-vt-product="${match[1]}"]`;
  // Prefer the photo in the card that was clicked; the same product can appear twice.
  const card = lastClicked?.closest('a, [data-vt-card]');
  const photo =
    (card?.matches(selector) ? card : card?.querySelector(selector)) ?? document.querySelector(selector);
  if (!(photo instanceof HTMLElement)) return;
  photo.style.viewTransitionName = 'product-hero';
  viewTransition.finished.finally(() => (photo.style.viewTransitionName = ''));
});
