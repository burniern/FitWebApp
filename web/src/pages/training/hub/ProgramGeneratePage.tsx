import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import type { Program, ProgramDraft, ProgramGenerateRequest } from '@shared/types';
import { errorMessage } from '../../../api/client';
import i18n from '../../../i18n';
import { useQueryClient } from '@tanstack/react-query';
import { queryKeys } from '../../../api/hooks';
import { AiRemainingNote, AiUnavailablePanel, useAiFeature, type AiAlternative } from '../../../components/AiFeature';
import { aiQuotaErrorMessage } from '../../../lib/ai';
import { useActivateProgram, useGenerateProgram, useSaveProgram } from '../../../api/training';
import { BottomSheet, Button, Card, EmptyState, NumberField, PageHeader, Spinner, useToast } from '../../../components';
import { IconPlus, IconSparkle, IconTraining } from '../../../components/icons';
import { useOnlineStatus } from '../../../lib/useOnlineStatus';
import { aiErrorMessage, equipmentLabel, EQUIPMENTS, goalLabel, GOALS, levelLabel, LEVELS } from './labels';
import { cleanProgram, ProgramEditor, validateProgram } from './ProgramEditor';
import { ChipGroup, LinkButton, LoadingBlock, STICKY_BOTTOM, TextArea } from './ui';

const DEFAULT_REQUEST: ProgramGenerateRequest = {
  days_per_week: 3,
  session_minutes: 60,
  level: 'beginner',
  goal: 'hypertrophy',
  equipment: 'full_gym',
  notes: '',
};

/** Vérifie le formulaire de génération, null si valide. */
export function validateGenerateRequest(r: ProgramGenerateRequest): string | null {
  if (!Number.isInteger(r.days_per_week) || r.days_per_week < 2 || r.days_per_week > 6) return i18n.t('training:generate.errors.days');
  if (!Number.isInteger(r.session_minutes) || r.session_minutes < 30 || r.session_minutes > 120) return i18n.t('training:generate.errors.minutes');
  if ((r.notes ?? '').length > 1000) return i18n.t('training:generate.errors.notes');
  return null;
}

/** Alternatives sans IA à la génération de programme (libellés dans la langue courante). */
export function programAlternatives(): AiAlternative[] {
  return [
    { kind: 'builtin', label: i18n.t('training:generate.altBuiltin'), icon: <IconTraining size={20} />, to: '/entrainement/programmes' },
    { kind: 'custom', label: i18n.t('training:generate.altCustom'), icon: <IconPlus size={20} />, to: '/entrainement/programmes/nouveau' },
  ];
}

