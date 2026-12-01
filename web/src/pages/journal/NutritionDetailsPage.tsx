import { useParams } from 'react-router-dom';
import { MICRONUTRIENTS } from '@shared/types';
import { useDiaryDay } from '../../api/diary';
import { Card, EmptyState, ErrorState, PageHeader, PageSpinner } from '../../components';
import { formatNumber, formatRelativeDay, todayISO } from '../../lib/format';

/** Décimales selon l'ordre de grandeur : les petites valeurs (vitamines en mg/µg) ne s'affichent pas « 0 ». */
export function detailDecimals(value: number, unit: string): number {
  if (unit === 'kcal') return 0;
  const v = Math.abs(value);
  if (v === 0) return 0;
  if (v < 1) return 2;
  if (v < 10 || unit === 'g') return 1;
  return 0;
}

function Row({ label, value, unit }: { label: string; value: number | null | undefined; unit: string }) {
  const known = typeof value === 'number' && Number.isFinite(value);
  return (
    <li className="flex min-h-[44px] items-center justify-between gap-3 border-t border-border/40 first:border-t-0">
      <span>{label}</span>
      <span className={known ? 'tabular-nums font-semibold' : 'text-muted'}>
        {known ? `${formatNumber(value, detailDecimals(value, unit))} ${unit}` : '–'}
      </span>
    </li>
  );
}

/** Détails nutritionnels du jour : nutriments secondaires et micronutriments connus. */
export function NutritionDetailsPage() {
  const { date: param } = useParams();
  const date = param && /^\d{4}-\d{2}-\d{2}$/.test(param) ? param : todayISO();
  const day = useDiaryDay(date);

  return (
    <div className="flex flex-col gap-4 pb-4">
      <PageHeader back title="Détails nutritionnels" subtitle={formatRelativeDay(date)} />
      {day.isPending ? (
        <PageSpinner />
      ) : day.isError ? (
        <ErrorState error={day.error} onRetry={() => void day.refetch()} />
      ) : day.data.entries.length === 0 ? (
        <EmptyState title="Aucun aliment ce jour-là" description="Ajoutez des aliments au journal pour voir le détail." />
      ) : (
        <>
          <Card title="Nutriments">
            <ul data-testid="details-macros">
              <Row label="Énergie" value={day.data.totals.kcal} unit="kcal" />
              <Row label="Protéines" value={day.data.totals.protein_g} unit="g" />
              <Row label="Glucides" value={day.data.totals.carbs_g} unit="g" />
              <Row label="dont sucres" value={day.data.totals.sugars_g} unit="g" />
              <Row label="Lipides" value={day.data.totals.fat_g} unit="g" />
              <Row label="dont acides gras saturés" value={day.data.totals.sat_fat_g} unit="g" />
              <Row label="Fibres" value={day.data.totals.fiber_g} unit="g" />
              <Row label="Sel" value={day.data.totals.salt_g} unit="g" />
            </ul>
          </Card>
          <Card title="Vitamines et minéraux">
            <ul data-testid="details-micros">
              {MICRONUTRIENTS.map((m) => (
                <Row key={m.key} label={m.label} value={day.data.totals.micros[m.key]} unit={m.unit} />
              ))}
            </ul>
          </Card>
          <p className="px-1 text-sm text-muted">
            Les totaux ne comprennent que les aliments dont la valeur est connue (« – » : aucune donnée). Les produits
            Open Food Facts et les saisies manuelles renseignent rarement les micronutriments.
          </p>
        </>
      )}
    </div>
  );
}
