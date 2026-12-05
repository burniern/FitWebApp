/**
 * Limitation de débit en mémoire, par clé, sur une fenêtre glissante (webhook Stripe, liens de don). Volontairement
 * simple : un redémarrage remet les compteurs à zéro (les limites persistées en base restent réservées à
 * l'authentification). Nombre de clés suivies borné (les plus anciennes sont oubliées).
 */
export class SlidingWindowLimiter {
  private readonly hits = new Map<string, number[]>();

  constructor(
    private readonly max: number,
    private readonly windowMs: number,
    private readonly maxKeys = 10_000,
  ) {}

  /** Enregistre un passage ; renvoie le nombre de secondes d'attente (0 : autorisé). */
  hit(key: string, nowMs: number): number {
    const since = nowMs - this.windowMs;
    const list = (this.hits.get(key) ?? []).filter((t) => t > since);
    if (list.length >= this.max) {
      this.hits.set(key, list);
      return Math.max(1, Math.ceil((list[0]! + this.windowMs - nowMs) / 1000));
    }
    list.push(nowMs);
    this.hits.delete(key);
    this.hits.set(key, list);
    if (this.hits.size > this.maxKeys) {
      const oldest = this.hits.keys().next().value;
      if (oldest !== undefined) this.hits.delete(oldest);
    }
    return 0;
  }
}