/** `/entrainement/programmes/generer` : formulaire → génération IA → brouillon éditable → enregistrement → activation. */
export function ProgramGeneratePage() {
  const { t } = useTranslation(['training', 'common']);
  const ai = useAiFeature('program');
  const qc = useQueryClient();
  const online = useOnlineStatus();
  const generate = useGenerateProgram();
  const save = useSaveProgram();
  const activate = useActivateProgram();
  const toast = useToast();
  const navigate = useNavigate();
  const [request, setRequest] = useState<ProgramGenerateRequest>(DEFAULT_REQUEST);
  const [formError, setFormError] = useState<string | null>(null);
  const [draft, setDraft] = useState<ProgramDraft | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saved, setSaved] = useState<Program | null>(null);

  const set = (patch: Partial<ProgramGenerateRequest>) => setRequest((r) => ({ ...r, ...patch }));

  if (ai.visibility === 'loading') {
    return (
      <>
        <PageHeader title={t('generate.title')} back />
        <LoadingBlock />
      </>
    );
  }
  // Résultat déjà obtenu : on laisse relire/enregistrer le brouillon même si le quota vient d'être atteint.
  if (!draft && !generate.isPending && ai.visibility === 'hidden') {
    return (
      <>
        <PageHeader title={t('generate.title')} back />
        <EmptyState
          icon={<IconSparkle />}
          title={t('generate.unavailableTitle')}
          description={t('generate.unavailableText')}
          action={
            <div className="flex flex-col gap-2">
              {programAlternatives().map((a) => (
                <LinkButton key={a.kind} to={a.to ?? '/'} data-testid={`ai-alternative-${a.kind}`}>
                  {a.icon}
                  {a.label}
                </LinkButton>
              ))}
            </div>
          }
        />
      </>
    );
  }
  if (!draft && !generate.isPending && ai.visibility === 'unavailable') {
    return (
      <>
        <PageHeader title={t('generate.title')} back />
        <AiUnavailablePanel state={ai} alternatives={programAlternatives()} intro={t('generate.alsoIntro')} />
      </>
    );
  }

  const submit = () => {
    const err = validateGenerateRequest(request);
    setFormError(err);
    if (err) return;
    const notes = request.notes?.trim();
    generate.mutate(
      { ...request, notes: notes ? notes : undefined },
      {
        onSuccess: (d) => {
          setDraft(d);
          window.scrollTo({ top: 0 });
        },
        onSettled: () => void qc.invalidateQueries({ queryKey: queryKeys.me }),
      },
    );
  };

  const saveDraft = () => {
    if (!draft) return;
    const err = validateProgram(draft);
    setSaveError(err);
    if (err) return;
    save.mutate(
      { input: cleanProgram(draft) },
      {
        onSuccess: (p) => setSaved(p),
        onError: (e) => setSaveError(errorMessage(e)),
      },
    );
  };

  const goToSaved = () => {
    if (saved) navigate(`/entrainement/programmes/${saved.id}`, { replace: true });
  };

  // ── Génération en cours ──
  if (generate.isPending) {
    return (
      <>
        <PageHeader title={t('generate.title')} back />
        <div className="flex flex-col items-center gap-4 px-6 py-16 text-center" role="status" aria-live="polite" data-testid="gen-loading">
          <span className="text-accent">
            <Spinner size={48} label={t('generate.loadingAria')} />
          </span>
          <h2 className="text-lg font-semibold">{t('generate.loadingTitle')}</h2>
          <p className="max-w-xs text-sm text-muted">{t('generate.loadingText')}</p>
        </div>
      </>
    );
  }

  // ── Brouillon à relire ──
  if (draft) {
    return (
      <>
        <PageHeader title={t('generate.draftTitle')} subtitle={t('generate.draftSubtitle')} back />
        <div className="flex flex-col gap-4 pb-4">
          {draft.rationale && (
            <Card title={t('generate.rationale')} data-testid="gen-rationale">
              <p className="whitespace-pre-line text-sm text-muted">{draft.rationale}</p>
            </Card>
          )}
          <ProgramEditor value={draft} onChange={setDraft} />
          {saveError && (
            <p role="alert" className="text-sm text-danger">
              {saveError}
            </p>
          )}
          <Button variant="ghost" block onClick={() => setDraft(null)}>
            {t('generate.restart')}
          </Button>
          <Button
            size="lg"
            block
            loading={save.isPending}
            onClick={saveDraft}
            data-testid="program-save"
            className="sticky z-10 shadow-lg shadow-black/40"
            style={STICKY_BOTTOM}
          >
            {t('generate.save')}
          </Button>
        </div>
        <BottomSheet
          open={saved !== null}
          onClose={goToSaved}
          title={t('programs.saved')}
          footer={
            <div className="flex flex-col gap-3 pb-3">
              <Button
                size="lg"
                block
                loading={activate.isPending}
                data-testid="program-activate"
                onClick={() =>
                  saved &&
                  activate.mutate(saved.id, {
                    onSuccess: () => {
                      toast.show(t('generate.activated'), { variant: 'success' });
                      goToSaved();
                    },
                    onError: (e) => toast.show(errorMessage(e), { variant: 'error' }),
                  })
                }
              >
                {t('generate.activateNow')}
              </Button>
              <Button variant="secondary" block onClick={goToSaved}>
                {t('generate.later')}
              </Button>
            </div>
          }
        >
          <p className="text-muted">{t('generate.activateText')}</p>
        </BottomSheet>
      </>
    );
  }

  // ── Formulaire ──
  return (
    <>
      <PageHeader title={t('generate.title')} back />
      <div className="flex flex-col gap-4 pb-4">
        <Card className="flex flex-col gap-4">
          <NumberField
            label={t('editor.perWeek')}
            hint={t('generate.daysHint')}
            integer
            value={request.days_per_week}
            onChange={(v) => set({ days_per_week: v ?? 0 })}
            data-testid="gen-days"
          />
          <NumberField
            label={t('generate.minutes')}
            hint={t('generate.minutesHint')}
            integer
            unit={t('generate.minUnit')}
            value={request.session_minutes}
            onChange={(v) => set({ session_minutes: v ?? 0 })}
            data-testid="gen-minutes"
          />
          <ChipGroup
            label={t('editor.level')}
            options={LEVELS.map((l) => ({ value: l, label: levelLabel(l) }))}
            value={request.level}
            onToggle={(level) => set({ level })}
            testIdPrefix="gen-level"
          />
          <ChipGroup
            label={t('editor.goal')}
            options={GOALS.map((g) => ({ value: g, label: goalLabel(g) }))}
            value={request.goal}
            onToggle={(goal) => set({ goal })}
            testIdPrefix="gen-goal"
          />
          <ChipGroup
            label={t('exerciseCreate.equipment')}
            options={EQUIPMENTS.map((e) => ({ value: e, label: equipmentLabel(e) }))}
            value={request.equipment}
            onToggle={(equipment) => set({ equipment })}
            testIdPrefix="gen-equipment"
          />
          <TextArea
            label={t('generate.notes')}
            placeholder={t('generate.notesPlaceholder')}
            maxLength={1000}
            value={request.notes ?? ''}
            onChange={(e) => set({ notes: e.target.value })}
            data-testid="gen-notes"
          />
        </Card>
        {(formError || generate.isError) && (
          <p role="alert" className="rounded-xl border border-danger/40 bg-danger/10 p-3 text-sm text-danger" data-testid="gen-error">
            {formError ?? aiQuotaErrorMessage(generate.error, 'program', ai.status) ?? aiErrorMessage(generate.error)}
          </p>
        )}
        {!online && <p className="text-sm text-muted">{t('generate.offline')}</p>}
        <AiRemainingNote state={ai} />
        <Button
          size="lg"
          block
          icon={<IconSparkle size={22} />}
          disabled={!online}
          onClick={submit}
          data-testid="gen-submit"
          className="sticky z-10 shadow-lg shadow-black/40"
          style={STICKY_BOTTOM}
        >
          {t('generate.submit')}

        </Button>
      </div>
    </>
  );
}
