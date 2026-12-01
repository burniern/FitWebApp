import { describe, expect, it, vi } from 'vitest';
import { encodeUnderLimit, MAX_BYTES, qualitySteps, targetSize } from './image';

describe('targetSize', () => {
  it('réduit le côté le plus long à 1280 px en gardant les proportions', () => {
    expect(targetSize(4032, 3024)).toEqual({ width: 1280, height: 960 });
    expect(targetSize(3024, 4032)).toEqual({ width: 960, height: 1280 });
    expect(targetSize(5000, 1000)).toEqual({ width: 1280, height: 256 });
  });

  it("n'agrandit jamais une petite image", () => {
    expect(targetSize(800, 600)).toEqual({ width: 800, height: 600 });
    expect(targetSize(1280, 1280)).toEqual({ width: 1280, height: 1280 });
  });

  it('gère les dimensions invalides et les images très étroites', () => {
    expect(targetSize(0, 100)).toEqual({ width: 0, height: 0 });
    expect(targetSize(Number.NaN, 100)).toEqual({ width: 0, height: 0 });
    expect(targetSize(100_000, 10)).toEqual({ width: 1280, height: 1 });
  });

  it('accepte une taille maximale personnalisée', () => {
    expect(targetSize(2000, 1000, 500)).toEqual({ width: 500, height: 250 });
  });
});

describe('qualitySteps', () => {
  it('commence à 0,8 et descend de 0,1 jusqu’à 0,4', () => {
    expect(qualitySteps()).toEqual([0.8, 0.7, 0.6, 0.5, 0.4]);
  });
});

const blobOf = (bytes: number) => new Blob([new Uint8Array(bytes)], { type: 'image/jpeg' });

describe('encodeUnderLimit', () => {
  it('garde la qualité 0,8 si la taille est déjà sous la limite', async () => {
    const encode = vi.fn(async () => blobOf(500_000));
    const r = await encodeUnderLimit(encode);
    expect(r.quality).toBe(0.8);
    expect(encode).toHaveBeenCalledTimes(1);
  });

  it('réduit la qualité jusqu’à passer sous 1,5 Mo', async () => {
    const sizes: Record<number, number> = { 0.8: 2_500_000, 0.7: 1_900_000, 0.6: 1_400_000, 0.5: 1_000_000 };
    const encode = vi.fn(async (q: number) => blobOf(sizes[q] ?? 900_000));
    const r = await encodeUnderLimit(encode);
    expect(r.quality).toBe(0.6);
    expect(r.blob.size).toBeLessThanOrEqual(MAX_BYTES);
    expect(encode.mock.calls.map((c) => c[0])).toEqual([0.8, 0.7, 0.6]);
  });

  it('renvoie le plus petit résultat si aucune qualité ne suffit', async () => {
    const encode = vi.fn(async (q: number) => blobOf(Math.round(2_000_000 + q * 1_000_000)));
    const r = await encodeUnderLimit(encode);
    expect(r.quality).toBe(0.4);
    expect(encode).toHaveBeenCalledTimes(5);
  });
});
