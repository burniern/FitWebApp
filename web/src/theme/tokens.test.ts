import { describe, expect, it } from 'vitest';
import { contrastRatio, hexToChannels, palette, type Palette } from './tokens';

const THEMES = [
  ['sombre', palette('dark')],
  ['clair', palette('light')],
  ['sombre contraste élevé', palette('dark', true)],
  ['clair contraste élevé', palette('light', true)],
] as const;

const BACKGROUNDS = ['bg', 'surface', 'surface-2'] as const;
const TEXTS = ['text', 'text-muted', 'accent-text', 'protein', 'carbs', 'fat', 'water', 'danger', 'warning', 'success'] as const;

describe('contrastes WCAG des jetons', () => {
  it('formule de référence (noir / blanc = 21:1)', () => {
    expect(contrastRatio('#000000', '#FFFFFF')).toBeCloseTo(21, 5);
    expect(contrastRatio('#777777', '#777777')).toBe(1);
    expect(hexToChannels('#C6FF3D')).toBe('198 255 61');
  });

  describe.each(THEMES)('thème %s', (_name, p: Palette) => {
    it.each(TEXTS.flatMap((fg) => BACKGROUNDS.map((bg) => [fg, bg] as const)))('texte %s sur %s ≥ 4,5:1', (fg, bg) => {
      expect(contrastRatio(p[fg], p[bg])).toBeGreaterThanOrEqual(4.5);
    });
    it.each(BACKGROUNDS)('bordure de contrôle sur %s ≥ 3:1', (bg) => {
      expect(contrastRatio(p.border, p[bg])).toBeGreaterThanOrEqual(3);
    });
    it.each(BACKGROUNDS)('anneau de focus sur %s ≥ 3:1', (bg) => {
      expect(contrastRatio(p.focus, p[bg])).toBeGreaterThanOrEqual(3);
    });
    it('texte sur le bouton principal (#C6FF3D) ≥ 4,5:1', () => {
      expect(p['accent-fill']).toBe('#C6FF3D');
      expect(contrastRatio(p['on-accent'], p['accent-fill'])).toBeGreaterThanOrEqual(4.5);
    });
  });

  it('le contraste élevé renforce le texte secondaire et les bordures', () => {
    for (const theme of ['dark', 'light'] as const) {
      const base = palette(theme);
      const hc = palette(theme, true);
      expect(contrastRatio(hc['text-muted'], hc.bg)).toBeGreaterThan(contrastRatio(base['text-muted'], base.bg));
      expect(contrastRatio(hc.border, hc.bg)).toBeGreaterThan(contrastRatio(base.border, base.bg));
    }
  });
});
