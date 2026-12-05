/**
 * Configuration publique (phase 10) : ce que l'écran d'accueil doit savoir avant toute connexion (mode
 * d'inscription, clé de site Turnstile, âge minimum, version des CGU, liens de dons, IA, e-mails).
 */
import type { FastifyInstance } from 'fastify';
import type { PublicConfig } from '../../../shared/types';
import { emailsEnabled } from '../services/mailer';
import { stripeAutoEnabled } from '../services/donations';
import { getSettings } from '../services/platformSettings';
import { recipeImageHosts } from '../services/recipeImageHosts';
import { MIN_AGE } from './signup';

export async function publicRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/public/config', async (): Promise<PublicConfig> => {
    const { config, db } = app.deps;
    const settings = getSettings(db, config);
    return {
      signup_mode: settings.signup_mode,
      turnstile_site_key: config.turnstile?.siteKey ?? null,
      min_age: MIN_AGE,
      legal_version: config.legalVersion,
      donation_links: settings.donation_links,
      donations_auto: stripeAutoEnabled(db, config),
      ai_enabled: app.deps.claude !== null && settings.ai_enabled,
      emails_enabled: emailsEnabled(config),
      recipe_image_hosts: recipeImageHosts(config.recipeSites),
    };
  });
}
