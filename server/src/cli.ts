/**
 * Commandes d'administration de secours (dans le conteneur : `node dist/cli.js <commande>`) :
 *   invite --role admin|user [--hours N]   crée une invitation et affiche son lien
 *   list-users                             liste les comptes
 *   disable <username>                     désactive un compte et révoque ses sessions
 *   promote --role superadmin|admin|user <username>   change le rôle d'un compte (seul moyen de nommer un super admin)
 * Lit la même configuration que le serveur (variables d'environnement) et ouvre la base dans DATA_DIR.
 */
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { ConfigError, loadConfig } from './config';
import { openDb, run, type Db } from './db/index';
import { migrate } from './db/migrate';
import { revokeUserSessions } from './plugins/auth';
import { audit } from './services/audit';
import { INVITATION_DEFAULT_HOURS, INVITATION_MAX_HOURS, claimableUserId, createInvitation, invitationUrl } from './services/invitations';
import { activeAdminCount, activeSuperadminCount, getUserByUsername, listUsers } from './services/users';

const USAGE = `Utilisation :
  node dist/cli.js invite --role admin|user [--hours N]   (N : 1 à ${INVITATION_MAX_HOURS}, défaut ${INVITATION_DEFAULT_HOURS})
  node dist/cli.js list-users
  node dist/cli.js disable <nom_utilisateur>
  node dist/cli.js promote --role superadmin|admin|user <nom_utilisateur>`;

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

function main(argv: string[]): number {
  const [command, ...args] = argv;
  if (!command || command === '--help' || command === '-h') {
    console.log(USAGE);
    return command ? 0 : 1;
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
