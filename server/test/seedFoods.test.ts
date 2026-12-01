import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { all, get, getMeta, openDb, run } from '../src/db/index';
import { migrate } from '../src/db/migrate';
import { SWISS_FOODS_FILE, SWISS_FOODS_META_KEY, seedSwissFoods } from '../src/services/seedFoods';

describe('import de la base suisse', () => {
  it('importe les 1246 aliments rapidement, puis ne refait rien tant que la version ne change pas', () => {
    const db = openDb(':memory:');
    migrate(db);
    const t0 = performance.now();
    const r = seedSwissFoods(db, '2026-12-01T00:00:00Z');
    expect(performance.now() - t0).toBeLessThan(2000);
    expect(r).toMatchObject({ imported: 1246, skipped: false });
    expect(get<{ n: number }>(db, "SELECT COUNT(*) AS n FROM foods WHERE source = 'swiss'")!.n).toBe(1246);
    expect(getMeta(db, SWISS_FOODS_META_KEY)).toBe(r.version);

    const row = get<{ name: string; category: string; serving_g: number | null; micros: string; sat_fat_g: number }>(
      db,
      "SELECT name, category, serving_g, micros, sat_fat_g FROM foods WHERE source = 'swiss' AND source_id = 'g621'",
    )!;
    expect(row.name).toBe('Abricot, au sirop, en conserve, égoutté');
    expect(row.category).toBe('Fruits cuits (conserves comprises)');
    expect(row.serving_g).toBeNull();
    expect(JSON.parse(row.micros)).toMatchObject({ vit_c_mg: 2.2, potassium_mg: 140 });

    // recherche plein texte opérationnelle et insensible aux accents
    const hits = all<{ name: string }>(
      db,
      `SELECT f.name FROM foods_fts JOIN foods f ON f.id = foods_fts.rowid WHERE foods_fts MATCH '"pates"*'`,
    );
    expect(hits.some((h) => h.name.startsWith('Pâtes'))).toBe(true);

    expect(seedSwissFoods(db, '2026-12-02T00:00:00Z')).toMatchObject({ imported: 0, skipped: true });
    db.close();
  });

  it('nouvelle version du fichier : mise à jour par upsert, favoris et compteurs conservés', () => {
    const db = openDb(':memory:');
    migrate(db);
    seedSwissFoods(db, '2026-12-01T00:00:00Z');
    const id = get<{ id: number }>(db, "SELECT id FROM foods WHERE source_id = 'g621'")!.id;
    run(db, 'INSERT INTO user_food_stats (user_id, food_id, favorite, use_count) VALUES (1, ?, 1, 3)', id);

    const data = JSON.parse(readFileSync(SWISS_FOODS_FILE, 'utf8')) as { foods: Array<{ id: string; kcal: number }> };
    data.foods.find((f) => f.id === 'g621')!.kcal = 70;
    const file = join(mkdtempSync(join(tmpdir(), 'fw-seed-')), 'swiss.json');
    writeFileSync(file, JSON.stringify({ ...data, version: 'v-test-2' }));
    expect(seedSwissFoods(db, '2026-12-05T00:00:00Z', file)).toMatchObject({ skipped: false, version: 'v-test-2' });

    const row = get<{ id: number; kcal: number; favorite: number; use_count: number }>(
      db,
      `SELECT f.id, f.kcal, s.favorite, s.use_count FROM foods f JOIN user_food_stats s ON s.food_id = f.id
        WHERE f.source_id = 'g621' AND s.user_id = 1`,
    )!;
    expect(row).toEqual({ id, kcal: 70, favorite: 1, use_count: 3 });
    expect(get<{ n: number }>(db, "SELECT COUNT(*) AS n FROM foods WHERE source = 'swiss'")!.n).toBe(1246);
    db.close();
  });
});
