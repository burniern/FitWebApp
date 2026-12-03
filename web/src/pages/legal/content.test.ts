import { describe, expect, it } from 'vitest';
import '../../i18n';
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
});
