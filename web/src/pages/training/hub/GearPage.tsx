import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { GymEquipment, GymEquipmentKind, GymLocation } from '@shared/types';
import { errorMessage } from '../../../api/client';
import {
  coachKeys,
  createLink,
  deleteLink,
  useCreateLocation,
  useDeleteEquipment,
  useDeleteLocation,
  useGymLocations,
  useLinks,
  useSaveEquipment,
  useUpdateLocation,
} from '../../../api/coach';
import { useExerciseMap } from '../../../api/training';
import { BottomSheet, Button, Card, ConfirmSheet, EmptyState, ErrorState, Input, NumberField, PageHeader, SegmentedControl, Switch, useToast } from '../../../components';
import { ExercisePicker } from '../../../components/training';
import { IconPlus, IconTrash } from '../../../components/icons';
import { cn } from '../../../lib/cn';
import { configOf, equipmentSummary, KIND_LABELS, KIND_ORDER, kgText, loadsPreview, num } from '../../../lib/coach';
import {
  addWeight,
  BAR_PRESETS,
  draftConfig,
  draftFromEquipment,
  draftToInput,
  generateWeights,
  linkDiff,
  newDraft,
  removeWeight,
  type EquipmentDraft,
  type PlateDraft,
} from '../../../lib/gear';
import { Badge, LoadingBlock } from './ui';

// ───────────── Petits éditeurs ─────────────

