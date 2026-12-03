/**
 * Pages légales : MODÈLES à faire valider par un juriste / une fiduciaire avant l'ouverture publique
 * (docs/LANCEMENT_PUBLIC.md). Les éléments entre crochets sont à compléter par l'association.
 *
 * Le texte vit dans l'espace de noms i18n `legal` (`locales/<langue>/legal.json`) : titres, paragraphes et listes
 * structurés pour la relecture et la traduction. `{{association}}`, `{{contact}}` et `{{address}}` sont remplacés
 * par `legal:placeholders.*` (un seul endroit à compléter).
 */
import i18n, { lazyTexts } from '../../i18n';
import { LEGAL_SLUGS, type LegalSlug } from '../../components/LegalLinks';

export type { LegalSlug };

export interface LegalSection {
  title: string;
  paragraphs?: string[];
  items?: string[];
}

export interface LegalDocument {
  slug: LegalSlug;
  title: string;
  short: string;
  /** Date de dernière mise à jour (AAAA-MM-JJ), affichée dans la langue de l'utilisateur. */
  updated: string;
  sections: LegalSection[];
}

/** Date de dernière mise à jour commune aux quatre documents. */
export const LEGAL_UPDATED = '2026-12-02';

export function legalDraftNotice(): string {
  return i18n.t('legal:draftNotice');
}

/** Document dans la langue courante (repli français si la traduction manque). */
export function legalDocument(slug: LegalSlug): LegalDocument {
  const values = {
    association: i18n.t('legal:placeholders.association'),
    contact: i18n.t('legal:placeholders.contact'),
    address: i18n.t('legal:placeholders.address'),
  };
  const raw = i18n.t(`legal:docs.${slug}`, { returnObjects: true, ...values }) as unknown as Omit<LegalDocument, 'slug' | 'updated'>;
  return { slug, updated: LEGAL_UPDATED, title: raw.title, short: raw.short, sections: raw.sections ?? [] };
}

/** Compatibilité : `LEGAL_DOCUMENTS[slug]` relu dans la langue courante à chaque accès. */
export const LEGAL_DOCUMENTS: Record<LegalSlug, LegalDocument> = lazyTexts(
  () => Object.fromEntries(LEGAL_SLUGS.map((s) => [s, legalDocument(s)])) as Record<LegalSlug, LegalDocument>,
);

export const LEGAL_ORDER: LegalSlug[] = [...LEGAL_SLUGS];

export const isLegalSlug = (v: string | undefined): v is LegalSlug => !!v && (LEGAL_ORDER as string[]).includes(v);
