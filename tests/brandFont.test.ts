import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { readGlyph } from './brandFontGlyphs';

// The foundry draws "·" at the top of the capitals. The landing page's
// scripts/center-brand-middot.py gives it the shape and height of "•".
describe('Blauer Nue middle dot', () => {
  it.each([500, 700])('sits at the height of the bullet in the %i font', (weight) => {
    const file = readFileSync(
      path.resolve(__dirname, `../public/brand/blauer-nue-${weight}.woff2`),
    );
    const middleDot = readGlyph(file, '·');
    const bullet = readGlyph(file, '•');
    expect(middleDot.id).not.toBe(bullet.id);
    expect(middleDot.outline).toBe(bullet.outline);
    expect(middleDot.advance).toBe(bullet.advance);
  });
});
