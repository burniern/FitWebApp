import type { FastifyInstance } from 'fastify';

/** Liste « MÉTHODE /chemin » à partir de l'arbre de `printRoutes({ commonPrefix: false })`. */
export function registeredRoutes(app: FastifyInstance): Array<{ method: string; path: string }> {
  const out: Array<{ method: string; path: string }> = [];
  const stack: string[] = [];
  for (const line of app.printRoutes({ commonPrefix: false }).split('\n')) {
    const m = /^([│├└─\s]*)(\S+) \(([^)]+)\)/.exec(line);
    if (!m) continue;
    const depth = Math.round(m[1]!.length / 4) - 1;
    stack.length = depth;
    const path = stack.join('') + m[2]!;
    stack.push(m[2]!);
    for (const method of m[3]!.split(',').map((s) => s.trim())) out.push({ method, path });
  }
  return out;
}
