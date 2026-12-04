import { useTranslation } from 'react-i18next';
import { useState, type ReactNode } from 'react';
import type { BatchIngredient, BatchRecipe } from '@shared/types';
import { scaleMacros } from '@shared/nutrition';
import { cn } from '../../lib/cn';
import { formatKcal, formatNumber } from '../../lib/format';
import {
  applianceLabel,
  crossCheck,
  formatFoodMass,
  formatMinutes,
  formatPercent,
  formatQuantity,
  formatServingsEquivalent,
  safeExternalUrl,
  servingsEquivalent,
  safeImageSrc,
} from '../../lib/batch';
import { usePublicConfig } from '../../api/public';
import { MacroLine } from '../food/MacroLine';
import { IconExternal, IconPot } from '../icons';

interface RecipeViewProps {
  recipe: BatchRecipe;
  /** Portion de l'utilisateur dans le plan (g), pour la nutrition « pour ma portion ». */
  portionG?: number | null;
  /** Actions (ex. « Remplacer cette recette »). */
  actions?: ReactNode;
  /** Niveau du titre (h2 sur une page dédiée, h3 dans une liste). */
  headingLevel?: 2 | 3;
}

/**
 * Fiche d'une recette publiée. Tous les textes viennent du site (données non fiables) : rendus comme texte,
 * jamais en HTML ; lien externe https uniquement ; image servie par le proxy de l'app.
 */
export function RecipeView({ recipe: r, portionG, actions, headingLevel = 3 }: RecipeViewProps) {
  const { t } = useTranslation('batch');
  const Heading = headingLevel === 2 ? 'h2' : 'h3';
  const href = safeExternalUrl(r.source_url);
  const check = crossCheck(r);
  const portion = portionG && portionG > 0 ? scaleMacros(r.per100, portionG) : null;
  const lowCoverage = r.nutrition_coverage < 0.8;
  const equiv = portionG ? formatServingsEquivalent(servingsEquivalent(r, portionG)) : null;

  return (
    <article className="overflow-hidden rounded-2xl border border-divider bg-surface" data-testid="batch-recipe">
      <RecipeImage src={r.image_url} title={r.title} />
      <div className="flex flex-col gap-4 p-4">
        <header className="flex flex-col gap-1">
          <Heading className="text-xl font-bold leading-tight">{r.title}</Heading>
          <p className="flex flex-wrap items-center gap-x-2 text-sm text-muted">
            <span>{r.source_site}</span>
            {href && (
              <a
                href={href}
                target="_blank"
                rel="noopener noreferrer"
                data-testid="batch-recipe-source"
                className="inline-flex min-h-touch items-center gap-1 font-semibold text-accent underline-offset-2 active:underline"
              >
                {t('recipe.original')}
                <IconExternal size={16} />
                <span className="sr-only">{t('recipe.newTab')}</span>
              </a>
            )}
          </p>
        </header>

        <dl className="grid grid-cols-3 gap-2 text-center">
          <Fact label={t('recipe.prep')} value={formatMinutes(r.prep_minutes)} />
          <Fact label={t('recipe.cook')} value={formatMinutes(r.cook_minutes)} />
          <Fact label={t('recipe.total')} value={formatMinutes(r.total_minutes)} />
        </dl>
        <p className="text-sm text-muted">
          {t('recipe.servings')}{' '}
          <span className="font-semibold tabular-nums text-text">
            {r.servings_original ? formatNumber(r.servings_original, 1) : t('recipe.servingsUnknown')}
          </span>
          {r.appliances.length > 0 && (
            <>
              {' '}
              · {t('recipe.appliances')} <span className="text-text">{r.appliances.map(applianceLabel).join(', ')}</span>
            </>
          )}
        </p>

        <section aria-label={t('recipe.nutritionAria')} className="rounded-xl bg-surface2 p-3">
          <h4 className="text-sm font-semibold uppercase tracking-wide text-muted">{t('recipe.nutritionTitle')}</h4>
          <div className="mt-2 grid grid-cols-2 gap-3">
            <div>
              <p className="text-xs text-muted">{t('recipe.per100')}</p>
              <p className="text-lg font-bold tabular-nums">{formatKcal(r.per100.kcal)}</p>
              <MacroLine protein={r.per100.protein_g} carbs={r.per100.carbs_g} fat={r.per100.fat_g} className="gap-x-2" />
            </div>
            {portion && portionG ? (
              <div data-testid="batch-recipe-portion">
                <p className="text-xs text-muted">{t('recipe.myPortion', { portion: formatFoodMass(portionG) })}</p>
                <p className="text-lg font-bold tabular-nums text-accent">{formatKcal(portion.kcal)}</p>
                <MacroLine protein={portion.protein_g} carbs={portion.carbs_g} fat={portion.fat_g} className="gap-x-2" />
                {equiv && <p className="mt-1 text-xs text-muted">{equiv}</p>}
              </div>
            ) : null}
          </div>
          <p className={cn('mt-2 text-sm', lowCoverage ? 'text-carbs' : 'text-muted')}>
            {t('recipe.coverage')} <span className="font-semibold tabular-nums">{formatPercent(r.nutrition_coverage)}</span>
            {lowCoverage && t('recipe.lowCoverage')}
          </p>
          {check && (
            <p className={cn('mt-1 text-sm', check.flagged ? 'text-carbs' : 'text-muted')} data-testid="batch-recipe-crosscheck">
              {t('recipe.siteSays', { site: formatKcal(check.site), computed: formatKcal(check.computed) })}
              {check.flagged ? t('recipe.gap', { gap: formatPercent(check.diffRatio) }) : t('recipe.consistent')}
            </p>
          )}
        </section>

        <section>
          <h4 className="mb-2 text-base font-semibold">{t('recipe.ingredients')}</h4>
          <ul className="flex flex-col divide-y divide-divider">
            {r.ingredients.map((ing, i) => (
              <IngredientRow key={i} ing={ing} />
            ))}
          </ul>
        </section>

        {r.steps.length > 0 && (
          <section>
            <h4 className="mb-2 text-base font-semibold">{t('recipe.steps')}</h4>
            <ol className="flex list-decimal flex-col gap-2 ps-5 marker:font-semibold marker:text-accent">
              {r.steps.map((s, i) => (
                <li key={i} className="whitespace-pre-line">
                  {s}
                </li>
              ))}
            </ol>
          </section>
        )}

        {actions && <div className="flex flex-col gap-2">{actions}</div>}
      </div>
    </article>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl bg-surface2 px-2 py-2">
      <dt className="text-xs text-muted">{label}</dt>
      <dd className="font-semibold tabular-nums">{value}</dd>
    </div>
  );
}

