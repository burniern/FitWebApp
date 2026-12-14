/**
 * Garde-fou i18n : aucun texte visible en dur dans les fichiers déjà migrés (phase 12 : composants partagés,
 * coquille, écran Aujourd'hui, Préférences ; la phase 13 ajoute ses écrans à `MIGRATED`).
 *
 * Détecte, via l'analyseur TypeScript : les textes JSX contenant des lettres, et les chaînes littérales passées
 * aux attributs visibles ou lus par les lecteurs d'écran (aria-label, title, placeholder, alt, label…).
 * Exceptions : symboles / ponctuation seuls, et les lignes marquées `// i18n-ignore`.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const SRC = join(__dirname, '..');

/** Fichiers et dossiers migrés (relatifs à src/). */
export const MIGRATED = [
  'components',
  'pages/TodayPage.tsx',
  'pages/PreferencesPage.tsx',
  'pages/AppLayout.tsx',
  'pages/TrainingPage.tsx',
  'pages/training',
  'pages/JournalPage.tsx',
  'pages/journal',
  'pages/nutrition',
  'pages/ProgressPage.tsx',
  'pages/progress',
  'pages/ProfileGoalsPage.tsx',
  // Phase 13 — profil, compte, sécurité, administration, pages légales, batch cooking.
  'pages/ProfilePage.tsx',
  'pages/NotificationsPage.tsx',
  'pages/AboutPage.tsx',
  'pages/SupportPage.tsx',
  'pages/WelcomePage.tsx',
  'pages/LoginPage.tsx',
  'pages/PlaceholderPage.tsx',
  'pages/RequireAuth.tsx',
  'pages/account',
  'pages/legal',
  'pages/batch',
  // Phase 22 — social, partages, liste de courses, saisie vocale.
  'pages/social',
  // Phase 21 — santé et données (rapport, import / export, Raccourcis).
  'pages/health',
];

const ATTRIBUTES = new Set([
  'aria-label',
  'aria-description',
  'aria-valuetext',
  'title',
  'placeholder',
  'alt',
  'label',
  'subtitle',
  'description',
  'hint',
  'confirmLabel',
  'ariaLabel',
  'message',
  'error',
]);

const HAS_LETTER = /\p{L}{2,}/u;

function listFiles(rel: string): string[] {
  const abs = join(SRC, rel);
  if (statSync(abs).isFile()) return [abs];
  return readdirSync(abs).flatMap((f) => listFiles(join(rel, f)));
}

export function findHardcoded(file: string, text: string): string[] {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const lines = text.split('\n');
  const out: string[] = [];
  const report = (node: ts.Node, value: string) => {
    const { line } = source.getLineAndCharacterOfPosition(node.getStart());
    if (lines[line]?.includes('i18n-ignore') || lines[line - 1]?.includes('i18n-ignore')) return;
    out.push(`${relative(SRC, file)}:${line + 1} « ${value.trim()} »`);
  };
  const visit = (node: ts.Node) => {
    if (ts.isJsxText(node)) {
      const v = node.getText().replace(/&nbsp;/g, ' ');
      if (HAS_LETTER.test(v)) report(node, v);
    } else if (ts.isJsxAttribute(node) && node.initializer) {
      const name = node.name.getText();
      if (ATTRIBUTES.has(name)) {
        const init = node.initializer;
        const lit = ts.isStringLiteral(init)
          ? init
          : ts.isJsxExpression(init) && init.expression && (ts.isStringLiteral(init.expression) || ts.isNoSubstitutionTemplateLiteral(init.expression))
            ? init.expression
            : null;
        if (lit && HAS_LETTER.test(lit.text)) report(node, `${name}="${lit.text}"`);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return out;
}

describe('chaînes en dur (fichiers migrés vers l’i18n)', () => {
  const files = MIGRATED.flatMap(listFiles).filter((f) => /\.tsx$/.test(f) && !/\.test\.tsx$/.test(f));

  it('analyse bien des fichiers', () => {
    expect(files.length).toBeGreaterThan(30);
  });

  it('aucun texte visible en dur', () => {
    const found = files.flatMap((f) => findHardcoded(f, readFileSync(f, 'utf8')));
    expect(found, found.join('\n')).toEqual([]);
  });

  it('le détecteur repère texte JSX et attributs', () => {
    const sample = `export const A = () => <div aria-label="Fermer" title={'Titre'}>Bonjour {x} <b>ok</b> · 12</div>;`;
    expect(findHardcoded(join(SRC, 'x.tsx'), sample)).toHaveLength(4);
    expect(findHardcoded(join(SRC, 'x.tsx'), `const B = () => <p>{t('a')} · {n}</p>; // rien`)).toEqual([]);
  });
});
