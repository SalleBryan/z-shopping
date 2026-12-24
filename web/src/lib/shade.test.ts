import { describe, expect, it } from 'vitest';
import { hexOf, readHex, toneOf } from './shade';

describe('shades', () => {
  it('reads a colour however it is typed', () => {
    expect(readHex(' 8A6F5A ')).toBe('#8a6f5a');
    expect(readHex('#fc0')).toBe('#ffcc00');
    for (const wrong of ['', '#', '#12', '12345', '#gggggg', 'red']) expect(readHex(wrong)).toBeUndefined();
  });
  it('comes back the same from its hue, strength and light', () => {
    for (const hex of ['#000000', '#ffffff', '#808080', '#ff0000', '#00ff00', '#0000ff', '#8a6f5a', '#c9a24b', '#1c1b1a', '#ff00ff']) expect(hexOf(toneOf(hex))).toBe(hex);
  });
  it('knows the main hues', () => {
    expect(toneOf('#ff0000')).toEqual({ hue: 0, strength: 1, light: 1 });
    expect(toneOf('#00ff00').hue).toBe(120);
    expect(toneOf('#0000ff').hue).toBe(240);
  });
});