function IngredientRow({ ing }: { ing: BatchIngredient }) {
  const { t } = useTranslation('batch');
  const linked = ing.food_id !== null && ing.food_name;
  return (
    <li className="py-2">
      {/* Texte d’origine du site (contenu, non traduit ni converti) ; la quantité convertie suit. */}
      <p data-original="">{ing.original}</p>
      <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-sm text-muted">
        {linked ? (
          <>
            <span aria-hidden="true">→</span>
            <span>{ing.food_name}</span>
            {ing.grams !== null && <span className="tabular-nums">· {formatQuantity(ing.grams, 'g')}</span>}
            {ing.grams_estimated && <Badge tone="warn">{t('recipe.estimated')}</Badge>}
          </>
        ) : ing.grams === null ? (
          // Sans quantité (sel, poivre, ustensile…) : sans effet sur la nutrition calculée.
          <span className="text-xs">{t('recipe.notCounted')}</span>
        ) : (
          <Badge tone="danger">{t('recipe.notLinked')}</Badge>
        )}
      </p>
    </li>
  );
}

function Badge({ tone, children }: { tone: 'warn' | 'danger'; children: ReactNode }) {
  return (
    <span
      className={cn(
        'rounded-full px-2 py-0.5 text-xs font-semibold',
        tone === 'warn' ? 'bg-carbs/15 text-carbs' : 'bg-danger/15 text-danger',
      )}
    >
      {children}
    </span>
  );
}

/**
 * Photo du plat chargée directement depuis le site d'origine (pas de copie) : sans Referer, chargement différé,
 * sans `crossOrigin` ; repli sur une illustration si l'adresse n'est pas autorisée ou si le chargement échoue.
 */
export function RecipeImage({ src, title, className }: { src: string | null; title: string; className?: string }) {
  // Hôtes autorisés fournis par le serveur (identiques à la CSP img-src) ; liste par défaut tant qu'ils chargent.
  const { t } = useTranslation('batch');
  const hosts = usePublicConfig().data?.recipe_image_hosts;
  const safe = safeImageSrc(src, hosts);
  const [failed, setFailed] = useState(false);
  if (!safe || failed) {
    return (
      <div
        className={cn('flex aspect-[16/9] w-full items-center justify-center bg-surface2 text-muted', className)}
        data-testid="batch-recipe-noimage"
        aria-hidden="true"
      >
        <IconPot size={40} />
      </div>
    );
  }
  return (
    <img
      src={safe}
      alt={t('recipe.photoAlt', { title })}
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={cn('aspect-[16/9] w-full bg-surface2 object-cover', className)}
    />
  );
}
