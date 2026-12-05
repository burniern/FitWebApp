/**
 * Commandes d'administration de secours (dans le conteneur : `node dist/cli.js <commande>`) :
 *   invite --role admin|user [--hours N]   crée une invitation et affiche son lien
 *   list-users                             liste les comptes
 *   disable <username>                     désactive un compte et révoque ses sessions
 *   promote --role superadmin|admin|user <username>   change le rôle d'un compte (seul moyen de nommer un super admin)
 *   backup                                 copie manuelle cohérente de la base dans DATA_DIR/backups (manuel-…)
 *   check-db [chemin]                      vérifie l'intégrité d'une base (restauration) ; sans configuration requise
 * Lit la même configuration que le serveur (variables d'environnement) et ouvre la base dans DATA_DIR
 * (sauf check-db, qui n'ouvre le fichier indiqué qu'en lecture).
 */
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { parseArgs } from 'node:util';
import { ConfigError, loadConfig } from './config';
import { openDb, run, type Db } from './db/index';
import { migrate } from './db/migrate';
import { revokeUserSessions } from './plugins/auth';
import { audit } from './services/audit';
import { runManualBackup } from './services/backup';
import { INVITATION_DEFAULT_HOURS, INVITATION_MAX_HOURS, claimableUserId, createInvitation, invitationUrl } from './services/invitations';
import { activeAdminCount, activeSuperadminCount, getUserByUsername, listUsers } from './services/users';

const USAGE = `Utilisation :
  node dist/cli.js invite --role admin|user [--hours N]   (N : 1 à ${INVITATION_MAX_HOURS}, défaut ${INVITATION_DEFAULT_HOURS})
  node dist/cli.js list-users
  node dist/cli.js disable <nom_utilisateur>
  node dist/cli.js promote --role superadmin|admin|user <nom_utilisateur>
  node dist/cli.js backup                       (copie manuelle dans DATA_DIR/backups)
  node dist/cli.js check-db [chemin] [--rows]   (intégrité d'une base ; défaut : DATA_DIR/fitwebapp.db)`;

class UsageError extends Error {}

function invite(db: Db, publicUrl: string, args: string[]): void {
  const { values } = parseArgs({ args, options: { role: { type: 'string' }, hours: { type: 'string' } }, strict: true });
  const role = values.role;
  if (role !== 'admin' && role !== 'user') throw new UsageError('--role admin|user est obligatoire.');
  const hours = values.hours === undefined ? INVITATION_DEFAULT_HOURS : Number(values.hours);
  if (!Number.isInteger(hours) || hours < 1 || hours > INVITATION_MAX_HOURS) {
    throw new UsageError(`--hours doit être un nombre entier entre 1 et ${INVITATION_MAX_HOURS}.`);
  }
  const now = new Date();
  // Invitation admin sans admin actif : réclame le compte n° 1 (données existantes) s'il est en attente.
  const claims = role === 'admin' ? claimableUserId(db) : null;
  const { token, row } = createInvitation(db, now, { role, hours, claimsUserId: claims });
  audit(db, now, { event: 'invitation_created', details: { invitation: row.id, role, hours, via: 'cli' } });
  console.log(`Invitation ${role === 'admin' ? 'administrateur' : 'utilisateur'} créée (usage unique, valable ${hours} h).`);
  if (claims !== null) console.log('Elle réclame le compte existant n° 1 (données de l’installation actuelle).');
  console.log(invitationUrl(publicUrl, token));
}

function listUsersCmd(db: Db): void {
  const users = listUsers(db);
  if (!users.length) {
    console.log('Aucun compte.');
    return;
  }
  console.log(['id', 'nom', 'rôle', 'statut', 'dernière connexion'].join('\t'));
  for (const u of users) {
    console.log([u.id, u.username, u.role, u.status, u.last_login_at ?? '—'].join('\t'));
  }
}

function disable(db: Db, args: string[]): void {
  const username = args[0];
  if (!username || args.length > 1) throw new UsageError('Indiquez un nom d’utilisateur.');
  const user = getUserByUsername(db, username);
  if (!user) throw new UsageError(`Compte « ${username} » introuvable.`);
  const now = new Date();
  run(db, "UPDATE users SET status = 'disabled', updated_at = ? WHERE id = ?", now.toISOString(), user.id);
  const sessions = revokeUserSessions(db, user.id);
  audit(db, now, { event: 'user_disabled', userId: user.id, details: { via: 'cli' } });
  console.log(`Compte « ${user.username} » désactivé (${sessions} session(s) révoquée(s)).`);
  if (user.role !== 'user' && activeAdminCount(db) === 0) {
    console.log('Attention : plus aucun administrateur actif. Une invitation d’amorçage sera créée au prochain démarrage.');
  }
}

