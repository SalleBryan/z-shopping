// Pages that show someone's account or order are never shown again as they were
// left. Browsers keep the last few pages whole and put them back on Back, so an
// account would still be on screen after signing out, and a "Pay" button would
// still be busy after leaving the payment page. These load again instead.
const SESSION_KEY = 'shop:session';
const LEFT_KEY = 'shop:staff-left';

let on = false;
const hide = () => document.documentElement.style.setProperty('visibility', 'hidden');
const again = () => (hide(), location.reload());

/** Whose session this is: null when nobody is signed in. */
export function whose(raw: string | null): string | null {
  try {
    const s = JSON.parse(raw ?? 'null') as { email?: unknown } | null;
    return s && typeof s.email === 'string' ? s.email : null;
  } catch {
    return null;
  }
}

/** Called by every page that asks for an account, of a customer or of staff. */
export function keepFresh() {
  if (on || typeof window === 'undefined') return;
  on = true;
  // Hidden as it is put away, so nothing of it is seen before it has loaded again.
  addEventListener('pagehide', (e) => e.persisted && hide());
  addEventListener('pageshow', (e) => e.persisted && again());
  // Signed out, or signed in as someone else, in another tab.
  addEventListener('storage', (e) => {
    if (e.key === LEFT_KEY) return void (location.pathname.includes('/admin/') && again());
    if (e.key !== SESSION_KEY && e.key !== null) return;
    const before = whose(e.key ? e.oldValue : null);
    if (before !== null && before !== whose(e.newValue)) again();
  });
}

/** Tells the other tabs of the console that this person signed out. */
export function staffLeft() {
  try {
    localStorage.setItem(LEFT_KEY, String(Date.now()));
  } catch {}
}
