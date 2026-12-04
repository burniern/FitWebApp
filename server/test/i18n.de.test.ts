/**
 * Phase 14 : textes serveur en allemand de Suisse (e-mails, notifications push, libellés).
 * Chaque clé du français a une traduction allemande distincte (sauf noms propres), avec les mêmes paramètres
 * `{x}`, sans « ß » et au vouvoiement.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { verifyEmailMail } from '../src/services/emailTemplates';
import { t, type MessageKey } from '../src/services/i18n';

/** Clés du catalogue français, lues dans le source (le catalogue n'est pas exporté). */
const source = readFileSync(join(__dirname, '..', 'src', 'services', 'i18n.ts'), 'utf8');
const frBlock = source.slice(source.indexOf('const FR = {'), source.indexOf('} as const;'));
const KEYS = [...frBlock.matchAll(/^\s+'([\w.]+)':/gm)].map((m) => m[1] as MessageKey);

const params = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
/** Identiques au français par nature (nom de l'app). */
const SAME = new Set<MessageKey>(['push.test.title']);

describe('textes serveur en allemand', () => {
  it('lit bien le catalogue français', () => {
    expect(KEYS.length).toBeGreaterThan(40);
  });

  it.each(KEYS)('%s : traduit, mêmes paramètres, sans « ß » ni tutoiement', (key) => {
    const fr = t('fr', key);
    const de = t('de-CH', key);
    if (!SAME.has(key)) expect(de, key).not.toBe(fr);
    expect(params(de)).toEqual(params(fr));
    expect(de).not.toMatch(/ß/);
    expect(de).not.toMatch(/\b(du|dich|dir|dein\w*)\b/);
  });

  it('remplace les paramètres', () => {
    expect(t('de', 'push.meal.remaining', { energy: '1’200 kcal' })).toBe('Heute bleiben Ihnen noch 1’200 kcal.');
  });
});

// L'e-mail de vérification sort bien en allemand pour une locale « de-CH ».
describe('e-mail en allemand', () => {
  it('objet, salutation, signature et lien', () => {
    const mail = verifyEmailMail({ locale: 'de-CH', publicUrl: 'https://example.test', name: 'Lea', username: 'lea' }, 'https://example.test/v', 24);
    expect(mail.subject).toBe('Bestätigen Sie Ihre E-Mail-Adresse');
    expect(mail.text).toContain('Guten Tag Lea');
    expect(mail.text).toContain('24 Stunde(n)');
    expect(mail.html).toContain('<html lang="de">');
  });
});
