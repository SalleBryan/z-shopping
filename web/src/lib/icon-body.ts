// Build-time lookup for icons named in data files (delivery methods, order
// statuses), so islands get just the paths they need as props. A name is a
// Material Symbol, or a company's own mark ("simple-icons:whatsapp").
import symbolSet from '@iconify-json/material-symbols/icons.json';
import markSet from '@iconify-json/simple-icons/icons.json';

type Set = { icons: Record<string, { body: string }>; aliases?: Record<string, { parent: string }> };
const SETS: Record<string, Set> = { 'material-symbols': symbolSet, 'simple-icons': markSet };

export function iconBody(name: string): string {
  const [id = '', from = 'material-symbols'] = name.split(':').reverse();
  const set = SETS[from];
  const icon = set?.icons[id] ?? set?.icons[set.aliases?.[id]?.parent ?? ''];
  if (!icon) throw new Error(`Unknown icon "${name}"`);
  return icon.body;
}

export const iconBodies = (names: string[]) => Object.fromEntries(names.map((n) => [n, iconBody(n)]));
