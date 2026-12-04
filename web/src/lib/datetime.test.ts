import { describe, expect, it } from 'vitest';
import { setPreferences } from './preferences';
import { formatDateTime, formatDay, userTimeZone } from './datetime';

describe('datetime : fuseau de l’utilisateur', () => {
  it('formatDateTime et formatDay suivent le fuseau des préférences, pas celui de l’appareil', () => {
    const instant = '2026-12-01T23:30:00Z';
    setPreferences({ timezone: 'Europe/Zurich' });
    expect(formatDateTime(instant)).toMatch(/2 décembre 2026.*00:30/);
    expect(formatDay(instant)).toBe('2 décembre 2026');
    setPreferences({ timezone: 'America/New_York' });
    expect(formatDateTime(instant)).toMatch(/1 décembre 2026.*18:30/);
    expect(formatDay(instant)).toBe('1 décembre 2026');
  });

  it('date seule : jamais décalée ; fuseau inconnu → appareil', () => {
    setPreferences({ timezone: 'America/Los_Angeles' });
    expect(formatDay('2026-12-01')).toBe('1 décembre 2026');
    setPreferences({ timezone: 'Nulle/Part' });
    expect(userTimeZone()).toBeUndefined();
    expect(formatDay(null)).toBe('—');
  });
});