function promote(db: Db, args: string[]): void {
  const { values, positionals } = parseArgs({ args, options: { role: { type: 'string' } }, allowPositionals: true, strict: true });
  const role = values.role;
  if (role !== 'superadmin' && role !== 'admin' && role !== 'user') throw new UsageError('--role superadmin|admin|user est obligatoire.');
  const username = positionals[0];
  if (!username || positionals.length > 1) throw new UsageError('Indiquez un nom d’utilisateur.');
  const user = getUserByUsername(db, username);
  if (!user) throw new UsageError(`Compte « ${username} » introuvable.`);
  if (user.role === role) {
    console.log(`Le compte « ${user.username} » a déjà le rôle ${role}.`);
    return;
  }
  if (user.role === 'superadmin' && user.status === 'active' && activeSuperadminCount(db, user.id) === 0) {
    throw new UsageError('Impossible : c’est le dernier super administrateur actif. Promouvez d’abord un autre compte.');
  }
  if (user.role !== 'user' && role === 'user' && user.status === 'active' && activeAdminCount(db, user.id) === 0) {
    throw new UsageError('Impossible : c’est le dernier administrateur actif.');
  }
  const now = new Date();
  run(db, 'UPDATE users SET role = ?, updated_at = ? WHERE id = ?', role, now.toISOString(), user.id);
  audit(db, now, { event: 'user_role_changed', userId: user.id, details: { from: user.role, to: role, via: 'cli' } });
  console.log(`Compte « ${user.username} » : rôle ${user.role} → ${role}.`);
  if (role !== 'user') console.log('La double authentification est obligatoire pour ce rôle (configurée à la prochaine connexion si absente).');
}

/**
 * Vérifie une base SQLite ouverte en lecture seule : intégrité complète, clés étrangères, version du schéma.
 * `--rows` : nombre de lignes par table (comparaison avant/après restauration, scripts/verify-restore.sh).
 * Code de sortie : 0 si la base est saine, 1 sinon.
 */
function checkDb(args: string[]): number {
  const { values, positionals } = parseArgs({ args, options: { rows: { type: 'boolean' } }, allowPositionals: true, strict: true });
  if (positionals.length > 1) throw new UsageError('Indiquez au plus un chemin de base.');
  const path = positionals[0] ?? join(process.env.DATA_DIR?.trim() || '/data', 'fitwebapp.db');
  if (!existsSync(path)) {
    console.error(`Base introuvable : ${path}`);
    return 1;
  }
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    const integrity = (db.prepare('PRAGMA integrity_check').all() as Array<{ integrity_check: string }>).map((r) => r.integrity_check);
    const fk = db.prepare('PRAGMA foreign_key_check').all().length;
    const hasMigrations = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'schema_migrations'").get() !== undefined;
    const version = hasMigrations ? ((db.prepare('SELECT MAX(version) AS v FROM schema_migrations').get() as { v: number | null }).v ?? 0) : 0;
    const users = hasMigrations && db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'users'").get()
      ? (db.prepare('SELECT COUNT(*) AS n FROM users').get() as { n: number }).n
      : 0;
    const ok = integrity.length === 1 && integrity[0] === 'ok' && fk === 0 && hasMigrations;
    console.log(`Fichier : ${path}`);
    console.log(`Intégrité : ${integrity.slice(0, 5).join(' ; ')}`);
    console.log(`Clés étrangères : ${fk === 0 ? 'ok' : `${fk} violation(s)`}`);
    console.log(`Version du schéma : ${version}`);
    console.log(`Comptes : ${users}`);
    if (values.rows) {
      const tables = db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND sql NOT LIKE 'CREATE VIRTUAL%' ORDER BY name")
        .all() as Array<{ name: string }>;
      for (const t of tables) {
        const n = (db.prepare(`SELECT COUNT(*) AS n FROM "${t.name.replaceAll('"', '""')}"`).get() as { n: number }).n;
        console.log(`rows ${t.name} ${n}`);
      }
    }
    console.log(ok ? 'Résultat : base saine.' : 'Résultat : BASE INUTILISABLE.');
    return ok ? 0 : 1;
  } finally {
    db.close();
  }
}

function main(argv: string[]): number {
  const [command, ...args] = argv;
  if (!command || command === '--help' || command === '-h') {
    console.log(USAGE);
    return command ? 0 : 1;
  }
  if (command === 'check-db') {
    try {
      return checkDb(args);
    } catch (err) {
      if (err instanceof UsageError || (err instanceof Error && 'code' in err && String(err.code).startsWith('ERR_PARSE_ARGS'))) {
        console.error(`${err.message}\n\n${USAGE}`);
        return 2;
      }
      console.error(`Base illisible : ${(err as Error).message}`);
      return 1;
    }
  }
  let config;
  try {
    config = loadConfig();
  } catch (err) {
    if (err instanceof ConfigError) {
      console.error(err.message);
      return 1;
    }
    throw err;
  }
  const db = openDb(join(config.dataDir, 'fitwebapp.db'));
  try {
    migrate(db);
    switch (command) {
      case 'invite':
        invite(db, config.publicUrl, args);
        return 0;
      case 'list-users':
        listUsersCmd(db);
        return 0;
      case 'disable':
        disable(db, args);
        return 0;
      case 'promote':
        promote(db, args);
        return 0;
      case 'backup': {
        if (args.length) throw new UsageError('La commande backup ne prend aucun argument.');
        const path = runManualBackup(db, join(config.dataDir, 'backups'), new Date());
        console.log(`Copie créée et vérifiée : ${path}`);
        return 0;
      }
      default:
        throw new UsageError(`Commande inconnue : ${command}`);
    }
  } catch (err) {
    if (err instanceof UsageError || (err instanceof Error && 'code' in err && String(err.code).startsWith('ERR_PARSE_ARGS'))) {
      console.error(`${err.message}\n\n${USAGE}`);
      return 2;
    }
    throw err;
  } finally {
    db.close();
  }
}

process.exitCode = main(process.argv.slice(2));
