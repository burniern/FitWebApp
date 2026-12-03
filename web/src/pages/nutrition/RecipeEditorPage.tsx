import { useId, useMemo, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import type { Food, MealItem, Recipe, RecipeInput } from "@shared/types";
import { errorMessage } from "../../api/client";
import { useDeleteRecipe, useRecipe, useSaveRecipe } from "../../api/recipes";
import {
  Button,
  Card,
  ConfirmSheet,
  EmptyState,
  ErrorState,
  Input,
  NumberField,
  PageHeader,
  Spinner,
  UnitInput,
  useToast,
  useWideLayout,
} from "../../components";
import { IconTrash } from "../../components/icons";
import { formatKcal, formatMass, formatNumber } from "../../lib/format";
import { MAX_QUANTITY_G } from "../../lib/nutrition";
import { IngredientSearch } from "./IngredientSearch";
import { recipeTotals, itemFromFood } from "./recipeMath";

/** `/profil/recettes/nouvelle` (création) et `/profil/recettes/:id` (modification). */
export function RecipeEditorPage() {
  const { t } = useTranslation("journal");
  useWideLayout();
  const { id: idParam } = useParams();
  const id = idParam && /^\d+$/.test(idParam) ? Number(idParam) : null;
  const isNew = idParam === undefined || idParam === "nouvelle";
  const recipe = useRecipe(isNew ? null : id);

  if (!isNew && id === null) {
    return (
      <>
        <PageHeader title={t("recipes.recipe")} back />
        <EmptyState title={t("recipes.notFound")} />
      </>
    );
  }
  if (!isNew) {
    if (recipe.isPending) {
      return (
        <>
          <PageHeader title={t("recipes.recipe")} back />
          <div className="flex justify-center py-16 text-accent">
            <Spinner size={32} />
          </div>
        </>
      );
    }
    if (recipe.isError) {
      return (
        <>
          <PageHeader title={t("recipes.recipe")} back />
          <ErrorState
            error={recipe.error}
            onRetry={() => void recipe.refetch()}
          />
        </>
      );
    }
  }
  return (
    <RecipeEditor
      key={recipe.data?.id ?? "new"}
      initial={isNew ? null : (recipe.data ?? null)}
    />
  );
}

interface Row {
  key: number;
  item: MealItem;
  qty: number | null;
}

interface Errors {
  name?: string;
  servings?: string;
  items?: string;
  qty?: Record<number, string>;
}

function RecipeEditor({ initial }: { initial: Recipe | null }) {
  const { t } = useTranslation(["journal", "common"]);
  const navigate = useNavigate();
  const toast = useToast();
  const save = useSaveRecipe();
  const del = useDeleteRecipe();
  const notesId = useId();
  const nextKey = useRef(1);
  const [name, setName] = useState(initial?.name ?? "");
  const [servings, setServings] = useState<number | null>(
    initial?.servings ?? 1,
  );
  const [notes, setNotes] = useState(initial?.notes ?? "");
  const [rows, setRows] = useState<Row[]>(() =>
    (initial?.items ?? []).map((item) => ({
      key: nextKey.current++,
      item,
      qty: item.quantity_g,
    })),
  );
  const [errors, setErrors] = useState<Errors>({});
  const [confirmDelete, setConfirmDelete] = useState(false);

  const totals = useMemo(
    () =>
      recipeTotals(
        rows.map((r) => ({ quantity_g: r.qty ?? 0, per100: r.item.per100 })),
        servings ?? 1,
      ),
    [rows, servings],
  );

  const addFood = (food: Food) => {
    const item = itemFromFood(food);
    setRows((rs) => [
      ...rs,
      { key: nextKey.current++, item, qty: item.quantity_g },
    ]);
    setErrors((e) => ({ ...e, items: undefined }));
  };

  const submit = () => {
    const e: Errors = {};
    if (!name.trim()) e.name = t("recipes.errors.name");
    if (servings === null || !(servings > 0))
      e.servings = t("recipes.errors.servings");
    else if (servings > 100) e.servings = t("recipes.errors.servingsMax");
    if (rows.length === 0) e.items = t("recipes.errors.items");
    const qty: Record<number, string> = {};
    for (const r of rows) {
      if (r.qty === null || !(r.qty > 0)) qty[r.key] = t("recipes.errors.qty");
      else if (r.qty > MAX_QUANTITY_G)
        qty[r.key] = t("recipes.errors.qtyMax", {
          max: formatMass(MAX_QUANTITY_G, 0),
        });
    }
    if (Object.keys(qty).length > 0) e.qty = qty;
    setErrors(e);
    if (e.name || e.servings || e.items || e.qty) return;
    const input: RecipeInput = {
      name: name.trim(),
      servings: servings!,
      notes: notes.trim() || null,
      items: rows.map((r) => ({
        ...r.item,
        quantity_g: Math.round(r.qty! * 100) / 100,
      })),
    };
    save.mutate(
      { id: initial?.id ?? null, input },
      {
        onSuccess: () => {
          toast.show(t("recipes.saved"), { variant: "success" });
          navigate("/profil/recettes", { replace: true });
        },
        onError: (err) => toast.show(errorMessage(err), { variant: "error" }),
      },
    );
  };

  return (
    <>
      <PageHeader
        title={initial ? t("recipes.edit") : t("recipes.new")}
        back
        action={
          initial && (
            <Button
              variant="ghost"
              size="icon"
              aria-label={t("recipes.delete")}
              onClick={() => setConfirmDelete(true)}
            >
              <IconTrash size={22} className="text-danger" />
            </Button>
          )
        }
      />
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(320px,420px)] lg:items-start">
        <div className="flex flex-col gap-4">
          <Card>
            <div className="flex flex-col gap-4">
              <Input
                label={t("recipes.name")}
                value={name}
                onChange={(ev) => setName(ev.target.value)}
                maxLength={200}
                autoComplete="off"
                enterKeyHint="next"
                error={errors.name}
                data-testid="recipe-name"
              />
              <NumberField
                label={t("recipes.servingsLabel")}
                value={servings}
                onChange={setServings}
                decimals={1}
                unit={t("recipes.servingsUnit")}
                error={errors.servings}
                data-testid="recipe-servings"
              />
              <div className="flex flex-col gap-1.5">
                <label
                  htmlFor={notesId}
                  className="text-sm font-medium text-muted"
                >
                  {t("recipes.notes")}
                </label>
                <textarea
                  id={notesId}
                  value={notes}
                  onChange={(ev) => setNotes(ev.target.value)}
                  maxLength={2000}
                  rows={3}
                  className="rounded-xl border border-border bg-surface2 px-4 py-3 text-base text-text placeholder:text-muted/70 focus:border-accent focus:outline-none"
                  placeholder={t("recipes.notesPlaceholder")}
                  data-testid="recipe-notes"
                />
              </div>
            </div>
          </Card>

          <Card title={t("recipes.ingredients", { count: rows.length })}>
            <div className="flex flex-col gap-4">
              {rows.length > 0 && (
                <ul
                  className="flex flex-col divide-y divide-divider"
                  data-testid="recipe-ingredients"
                >
                  {rows.map((r) => (
                    <li
                      key={r.key}
                      className="flex items-start gap-2 py-3 first:pt-0"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="break-words font-medium">{r.item.name}</p>
                        <p className="mb-2 text-xs tabular-nums text-muted">
                          {formatKcal(
                            ((r.qty ?? 0) * r.item.per100.kcal) / 100,
                          )}
                        </p>
                        <UnitInput
                          quantity="mass"
                          aria-label={t("recipes.ingredientQty", {
                            name: r.item.name,
                          })}
                          value={r.qty}
                          onChange={(v) =>
                            setRows((rs) =>
                              rs.map((x) =>
                                x.key === r.key ? { ...x, qty: v } : x,
                              ),
                            )
                          }
                          error={errors.qty?.[r.key]}
                          data-testid="recipe-ingredient-qty"
                        />
                      </div>
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label={t("recipes.removeIngredient", {
                          name: r.item.name,
                        })}
                        onClick={() =>
                          setRows((rs) => rs.filter((x) => x.key !== r.key))
                        }
                        className="mt-6"
                      >
                        <IconTrash size={20} className="text-muted" />
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
              {errors.items && (
                <p role="alert" className="text-sm text-danger">
                  {errors.items}
                </p>
              )}
              <IngredientSearch onPick={addFood} />
            </div>
          </Card>
        </div>
        <div className="flex flex-col gap-4 lg:sticky lg:top-20">
          <Card title={t("recipes.nutrition")}>
            <RecipeTotalsTable totals={totals} />
          </Card>

          <Button
            size="lg"
            block
            loading={save.isPending}
            onClick={submit}
            data-testid="recipe-save"
            className="sticky z-10 shadow-lg shadow-black/40"
            style={{
              bottom: "calc(var(--nav-height) + var(--safe-bottom) + 12px)",
            }}
          >
            {t("recipes.save")}
          </Button>
        </div>
      </div>
      <ConfirmSheet
        open={confirmDelete}
        title={t("recipes.confirmTitle")}
        message={t("recipes.confirmText")}
        loading={del.isPending}
        onClose={() => setConfirmDelete(false)}
        onConfirm={() =>
          initial &&
          del.mutate(initial.id, {
            onSuccess: () => {
              toast.show(t("recipes.deleted"), { variant: "success" });
              navigate("/profil/recettes", { replace: true });
            },
            onError: (err) =>
              toast.show(errorMessage(err), { variant: "error" }),
          })
        }
      />
    </>
  );
}

function RecipeTotalsTable({
  totals,
}: {
  totals: ReturnType<typeof recipeTotals>;
}) {
  const { t } = useTranslation(["journal", "common"]);
  const rows: Array<{
    label: string;
    key: "kcal" | "protein_g" | "carbs_g" | "fat_g";
    color?: string;
  }> = [
    { label: t("nutrients.energy"), key: "kcal" },
    {
      label: t("common:macros.protein"),
      key: "protein_g",
      color: "text-protein",
    },
    { label: t("common:macros.carbs"), key: "carbs_g", color: "text-carbs" },
    { label: t("common:macros.fat"), key: "fat_g", color: "text-fat" },
  ];
  const fmt = (key: (typeof rows)[number]["key"], v: number) =>
    key === "kcal"
      ? formatKcal(v)
      : `${formatNumber(v, 1)}\u00a0${t("common:units.g")}`;
  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-muted">
        {t("recipes.totalWeight")}{" "}
        <span
          className="font-semibold tabular-nums text-text"
          data-testid="recipe-total-g"
        >
          {formatMass(totals.total_g, 0)}
        </span>
        {" · "}
        {t("recipes.servingWeight")}{" "}
        <span className="font-semibold tabular-nums text-text">
          {formatMass(totals.per_serving.quantity_g, 0)}
        </span>
      </p>
      <table className="w-full text-sm tabular-nums">
        <thead>
          <tr className="text-start text-muted">
            <th className="py-1 font-medium" scope="col">
              <span className="sr-only">{t("recipes.nutrient")}</span>
            </th>
            <th className="py-1 text-end font-medium" scope="col">
              {t("recipes.perServingCol")}
            </th>
            <th className="py-1 text-end font-medium" scope="col">
              {t("recipes.per100Col")}
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key} className="border-t border-divider">
              <th
                scope="row"
                className={`py-2 text-start font-medium ${r.color ?? ""}`}
              >
                {r.label}
              </th>
              <td
                className="py-2 text-end font-semibold"
                data-testid={`recipe-serving-${r.key}`}
              >
                {fmt(r.key, totals.per_serving[r.key])}
              </td>
              <td
                className="py-2 text-end text-muted"
                data-testid={`recipe-per100-${r.key}`}
              >
                {fmt(r.key, totals.per100[r.key])}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
