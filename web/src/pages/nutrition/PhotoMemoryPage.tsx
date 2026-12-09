import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useDeletePhotoMemory, usePhotoMemory } from '../../api/nutritionPlus';
import { errorMessage } from '../../api/client';
import { Button, Card, ConfirmSheet, EmptyState, ErrorState, PageHeader, PageSpinner, useToast } from '../../components';
import { IconTrash } from '../../components/icons';
import { formatNumber, formatShortDate } from '../../lib/format';

/**
 * Profil › Mémoire des corrections photo (phase 19) : ce que l'application a retenu des corrections de l'analyse
 * photo (libellé IA → aliment choisi, facteur de quantité). Consultation et suppression ; incluse dans l'export.
 */
export function PhotoMemoryPage() {
  const { t } = useTranslation('journal');
  const memory = usePhotoMemory();
  const del = useDeletePhotoMemory();
  const toast = useToast();
  const [confirmAll, setConfirmAll] = useState(false);
  const onError = (e: unknown) => toast.show(errorMessage(e), { variant: 'error' });

  return (
    <div className="mx-auto flex max-w-2xl flex-col gap-4 pb-4">
      <PageHeader title={t('photoMemory.title')} back />
      <p className="text-muted">{t('photoMemory.intro')}</p>
      {memory.isPending ? (
        <PageSpinner />
      ) : memory.isError ? (
        <ErrorState error={memory.error} onRetry={() => void memory.refetch()} />
      ) : memory.data.length === 0 ? (
        <EmptyState title={t('photoMemory.emptyTitle')} description={t('photoMemory.emptyText')} />
      ) : (
        <>
          <Card padded={false}>
            <ul data-testid="photo-memory-list">
              {memory.data.map((m, i) => (
                <li key={m.id} className={i > 0 ? 'flex items-center gap-2 border-t border-divider ps-4' : 'flex items-center gap-2 ps-4'}>
                  <div className="min-w-0 flex-1 py-3">
                    <p className="break-words font-semibold">
                      {m.label} → {m.food_name ?? m.label}
                    </p>
                    <p className="text-sm text-muted">
                      {m.quantity_factor !== 1
                        ? t('photoMemory.factor', { pct: formatNumber(Math.round(m.quantity_factor * 100), 0) })
                        : t('photoMemory.sameQuantity')}
                      {' · '}
                      {t('photoMemory.applied', { count: m.applied_count, n: formatNumber(m.applied_count, 0) })}
                      {' · '}
                      {formatShortDate(m.updated_at)}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => del.mutate(m.id, { onError })}
                    aria-label={t('photoMemory.deleteOne', { label: m.label })}
                    data-testid="photo-memory-delete"
                    className="flex min-h-touch min-w-touch shrink-0 items-center justify-center rounded-full text-muted hover:bg-surface2 active:bg-surface2"
                  >
                    <IconTrash size={20} />
                  </button>
                </li>
              ))}
            </ul>
          </Card>
          <Button variant="secondary" block onClick={() => setConfirmAll(true)} data-testid="photo-memory-clear">
            {t('photoMemory.clear')}
          </Button>
        </>
      )}
      <ConfirmSheet
        open={confirmAll}
        title={t('photoMemory.clearTitle')}
        message={t('photoMemory.clearText')}
        confirmLabel={t('photoMemory.clearConfirm')}
        loading={del.isPending}
        onClose={() => setConfirmAll(false)}
        onConfirm={() => del.mutate('all', { onSuccess: () => setConfirmAll(false), onError })}
      />
    </div>
  );
}