function WeightChips({ weights, onRemove, label }: { weights: number[]; onRemove: (kg: number) => void; label: string }) {
  if (weights.length === 0) return <p className="text-sm text-muted">Aucun poids pour l’instant.</p>;
  return (
    <ul className="flex flex-wrap gap-2" aria-label={label}>
      {weights.map((w) => (
        <li key={w}>
          <button
            type="button"
            onClick={() => onRemove(w)}
            aria-label={`Retirer ${kgText(w)}`}
            data-testid="gear-weight-chip"
            className="flex min-h-touch items-center gap-1.5 rounded-xl border border-border bg-surface2 px-3 font-semibold tabular-nums active:bg-border"
          >
            {num(w)} <span aria-hidden="true" className="text-muted">×</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

function AddWeight({ onAdd, label, testId }: { onAdd: (kg: number) => void; label: string; testId: string }) {
  const [v, setV] = useState<number | null>(null);
  return (
    <div className="flex items-end gap-2">
      <NumberField label={label} value={v} onChange={setV} unit="kg" className="flex-1" data-testid={testId} />
      <Button
        variant="secondary"
        disabled={v === null || v <= 0}
        onClick={() => {
          if (v !== null && v > 0) onAdd(v);
          setV(null);
        }}
        aria-label={`${label} : ajouter`}
      >
        Ajouter
      </Button>
    </div>
  );
}

function PlatesEditor({ plates, onChange }: { plates: PlateDraft[]; onChange: (p: PlateDraft[]) => void }) {
  const set = (i: number, patch: Partial<PlateDraft>) => onChange(plates.map((p, k) => (k === i ? { ...p, ...patch } : p)));
  return (
    <div className="flex flex-col gap-2">
      <p className="text-sm font-medium text-muted">Disques (poids × nombre de paires)</p>
      {plates.length === 0 && <p className="text-sm text-muted">Aucun disque : barre seule.</p>}
      {plates.map((p, i) => (
        <div key={i} className="flex items-end gap-2" data-testid="gear-plate-row">
          <NumberField label={i === 0 ? 'Poids' : undefined} aria-label={`Disque ${i + 1} : poids`} value={p.kg} onChange={(kg) => set(i, { kg })} unit="kg" className="flex-1" data-testid="gear-plate-kg" />
          <NumberField
            label={i === 0 ? 'Paires' : undefined}
            aria-label={`Disque ${i + 1} : nombre de paires`}
            value={p.pairs}
            onChange={(pairs) => set(i, { pairs })}
            integer
            decimals={0}
            className="w-24"
            data-testid="gear-plate-pairs"
          />
          <Button variant="ghost" size="icon" aria-label={`Retirer le disque ${i + 1}`} onClick={() => onChange(plates.filter((_, k) => k !== i))}>
            <IconTrash size={20} />
          </Button>
        </div>
      ))}
      <Button variant="secondary" icon={<IconPlus size={20} />} onClick={() => onChange([...plates, { kg: null, pairs: 1 }])} data-testid="gear-plate-add">
        Ajouter des disques
      </Button>
    </div>
  );
}

function LevelsEditor({ levels, onChange }: { levels: string[]; onChange: (l: string[]) => void }) {
  return (
    <div className="flex flex-col gap-2">
      <p className="text-sm font-medium text-muted">Niveaux, du plus léger au plus résistant</p>
      {levels.map((l, i) => (
        <div key={i} className="flex items-end gap-2">
          <Input aria-label={`Niveau ${i + 1}`} value={l} maxLength={30} onChange={(e) => onChange(levels.map((x, k) => (k === i ? e.target.value : x)))} className="flex-1" />
          <Button variant="ghost" size="icon" aria-label={`Retirer le niveau ${i + 1}`} onClick={() => onChange(levels.filter((_, k) => k !== i))}>
            <IconTrash size={20} />
          </Button>
        </div>
      ))}
      <Button variant="secondary" icon={<IconPlus size={20} />} disabled={levels.length >= 10} onClick={() => onChange([...levels, ''])}>
        Ajouter un niveau
      </Button>
    </div>
  );
}

function MachineExercises({ ids, onChange }: { ids: string[]; onChange: (ids: string[]) => void }) {
  const [picker, setPicker] = useState(false);
  const map = useExerciseMap(ids);
  return (
    <div className="flex flex-col gap-2">
      <p className="text-sm font-medium text-muted">Exercices faits sur cette machine</p>
      {ids.length === 0 && <p className="text-sm text-muted">Aucun : le coach l’utilisera pour les exercices « machine » si c’est la seule.</p>}
      <ul className="flex flex-col gap-1">
        {ids.map((id) => (
          <li key={id} className="flex min-h-touch items-center gap-2 rounded-xl bg-surface2 ps-3" data-testid="gear-machine-exercise">
            <span className="min-w-0 flex-1 truncate">{map.get(id)?.name ?? id}</span>
            <Button variant="ghost" size="icon" aria-label={`Dissocier ${map.get(id)?.name ?? id}`} onClick={() => onChange(ids.filter((x) => x !== id))}>
              <IconTrash size={20} />
            </Button>
          </li>
        ))}
      </ul>
      <Button variant="secondary" icon={<IconPlus size={20} />} onClick={() => setPicker(true)} data-testid="gear-machine-link">
        Associer un exercice
      </Button>
      <ExercisePicker open={picker} onClose={() => setPicker(false)} onSelect={(ex) => onChange(ids.includes(ex.id) ? ids : [...ids, ex.id])} title="Associer un exercice" />
    </div>
  );
}

// ───────────── Éditeur d'équipement ─────────────

function EquipmentSheet({
  draft: initial,
  location,
  onClose,
}: {
  draft: EquipmentDraft;
  location: GymLocation;
  onClose: () => void;
}) {
  const [d, setD] = useState<EquipmentDraft>(initial);
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [saving, setSaving] = useState(false);
  const save = useSaveEquipment();
  const remove = useDeleteEquipment();
  const links = useLinks(d.kind === 'machine' ? location.id : null);
  const qc = useQueryClient();
  const toast = useToast();
  const patch = (p: Partial<EquipmentDraft>) => {
    setError(null);
    setD((x) => ({ ...x, ...p }));
  };
  const setGenerator = (p: Partial<Pick<EquipmentDraft, 'from' | 'to' | 'step'>>) => {
    const next = { ...d, ...p };
    const generated = generateWeights(next.from, next.to, next.step);
    patch({ ...p, ...(generated.length ? { weights: generated } : {}) });
  };
  const cfg = draftConfig(d);

  const submit = async () => {
    const input = draftToInput(d, location.id);
    if (typeof input === 'string') {
      setError(input);
      return;
    }
    setSaving(true);
    try {
      const saved = await save.mutateAsync({ id: d.id, input });
      if (input.kind === 'machine') {
        const current = (links.data ?? []).filter((l) => l.equipment_id === saved.id);
        const diff = linkDiff(current, d.exerciseIds);
        await Promise.all([
          ...diff.create.map((exercise_id) => createLink({ exercise_id, equipment_id: saved.id })),
          ...diff.remove.map((id) => deleteLink(id)),
        ]);
        void qc.invalidateQueries({ queryKey: coachKeys.all });
      }
      toast.show('Matériel enregistré.', { variant: 'success' });
      onClose();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <BottomSheet
      open
      onClose={onClose}
      title={`${d.id ? 'Modifier' : 'Ajouter'} : ${KIND_LABELS[d.kind].toLowerCase()}`}
      className="h-[92%]"
      footer={
        <div className="flex flex-col gap-2 pb-3">
          {error && (
            <p role="alert" className="text-sm text-danger" data-testid="gear-error">
              {error}
            </p>
          )}
          <div className="flex gap-2">
            {d.id !== null && (
              <Button variant="danger" onClick={() => setConfirmDelete(true)} aria-label="Supprimer cet équipement" size="icon">
                <IconTrash size={20} />
              </Button>
            )}
            <Button block size="lg" loading={saving} onClick={() => void submit()} data-testid="gear-save">
              Enregistrer
            </Button>
          </div>
        </div>
      }
    >
      <div className="flex flex-col gap-4">
        <Input label="Nom" value={d.name} maxLength={80} onChange={(e) => patch({ name: e.target.value })} data-testid="gear-equipment-name" />

        {d.kind === 'dumbbells' && (
          <>
            <SegmentedControl
              kind="radio"
              ariaLabel="Type d’haltères"
              value={d.dumbbellMode}
              onChange={(dumbbellMode) => patch({ dumbbellMode })}
              options={[
                { value: 'fixed', label: 'Poids fixes' },
                { value: 'adjustable', label: 'Réglables' },
              ]}
              testIdPrefix="gear-dumbbell-mode"
            />
            {d.dumbbellMode === 'fixed' ? (
              <>
                <p className="text-sm text-muted">Générer la liste : de … à … kg, par … kg (charge par haltère).</p>
                <div className="grid grid-cols-3 gap-2">
                  <NumberField label="De" value={d.from} onChange={(from) => setGenerator({ from })} unit="kg" data-testid="gear-dumbbell-from" />
                  <NumberField label="À" value={d.to} onChange={(to) => setGenerator({ to })} unit="kg" data-testid="gear-dumbbell-to" />
                  <NumberField label="Par" value={d.step} onChange={(step) => setGenerator({ step })} unit="kg" data-testid="gear-dumbbell-step" />
                </div>
                <WeightChips weights={d.weights} label="Poids d’haltères" onRemove={(kg) => patch({ weights: removeWeight(d.weights, kg) })} />
                <AddWeight label="Ajouter un poids" onAdd={(kg) => patch({ weights: addWeight(d.weights, kg) })} testId="gear-weight-add" />
              </>
            ) : (
              <>
                <NumberField label="Poids de la poignée" value={d.handle} onChange={(handle) => patch({ handle })} unit="kg" data-testid="gear-handle-weight" />
                <PlatesEditor plates={d.plates} onChange={(plates) => patch({ plates })} />
              </>
            )}
          </>
        )}

        {d.kind === 'barbell' && (
          <>
            <NumberField label="Poids de la barre" value={d.bar} onChange={(bar) => patch({ bar })} unit="kg" data-testid="gear-bar-weight" />
            <div className="flex flex-wrap gap-2" role="group" aria-label="Choix rapide du poids de barre">
              {BAR_PRESETS.map((b) => (
                <button
                  key={b.kg}
                  type="button"
                  aria-pressed={d.bar === b.kg}
                  onClick={() => patch({ bar: b.kg })}
                  data-testid={`gear-bar-preset-${b.kg}`}
                  className={cn('min-h-touch rounded-xl border px-3 font-medium', d.bar === b.kg ? 'border-accent bg-accent/15 text-accent' : 'border-border bg-surface2')}
                >
                  {b.label}
                </button>
              ))}
            </div>
            <PlatesEditor plates={d.plates} onChange={(plates) => patch({ plates })} />
          </>
        )}

        {d.kind === 'machine' && (
          <>
            <div className="grid grid-cols-2 gap-2">
              <NumberField label="Pas" value={d.machineStep} onChange={(machineStep) => patch({ machineStep })} unit="kg" data-testid="gear-machine-step" />
              <NumberField label="Micro-plaque (facultatif)" value={d.micro} onChange={(micro) => patch({ micro })} unit="kg" data-testid="gear-machine-micro" />
              <NumberField label="Minimum" value={d.machineMin} onChange={(machineMin) => patch({ machineMin })} unit="kg" data-testid="gear-machine-min" />
              <NumberField label="Maximum" value={d.machineMax} onChange={(machineMax) => patch({ machineMax })} unit="kg" data-testid="gear-machine-max" />
            </div>
            <MachineExercises ids={d.exerciseIds} onChange={(exerciseIds) => patch({ exerciseIds })} />
          </>
        )}

        {d.kind === 'kettlebells' && (
          <>
            <WeightChips weights={d.weights} label="Kettlebells" onRemove={(kg) => patch({ weights: removeWeight(d.weights, kg) })} />
            <AddWeight label="Ajouter un kettlebell" onAdd={(kg) => patch({ weights: addWeight(d.weights, kg) })} testId="gear-weight-add" />
          </>
        )}

        {d.kind === 'bands' && <LevelsEditor levels={d.levels} onChange={(levels) => patch({ levels })} />}

        {d.kind === 'bodyweight' && (
          <>
            <p className="text-sm text-muted">Lests disponibles (ceinture, gilet…). Sans lest, le coach fait progresser les répétitions.</p>
            <WeightChips weights={d.weights} label="Lests" onRemove={(kg) => patch({ weights: removeWeight(d.weights, kg) })} />
            <AddWeight label="Ajouter un lest" onAdd={(kg) => patch({ weights: addWeight(d.weights, kg) })} testId="gear-weight-add" />
          </>
        )}

        <div className="rounded-xl bg-surface2 p-3" data-testid="gear-preview">
          <p className="text-sm font-medium text-muted">{d.kind === 'bands' ? 'Niveaux disponibles' : 'Charges disponibles'}</p>
          <p className="tabular-nums">{typeof cfg === 'string' ? cfg : loadsPreview(cfg)}</p>
        </div>
      </div>
      <ConfirmSheet
        open={confirmDelete}
        title="Supprimer cet équipement ?"
        message="Les séances passées sont conservées ; leurs séries ne seront plus liées à cet équipement."
        loading={remove.isPending}
        onClose={() => setConfirmDelete(false)}
        onConfirm={() =>
          d.id !== null &&
          remove.mutate(d.id, {
            onSuccess: () => {
              setConfirmDelete(false);
              onClose();
            },
            onError: (e) => {
              setConfirmDelete(false);
              setError(errorMessage(e));
            },
          })
        }
      />
    </BottomSheet>
  );
}

// ───────────── Lieux ─────────────

function LocationSheet({ location, onClose }: { location: GymLocation | null; onClose: () => void }) {
  const [name, setName] = useState(location?.name ?? '');
  const [isDefault, setIsDefault] = useState(location?.is_default ?? false);
  const create = useCreateLocation();
  const update = useUpdateLocation();
  const m = location ? update : create;
  const submit = () => {
    const input = { name: name.trim().slice(0, 60), is_default: isDefault };
    if (!input.name) return;
    const opts = { onSuccess: onClose };
    if (location) update.mutate({ id: location.id, input }, opts);
    else create.mutate(input, opts);
  };
  return (
    <BottomSheet
      open
      onClose={onClose}
      title={location ? 'Renommer le lieu' : 'Nouveau lieu'}
      footer={
        <div className="pb-3">
          <Button block size="lg" loading={m.isPending} disabled={!name.trim()} onClick={submit} data-testid="gear-save">
            Enregistrer
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-3">
        <Input label="Nom du lieu" placeholder="Salle, Maison, Hôtel…" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} data-testid="gear-location-name" />
        <div className="flex items-center justify-between gap-3">
          <span className="font-medium">Lieu par défaut</span>
          <Switch checked={isDefault} onChange={setIsDefault} label="Lieu par défaut" disabled={location?.is_default} />
        </div>
        {m.isError && (
          <p role="alert" className="text-sm text-danger">
            {errorMessage(m.error)}
          </p>
        )}
      </div>
    </BottomSheet>
  );
}

function EquipmentRow({ e, onEdit }: { e: GymEquipment; onEdit: () => void }) {
  const cfg = configOf(e);
  return (
    <li>
      <button type="button" onClick={onEdit} data-testid="gear-equipment-item" className="flex min-h-[64px] w-full flex-col items-start rounded-xl bg-surface2 px-4 py-3 text-start active:bg-border">
        <span className="flex w-full items-start justify-between gap-2">
          <span className="min-w-0 break-words font-semibold">{e.name}</span>
          <Badge>{KIND_LABELS[e.kind]}</Badge>
        </span>
        <span className="text-sm text-muted">{equipmentSummary(cfg)}</span>
        <span className="text-sm tabular-nums">{loadsPreview(cfg, 8)}</span>
      </button>
    </li>
  );
}

/** `/profil/materiel` : lieux et équipements réellement disponibles (le coach s'en sert pour les paliers de charge). */
export function GearPage() {
  const locations = useGymLocations();
  const [selected, setSelected] = useState<number | null>(null);
  const [locationSheet, setLocationSheet] = useState<{ location: GymLocation | null } | null>(null);
  const [editor, setEditor] = useState<EquipmentDraft | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const update = useUpdateLocation();
  const remove = useDeleteLocation();
  const toast = useToast();

  useEffect(() => {
    const list = locations.data;
    if (!list?.length) return;
    if (selected === null || !list.some((l) => l.id === selected)) setSelected((list.find((l) => l.is_default) ?? list[0]!).id);
  }, [locations.data, selected]);

  const current = locations.data?.find((l) => l.id === selected) ?? null;

  return (
    <>
      <PageHeader title="Mon matériel" subtitle="Charges réellement disponibles" back />
      {locations.isPending ? (
        <LoadingBlock />
      ) : locations.isError ? (
        <ErrorState error={locations.error} onRetry={() => void locations.refetch()} title="Matériel indisponible" />
      ) : (
        <div className="flex flex-col gap-4 pb-8">
          <section aria-labelledby="gear-locations" className="flex flex-col gap-2">
            <h2 id="gear-locations" className="font-semibold">
              Lieux
            </h2>
            <ul className="flex flex-col gap-2" role="radiogroup" aria-label="Lieu affiché">
              {locations.data.map((l) => (
                <li key={l.id}>
                  <button
                    type="button"
                    role="radio"
                    aria-checked={l.id === selected}
                    onClick={() => setSelected(l.id)}
                    data-testid="gear-location-item"
                    className={cn(
                      'flex min-h-touch-lg w-full items-center gap-3 rounded-xl border px-4 text-start',
                      l.id === selected ? 'border-accent bg-accent/10' : 'border-border bg-surface',
                    )}
                  >
                    <span className="min-w-0 flex-1 truncate font-semibold">{l.name}</span>
                    {l.is_default && <Badge tone="accent">Par défaut</Badge>}
                    <span className="text-sm tabular-nums text-muted">
                      {l.equipment.length} équip.
                    </span>
                  </button>
                </li>
              ))}
            </ul>
            <Button variant="secondary" icon={<IconPlus size={20} />} onClick={() => setLocationSheet({ location: null })} data-testid="gear-location-add">
              Ajouter un lieu
            </Button>
          </section>

          {current && (
            <Card
              title={current.name}
              action={
                <Button variant="ghost" onClick={() => setLocationSheet({ location: current })} data-testid="gear-location-rename">
                  Renommer
                </Button>
              }
            >
              <div className="mb-4 flex flex-wrap gap-2">
                {!current.is_default && (
                  <Button
                    variant="secondary"
                    loading={update.isPending}
                    onClick={() => update.mutate({ id: current.id, input: { name: current.name, is_default: true } })}
                    data-testid="gear-location-default"
                  >
                    Définir par défaut
                  </Button>
                )}
                <Button variant="danger" onClick={() => setConfirmDelete(true)} data-testid="gear-location-delete">
                  Supprimer le lieu
                </Button>
              </div>

              {current.equipment.length === 0 ? (
                <EmptyState
                  className="py-4"
                  title="Aucun équipement"
                  description="Sans matériel configuré, le coach utilise des pas standard (barre 2,5 kg, haltères 2 kg, machines 5 kg)."
                />
              ) : (
                <ul className="mb-4 flex flex-col gap-2">
                  {[...current.equipment]
                    .sort((a, b) => KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind))
                    .map((e) => (
                      <EquipmentRow key={e.id} e={e} onEdit={() => setEditor(draftFromEquipment(e))} />
                    ))}
                </ul>
              )}

              <p className="mb-2 text-sm font-medium text-muted">Ajouter</p>
              <div className="grid grid-cols-2 gap-2">
                {KIND_ORDER.map((k: GymEquipmentKind) => (
                  <Button key={k} variant="secondary" className="!px-3" onClick={() => setEditor(newDraft(k))} data-testid={`gear-equipment-add-${k}`}>
                    {KIND_LABELS[k]}
                  </Button>
                ))}
              </div>
            </Card>
          )}
        </div>
      )}

      {locationSheet && <LocationSheet location={locationSheet.location} onClose={() => setLocationSheet(null)} />}
      {editor && current && <EquipmentSheet key={editor.id ?? `new-${editor.kind}`} draft={editor} location={current} onClose={() => setEditor(null)} />}
      <ConfirmSheet
        open={confirmDelete}
        title="Supprimer ce lieu ?"
        message="Ses équipements seront supprimés. Vos séances passées sont conservées."
        loading={remove.isPending}
        onClose={() => setConfirmDelete(false)}
        onConfirm={() =>
          current &&
          remove.mutate(current.id, {
            onSuccess: () => {
              setConfirmDelete(false);
              setSelected(null);
              toast.show('Lieu supprimé.');
            },
            onError: (e) => {
              setConfirmDelete(false);
              toast.show(errorMessage(e), { variant: 'error' });
            },
          })
        }
      />
    </>
  );
}
