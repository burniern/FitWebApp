import { afterEach, describe, expect, it } from 'vitest';
import { act } from '@testing-library/react';
import { getPreferences, setPreferences } from '../lib/preferences';
import { mockMatchMedia } from '../test/matchMedia';
import { applyPreferences } from '../app/appearance';
import { resolveTheme, watchSystemAppearance } from './apply';

const root = () => document.documentElement;
const themeColor = () => document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')?.content;

describe('thème', () => {
  let media: ReturnType<typeof mockMatchMedia> | null = null;
  let unwatch: () => void = () => {};
  /** Simule le système puis installe le suivi (comme `installAppearance` au démarrage). */
  const system = (state: Parameters<typeof mockMatchMedia>[0]) => {
    media = mockMatchMedia(state);
    unwatch = watchSystemAppearance(() => applyPreferences(getPreferences()));
    return media;
  };
  afterEach(() => {
    unwatch();
    media?.restore();
    media = null;
  });

  it('auto suit prefers-color-scheme ; forcé l’ignore', () => {
    expect(resolveTheme('auto', 'light')).toBe('light');
    expect(resolveTheme('auto', 'dark')).toBe('dark');
    expect(resolveTheme('light', 'dark')).toBe('light');
    expect(resolveTheme('dark', 'light')).toBe('dark');
  });

  it('auto : applique le thème du système et suit ses changements (theme-color, color-scheme)', () => {
    system({ dark: false });
    act(() => {
      setPreferences({ theme: 'auto' });
      applyPreferences(getPreferences());
    });
    expect(root().dataset.theme).toBe('light');
    expect(root().style.colorScheme).toBe('light');
    expect(themeColor()).toBe('#F4F5F7');
    // Le système passe en sombre : l'appli suit (abonnement installé dans test/setup).
    act(() => {
      media!.setMedia({ dark: true });
    });
    expect(root().dataset.theme).toBe('dark');
    expect(themeColor()).toBe('#0B0D10');
  });

  it('forcé : clair même si le système est sombre', () => {
    system({ dark: true });
    act(() => {
      setPreferences({ theme: 'light' });
    });
    expect(root().dataset.theme).toBe('light');
    act(() => {
      setPreferences({ theme: 'dark' });
    });
    expect(root().dataset.theme).toBe('dark');
  });

  it('grand confort : data-comfort + contraste élevé ; prefers-contrast: more aussi', () => {
    system({ dark: true, contrastMore: false });
    act(() => {
      setPreferences({ comfort: true });
    });
    expect(root().dataset.comfort).toBe('true');
    expect(root().dataset.contrast).toBe('more');
    expect(themeColor()).toBe('#000000');
    act(() => {
      setPreferences({ comfort: false });
    });
    expect(root().dataset.comfort).toBe('false');
    expect(root().dataset.contrast).toBeUndefined();
    act(() => {
      media!.setMedia({ contrastMore: true });
    });
    expect(root().dataset.contrast).toBe('more');
  });

  it('sans matchMedia (jsdom) : sombre par défaut', () => {
    act(() => {
      setPreferences({ theme: 'auto' });
      applyPreferences(getPreferences());
    });
    expect(root().dataset.theme).toBe('dark');
  });
});
