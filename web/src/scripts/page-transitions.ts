// When leaving for a product page, name the clicked card's photo so the browser
// morphs it into the product page's main photo (which is named in CSS: .vt-hero).
window.addEventListener('pageswap', (event: PageSwapEvent) => {
  const { viewTransition, activation } = event;
  const url = activation?.entry?.url;
  if (!viewTransition || !url) return;
  const match = new URL(url).pathname.match(/^\/products\/([a-z0-9-]+)\/?$/);
  if (!match) return;
  // The current page's own hero already carries the name; never use two.
  if (document.querySelector('.vt-hero')) return;
  const photo = document.querySelector<HTMLElement>(`[data-vt-product="${match[1]}"]`);
  if (!photo) return;
  photo.style.viewTransitionName = 'product-hero';
  viewTransition.finished.finally(() => (photo.style.viewTransitionName = ''));
});
