// Build-time lookup for icons named in data files (delivery methods, order
// statuses), so islands get just the paths they need as props.
import set from '@iconify-json/material-symbols/icons.json';

type Set = { icons: Record<string, { body: string }>; aliases?: Record<string, { parent: string }> };
const symbols = set as Set;

export function iconBody(name: string): string {
  const id = name.replace(/^material-symbols:/, '');
  const icon = symbols.icons[id] ?? symbols.icons[symbols.aliases?.[id]?.parent ?? ''];
  if (!icon) throw new Error(`Unknown Material Symbols icon "${name}"`);
  return icon.body;
}

export const iconBodies = (names: string[]) => Object.fromEntries(names.map((n) => [n, iconBody(n)]));
