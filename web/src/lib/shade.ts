// A colour as a person picks it: the hue, how strong it is and how light.
// Each from 0 to 1, except the hue in degrees.
export interface Tone {
  hue: number;
  strength: number;
  light: number;
}

/** `#rrggbb` out of what someone typed, with or without the # and in its short form; undefined when it is no colour. */
export function readHex(text: string): string | undefined {
  const hex = text.trim().replace(/^#/, '').toLowerCase();
  if (/^[0-9a-f]{3}$/.test(hex)) return `#${[...hex].map((c) => c + c).join('')}`;
  return /^[0-9a-f]{6}$/.test(hex) ? `#${hex}` : undefined;
}

export function toneOf(hex: string): Tone {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as [number, number, number];
  const max = Math.max(r, g, b);
  const span = max - Math.min(r, g, b);
  const turn = !span ? 0 : max === r ? ((g - b) / span) % 6 : max === g ? (b - r) / span + 2 : (r - g) / span + 4;
  return { hue: (turn * 60 + 360) % 360, strength: max ? span / max : 0, light: max };
}

export function hexOf({ hue, strength, light }: Tone): string {
  const part = (n: number) => {
    const k = (n + hue / 60) % 6;
    const value = light * (1 - strength * Math.max(0, Math.min(k, 4 - k, 1)));
    return Math.round(value * 255)
      .toString(16)
      .padStart(2, '0');
  };
  return `#${part(5)}${part(3)}${part(1)}`;
}
