/**
 * Ressources françaises (langue de référence) : embarquées dans le bundle principal. Les autres langues sont
 * chargées à la demande (`src/i18n/index.ts`). Les clés de ces fichiers définissent les types de `t()`.
 */
import admin from '../locales/fr/admin.json';
import auth from '../locales/fr/auth.json';
import batch from '../locales/fr/batch.json';
import coach from '../locales/fr/coach.json';
import common from '../locales/fr/common.json';
import errors from '../locales/fr/errors.json';
import health from '../locales/fr/health.json';
import journal from '../locales/fr/journal.json';
import legal from '../locales/fr/legal.json';
import profile from '../locales/fr/profile.json';
import server from '../locales/fr/server.json';
import social from '../locales/fr/social.json';
import progress from '../locales/fr/progress.json';
import today from '../locales/fr/today.json';
import training from '../locales/fr/training.json';

export const frResources = { common, auth, today, journal, training, coach, progress, profile, batch, admin, legal, errors, server, social, health };
export type Resources = typeof frResources;
