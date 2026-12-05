# Migrer du NAS vers un serveur (VPS suisse ou européen)

FitWebApp est préparé comme un vrai serveur dès le départ (`docs/LANCEMENT_PUBLIC.md`, décision « Hébergement ») : même image Docker multi-architecture, mêmes fichiers Compose, base restaurée depuis la réplique Litestream, tunnel Cloudflare déplacé **sans changer de domaine**. Les utilisateurs ne voient rien, à part une interruption de quelques minutes.

Durée : 1 à 2 heures la première fois, dont 5 à 10 minutes d'interruption du service.

## 1. Quand migrer ?

Signes que le NAS ne suffit plus (voir [PERFORMANCE.md](PERFORMANCE.md) pour les ordres de grandeur) : `/api/health/ready` signale souvent le disque, le p95 des pages dépasse durablement 500 ms aux heures de pointe, le NAS doit rester disponible pour autre chose, ou l'ouverture publique (phase 17) appelle une disponibilité meilleure qu'une box domestique (coupures de courant, d'Internet, mises à jour de DSM).

## 2. Choisir le serveur

Besoins réels de l'application : 1 à 2 vCPU, 1 à 2 Go de RAM (512 Mo pour l'application, le reste pour le système et les autres conteneurs), 20 Go de disque SSD, Docker. Architecture amd64 ou arm64 (l'image existe pour les deux). Aucune IP publique entrante n'est nécessaire (tunnel Cloudflare sortant).

| Option | Localisation | Remarques |
|---|---|---|
| **Infomaniak** (VPS Lite / VPS Cloud, ou Public Cloud) | Suisse (Genève, Winterthour) | Données en Suisse (LPD), support francophone, énergie renouvelable. Choix aligné avec l'association |
| **Exoscale** | Suisse (Genève, Zurich), UE | Fournisseur suisse, API et stockage objet S3 (réplique Litestream possible en Suisse) |
| **Hetzner Cloud** (CX / CAX arm64) | Allemagne, Finlande | Très bon rapport prix/performances, UE |
| **OVHcloud, Scaleway** | France, UE | Alternatives européennes |
| Fly.io | Monde (région Francfort / Amsterdam) | Possible (image Docker), mais volume persistant et SQLite à gérer différemment : non couvert par ce guide |

**Ordres de grandeur des coûts** (indicatifs, non vérifiés au moment de la rédaction : **consultez les grilles tarifaires officielles** avant de décider) :

- VPS 2 vCPU / 2-4 Go / 40 Go : de l'ordre de **5 à 15 CHF ou EUR par mois** chez les fournisseurs européens d'entrée de gamme, plutôt dans le haut de cette fourchette ou au-dessus pour un hébergement en Suisse ;
- sauvegarde hors site Cloudflare R2 : **gratuite** tant que la réplique reste sous le palier gratuit (quelques dizaines de Mo ici) ;
- Cloudflare Tunnel, DNS, Turnstile : **gratuits** dans l'offre Free ;
- inchangés : domaine, Resend, API Anthropic (budget fixé dans l'app).

Reportez le coût retenu dans *Super admin › Réglages › Hébergement et services* (transparence des coûts, page « Soutenir »).

Contrat : choisissez un centre de données en Suisse ou dans l'UE, vérifiez le contrat de sous-traitance (DPA) du fournisseur et mettez à jour la **politique de confidentialité** (hébergeur et lieu de traitement) avant la bascule.

## 3. Préparer le serveur (sans toucher au NAS)

Exemple : Debian 12 ou Ubuntu 24.04 LTS.

```bash
# 1. Utilisateur d'administration avec clé SSH, puis désactiver la connexion root et par mot de passe
adduser admin && usermod -aG sudo admin
# (copier votre clé publique dans /home/admin/.ssh/authorized_keys, puis dans /etc/ssh/sshd_config :
#  PermitRootLogin no, PasswordAuthentication no ; systemctl restart ssh)

# 2. Pare-feu : seul SSH entre (le tunnel Cloudflare est sortant)
sudo apt update && sudo apt install -y ufw unattended-upgrades
sudo ufw default deny incoming && sudo ufw allow OpenSSH && sudo ufw enable
sudo dpkg-reconfigure -plow unattended-upgrades     # mises à jour de sécurité automatiques

# 3. Docker (dépôt officiel Docker, avec le plugin Compose)
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker admin                        # se reconnecter ensuite
docker compose version
```

Dossier du projet (même arborescence que sur le NAS, seul le chemin change) :

```bash
sudo mkdir -p /srv/fitwebapp/data /srv/fitwebapp/watchtower /srv/fitwebapp/scripts
sudo chown -R 1000:1000 /srv/fitwebapp/data
cd /srv/fitwebapp
```

Copiez depuis le NAS (par `scp`, en passant par votre ordinateur) : `docker-compose.yml`, `.env`, `tunnel.env`, `litestream.env`, `litestream.yml`, `scripts/restore.sh`, `watchtower/config.json`. **Ne copiez pas `data/`** : la base viendra de la réplique Litestream (plus récente et garantie cohérente). Puis :

```bash
sudo chmod 600 .env tunnel.env litestream.env watchtower/config.json
docker login ghcr.io          # même jeton GitHub en lecture seule que sur le NAS (README § 5.1-5.2)
docker compose pull           # télécharge les images sans rien démarrer
```

Vérifiez sans interruption que la réplique est lisible depuis le serveur :

```bash
sudo sh scripts/restore.sh --check
# ==> Test de restauration réussi (rien n'a été modifié).
```

Rien ne démarre encore : le NAS continue de servir les utilisateurs.

## 4. Bascule (5 à 10 minutes d'interruption)

Prévenez les utilisateurs (message dans l'app ou par e-mail) et choisissez une heure creuse.

1. **NAS — arrêter l'application** (Litestream envoie ses dernières transactions avant de s'arrêter) :

   ```bash
   cd /volume1/docker/fitwebapp
   sudo docker compose stop fitwebapp          # plus aucune écriture
   sleep 15                                    # sync-interval de Litestream : 10 s
   sudo docker compose stop litestream cloudflared
   ```

   Dans le tableau de bord Cloudflare (*Networking › Tunnels*), le tunnel passe à *Down* : les visiteurs voient une erreur Cloudflare pendant la bascule.

   Si Litestream n'était pas configuré : `sudo docker compose exec fitwebapp node dist/cli.js backup` **avant** l'arrêt, puis copiez `data/backups/manuel-fitwebapp-….db` sur le serveur et utilisez `--from-file` à l'étape 2.

2. **Serveur — restaurer et démarrer** :

   ```bash
   cd /srv/fitwebapp
   sudo sh scripts/restore.sh --apply --yes
   # restaure depuis R2, vérifie l'intégrité, installe la base, démarre le projet et attend « healthy »
   ```

   Le conteneur `cloudflared` du serveur se connecte avec **le même `TUNNEL_TOKEN`** : le tunnel repasse à *Healthy*, avec des connexions depuis l'IP du serveur. **Rien à changer côté DNS** : `fit.mondomaine.ch` pointe sur le tunnel, pas sur une adresse IP.

3. **NAS — empêcher tout redémarrage** de l'ancienne instance (sinon deux connecteurs se partageraient le trafic, avec deux bases divergentes) :

   ```bash
   cd /volume1/docker/fitwebapp
   sudo docker compose down
   ```

   Dans Container Manager, laissez le projet arrêté (ne pas cliquer sur *Démarrer*). Litestream du NAS étant arrêté, seule l'instance du serveur écrit désormais dans le bucket.

### Passkeys, sessions, notifications

- **Passkeys** : liées au domaine (`PUBLIC_URL`), qui ne change pas → **rien à refaire**, Face ID fonctionne immédiatement.
- **Sessions** : stockées dans la base restaurée → les utilisateurs restent connectés.
- **Notifications push** : clés VAPID stockées dans la base → les abonnements continuent de fonctionner.
- **Secrets TOTP** : déchiffrés avec `APP_ENCRYPTION_KEY`, copiée dans `.env` → inchangés.

## 5. Vérifications après bascule

```bash
cd /srv/fitwebapp
docker compose ps                                     # fitwebapp « healthy », cloudflared, litestream, watchtower « running »
docker compose logs --tail 30 litestream              # « replicating to … », pas d'erreur
docker compose exec fitwebapp node -e "fetch('http://127.0.0.1:3000/api/health/ready').then(r=>r.text()).then(console.log)"
# {"ok":true,"status":"ok","checks":{…,"replication":"ok"}}   (« replication » peut rester « disabled » quelques secondes)
curl -sI https://fit.mondomaine.ch | head -1           # depuis votre ordinateur : HTTP/2 200
```

Puis sur l'iPhone : ouvrir l'app (déjà connecté), afficher le journal du jour (données d'avant la bascule présentes), ajouter un aliment, se déconnecter et se reconnecter par passkey, envoyer une notification de test (*Profil › Notifications*). Côté super admin : *Configuration* (tous les services comme avant), *Statistiques* (nombre de comptes identique). Dans Healthchecks.io / Uptime Kuma, les checks restent verts (ils reçoivent maintenant les pings du serveur). Enfin, après une heure : `sudo sh scripts/restore.sh --check` sur le serveur.

## 6. Retour arrière

Tant que le NAS n'a pas été réinstallé, le retour arrière prend 5 minutes :

- **Problème pendant la bascule** (avant toute écriture sur le serveur) : `docker compose down` sur le serveur, puis `sudo docker compose up -d` sur le NAS. Le NAS repart avec sa base, inchangée.
- **Problème après plusieurs heures sur le serveur** (des données ont été écrites sur le serveur) : refaites la bascule **dans l'autre sens** (section 4, en inversant NAS et serveur) : arrêt du serveur, `sudo sh scripts/restore.sh --apply --yes` sur le NAS (restaure l'état le plus récent depuis R2), puis `docker compose down` sur le serveur.

Gardez le NAS en état de marche (projet arrêté) pendant au moins deux semaines avant de le libérer, et supprimez alors `data/` du NAS (données personnelles).

## 7. Après la migration

- Hyper Backup ne s'applique plus : la copie locale quotidienne (`data/backups/`) et Litestream continuent ; ajoutez éventuellement les instantanés du fournisseur (sauvegarde du disque du VPS, payante en général).
- Le chemin du projet change (`/srv/fitwebapp` au lieu de `/volume1/docker/fitwebapp`) : adaptez vos notes ; toutes les commandes `docker compose` et `scripts/restore.sh` restent les mêmes.
- Watchtower continue de déployer chaque fusion sur `main` (identifiants GHCR dans `watchtower/config.json`).
- Mettez à jour la politique de confidentialité (hébergeur, pays) et le coût d'hébergement dans les réglages super admin.
