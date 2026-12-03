import { useEffect, useMemo, useState } from 'react';
import { usePreferences } from '../lib/preferences';
import { computeAppearance, watchSystemAppearance } from './apply';
import { palette, type Palette, type ResolvedTheme } from './tokens';

/**
 * Couleurs du thème courant en hexadécimal, pour les SVG et graphiques (recharts) qui ne lisent pas les classes
 * Tailwind : `const c = useThemeColors(); <Line stroke={c['accent-text']} />`. Suit le thème et le contraste.
 */
export function useThemeColors(): Palette & { theme: ResolvedTheme } {
  const prefs = usePreferences();
  const [systemTick, setSystemTick] = useState(0);
  useEffect(() => watchSystemAppearance(() => setSystemTick((n) => n + 1)), []);
  return useMemo(() => {
    const a = computeAppearance(prefs.theme, prefs.comfort);
    return { ...palette(a.theme, a.highContrast), theme: a.theme };
  }, [prefs.theme, prefs.comfort, systemTick]);
}
