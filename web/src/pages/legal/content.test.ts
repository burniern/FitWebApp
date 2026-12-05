import { describe, expect, it } from 'vitest';
import { setUiLanguage } from '../../i18n';
import { isLegalSlug, LEGAL_DOCUMENTS, LEGAL_ORDER, legalDocument } from './content';

describe('pages légales (i18n)', () => {
  it('chaque document a un titre et des sections, variables remplacées', () => {
    for (const slug of LEGAL_ORDER) {
      const doc = legalDocument(slug);
      expect(doc.title.length).toBeGreaterThan(3);
      expect(doc.sections.length).toBeGreaterThan(0);
      const text = JSON.stringify(doc);
      expect(text).not.toContain('{{');
    }
    expect(legalDocument('mentions').sections[0]!.paragraphs![0]).toContain('[Nom de l’association]');
  });

  it('compatibilité LEGAL_DOCUMENTS et isLegalSlug', () => {
    expect(LEGAL_DOCUMENTS.conditions.title).toBe('Conditions d’utilisation');
    expect(isLegalSlug('mentions')).toBe(true);
    expect(isLegalSlug('autre')).toBe(false);
  });

  it.each(['de', 'it', 'en'] as const)('%s : sections et listes sous forme de tableaux, traduites', async (lang) => {
    await setUiLanguage(lang);
    try {
      for (const slug of LEGAL_ORDER) {
        const doc = legalDocument(slug);
        expect(Array.isArray(doc.sections), `${lang}/${slug}`).toBe(true);
        for (const s of doc.sections) {
          if (s.paragraphs) expect(Array.isArray(s.paragraphs), `${lang}/${slug}/${s.title}`).toBe(true);
          if (s.items) expect(Array.isArray(s.items), `${lang}/${slug}/${s.title}`).toBe(true);
        }
      }
      expect(legalDocument('conditions').title).not.toBe('Conditions d’utilisation');
    } finally {
      await setUiLanguage('fr');
    }
  });
});
