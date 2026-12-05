# Dons et statut « Soutien » (phase 15)

FitWebApp est gratuite. Les dons paient l'hébergement, les e-mails et l'assistant IA. Pour remercier les donateurs, le
compte reçoit le **statut « Soutien »** pendant une durée fixe après chaque don. C'est un remerciement discrétionnaire,
sans garantie de service (plus d'analyses IA, voir `docs/LANCEMENT_PUBLIC.md`).

## 1. Principes

- **Statut calculé** : `supporter_until = max(fin de chaque don reçu)`. Fin d'un don = date du don + `N` mois, `N`
  étant réglé par le super admin (réglage « Durée du statut », 1 à 24 mois). Sa valeur initiale vient de
  `SUPPORTER_MONTHS` (défaut **3**). Un don remboursé ou annulé ne compte plus. `users.supporter_until` n'est qu'un
  cache de cette valeur, recalculé à chaque don, annulation, remboursement ou changement de durée.
- **Confidentialité** : aucune donnée de carte, aucun e-mail ni nom du payeur. On garde seulement le montant, la
  devise, la date, le moyen de paiement et les identifiants opaques du prestataire (`cs_…`, `pi_…`, référence TWINT
  facultative). Un compte supprimé garde ses dons, anonymisés (`user_id` NULL, `account_deleted = 1`), pour la
  comptabilité de l'association. Ils n'apparaissent pas dans la liste « à rattacher » et ne peuvent pas être rattachés à un autre compte (409).
- **Aucun parcours ne dépend des dons** : sans lien configuré, la page Soutenir affiche « bientôt disponible ».
- **Dons d'avant la phase 15** : la migration 014 transforme chaque `supporter_until` existant en un don manuel sans
  montant (`external_ref = legacy-<id>`, échéance conservée telle quelle). Aucun statut n'est perdu.

## 2. Stripe (reconnaissance automatique)

### 2.1 Payment Link

1. Dans Stripe, ouvrez **Payment Links → New** et choisissez un produit « Don » au **montant libre** (« Customers
   choose what to pay »), en CHF.
2. Dans **After payment**, choisissez « Don't show confirmation page » puis la redirection vers
   `https://<domaine>/soutenir`.
3. Ne demandez aucune donnée facultative (adresse, téléphone). Stripe demande l'e-mail pour son reçu, mais
   FitWebApp ne le lit ni ne le conserve.
4. Copiez l'URL `https://buy.stripe.com/…` dans `.env` (`STRIPE_PAYMENT_LINK_URL`). Le super admin peut aussi la
   saisir dans Réglages → Liens de dons (lien `https` obligatoire).

Quand on clique sur « Carte », l'app demande au serveur un **lien personnel** (`POST /api/support/stripe-link`). Le
serveur crée un jeton aléatoire de 256 bits (base64url, 43 caractères) et l'ajoute en `client_reference_id`. En base,
il garde seulement l'empreinte SHA-256 du jeton, avec le compte et une échéance de 24 h. Il y a au plus 5 jetons
actifs par compte et 20 liens par heure. Le jeton ne révèle ni l'identifiant ni le nom du compte. Un jeton expiré ou
inconnu ne fait pas échouer le don : celui-ci est enregistré **non rattaché**, et le super admin le rattache à la
main.

### 2.2 Webhook

1. Dans Stripe, ouvrez **Developers → Webhooks → Add endpoint** et saisissez l'URL
   `https://<domaine>/api/webhooks/stripe`.
2. Sélectionnez les événements `checkout.session.completed`, `checkout.session.async_payment_succeeded` et
   `charge.refunded`. Les autres événements sont acquittés (200) sans effet.
3. Copiez le **Signing secret** (`whsec_…`) dans `.env` (`STRIPE_WEBHOOK_SECRET`), puis redémarrez le conteneur.
   Sans ce secret, la route répond 404 et seuls les liens Stripe simples (sans reconnaissance) restent possibles.
4. Vérifiez avec **Send test webhook**. Dans Super admin → Santé, la ligne « Dons » indique « Webhook Stripe actif ».

Traitement côté serveur (`server/src/routes/webhooks.ts`), sans le SDK Stripe :

- 404 si le secret est absent ; limitation à 60 requêtes par minute et par IP, et 600 au total (429 avec
  `Retry-After`) ; une IP déjà bloquée ne consomme pas le budget global ; corps limité à 64 Kio (413).
- Signature `Stripe-Signature` vérifiée par HMAC-SHA256 de `t.<corps brut>`, comparaison en temps constant. Tolérance
  de 5 minutes sur l'horodatage, dans les deux sens. Plusieurs `v1` acceptés (rotation du secret). Échec → 400.
- **Idempotence** : l'identifiant de l'événement est stocké dans `stripe_events` (90 jours), donc une double
  livraison est sans effet. De plus, un index unique sur `(source, external_ref)` empêche que la même session compte
  deux fois.
- `checkout.session.*` avec `payment_status = paid` : enregistre le don. Il est rattaché au compte si la référence
  était valable à l'heure de l'événement (paiement différé compris). Le statut est recalculé, une ligne est écrite au
  journal d'audit et un remerciement push est envoyé dans la langue du compte. La validité de la référence est jugée
  à la création de la session Checkout (`data.object.created`, signé), à défaut à l'heure de l'événement.
- `charge.refunded` avec `refunded = true` (remboursement total) : le don passe à « remboursé » et le statut est
  recalculé. Un remboursement partiel est sans effet.

### 2.3 Cloudflare (Access et WAF)

La route est publique : c'est la signature qui l'authentifie, pas une session. Elle est aussi dispensée de l'en-tête
anti-CSRF (`CSRF_EXEMPT_ROUTES`, motif exact). Si une application **Cloudflare Access** ou une règle **WAF** protège
le domaine :

- Access : ajoutez une application, ou une règle « Bypass », pour le seul chemin `/api/webhooks/stripe`.
- WAF / Bot Fight Mode : ajoutez une règle « Skip » pour ce chemin et la méthode `POST`. Vous pouvez la limiter aux
  [adresses IP des webhooks Stripe](https://docs.stripe.com/ips#webhook-notifications).
- Ne contournez jamais un autre chemin.

## 3. TWINT et PayPal (reconnaissance manuelle)

- Les liens se configurent dans `.env` (`DONATION_TWINT_URL`, `DONATION_PAYPAL_URL`) ou par le super admin. Sur
  ordinateur, la page Soutenir affiche aussi un **QR code** du lien TWINT, à scanner avec le téléphone.
- La page demande d'indiquer le **nom d'utilisateur** (`@pseudo`) dans le message du don.
- À réception, le super admin ouvre Super admin → Utilisateurs → fiche du compte → **Saisir un don** : moyen de
  paiement, montant, devise (CHF, EUR, USD), date (au plus 2 ans en arrière, jamais dans le futur) et référence
  facultative. Une référence déjà saisie pour le même moyen de paiement est refusée (409). Le statut est recalculé
  aussitôt.
- Une erreur de saisie se corrige par **Annuler** dans l'onglet Dons. Le don reste dans l'historique, avec le statut
  « annulé ».

## 4. Super admin

L'onglet **Dons** affiche :

- les totaux convertis en CHF (EUR selon `EUR_CHF_RATE`, USD selon `USD_CHF_RATE`) ;
- le nombre de soutiens actifs et les dons non rattachés ;
- un graphique sur 12 mois ;
- la liste filtrable des dons (rattacher, annuler).

On n'y voit aucune donnée de santé. Le réglage « Hébergement et services (CHF/mois) » alimente la **transparence des
coûts** de la page Soutenir : coût IA du mois, hébergement, total et part couverte par les dons du mois. Ces montants
sont globaux et anonymes.

## 5. Utilisateur

- **Profil → Mon soutien** (`/profil/soutien`) : statut, date d'expiration et historique de ses propres dons
  (montant, moyen, date, statut).
- **Rappel** : `donation_prompts` actif, statut qui expire dans 14 jours ou moins → une carte discrète sur le Profil
  propose de renouveler le don. On peut la masquer jusqu'à l'échéance suivante.

## 6. Variables

| Variable | Défaut | Rôle |
|---|---|---|
| `STRIPE_PAYMENT_LINK_URL` | — | Payment Link Stripe (prioritaire sur l'ancien `DONATION_STRIPE_URL`) |
| `STRIPE_WEBHOOK_SECRET` | — | secret `whsec_…` ; active la reconnaissance automatique |
| `SUPPORTER_MONTHS` | `3` | durée initiale du statut après un don (1 à 24), modifiable par le super admin |
| `EUR_CHF_RATE` | `0.95` | conversion des dons en euros pour les statistiques et la couverture des coûts |
