/**
 * Crée N comptes de test (load-1 … load-N, même mot de passe) directement dans la base d'un serveur de test.
 * Lancé par load/run.mjs avec `node --import tsx` (tsx des dépendances de développement de server/).
 *   node --import tsx load/seed-users.ts <chemin/fitwebapp.db> <N> <mot de passe>
 * Jamais sur une base réelle : les comptes sont créés sans e-mail, consentement donné, mot de passe connu.
 */
import { openDb, get } from '../server/src/db/index';
import { PasswordHasher } from '../server/src/services/passwords';
import { createUser } from '../server/src/services/users';

const [path, countArg, password] = process.argv.slice(2);
if (!path || !countArg || !password) {
  console.error('Utilisation : seed-users.ts <base> <N> <mot de passe>');
  process.exit(2);
}
const count = Number(countArg);
const db = openDb(path);
// Même version des CGU que le serveur de test (LEGAL_VERSION, fixée par load/run.mjs).
const legal = process.env.LEGAL_VERSION ?? '2026-12-02';
// Coût scrypt de production : un seul hachage (sel aléatoire) réutilisé pour tous les comptes de test.
const hash = await new PasswordHasher().hash(password);
const now = new Date().toISOString();
let created = 0;
for (let i = 1; i <= count; i++) {
  const username = `load-${i}`;
  if (get(db, 'SELECT 1 FROM users WHERE username = ?', username)) continue;
  createUser(
    db,
    { username, role: 'user', status: 'active', password_hash: hash, consent_version: legal, health_consent: true },
    now,
    { withDefaultReminders: false },
  );
  created++;
}
db.close();
console.log(JSON.stringify({ created, legal }));
