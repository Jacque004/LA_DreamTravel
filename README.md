# L.A Dream Travel

Prototype de recherche et de réservation de vols, avec un espace agence relié à Stripe en mode test.

Le client compare deux fournisseurs. Le paiement est simulé. Les dossiers, les statuts et l’historique sont enregistrés dans Postgres.

## Prérequis

- Node.js 22 ou plus récent
- npm
- Un projet Supabase pour la base et la connexion agent
- Un jeton Duffel de test et une clé Stripe de test
- Stripe CLI, pour transmettre les notifications de paiement au serveur local

## Démarrage

Copier `server/.env.example` vers `server/.env` et `client/.env.example` vers `client/.env`, puis renseigner les secrets côté serveur. Aucun secret ne va dans `client/`.

Deux terminaux, depuis la racine du projet.

```bash
cd server
npm install
npm run dev
```

```bash
cd client
npm install
npm run dev
```

Troisième terminal, pour les paiements :

```bash
stripe listen --forward-to localhost:5000/api/webhooks/stripe --events checkout.session.completed,checkout.session.expired,payment_intent.payment_failed
```

Le secret affiché par Stripe CLI (`whsec_...`) va dans `STRIPE_WEBHOOK_SECRET`.

- Accueil : http://localhost:5173
- Connexion : http://localhost:5173/login
- Agence : http://localhost:5173/admin
- Entreprise : http://localhost:5173/b2b/admin
- API : http://localhost:5000/api/health

`/agence`, `/entreprise` et `/b2b` ouvrent l’espace du compte connecté.

En développement, Vite transmet `/api` vers le port 5000.

Créer un agent :

```bash
cd server
npm run create-agent -- agent@example.com
```

Le compte reçoit le rôle `agent`. Les réservations de départ sont dans `supabase/seed.sql` : RES-001 à 450 €, RES-002 à 780 €, RES-003 à 320 €, toutes en attente.

## Recherche de vols

Le formulaire demande l’aéroport de départ, la destination, les dates, le nombre de voyageurs, et le choix aller simple ou aller-retour.

Deux fournisseurs sont interrogés en parallèle.

- **Duffel**, API externe en mode test (`duffel_test_...`). Les offres portent la pastille **Duffel**. **Duffel Airways** n’existe que dans ce bac à sable.
- **Démonstration**, fournisseur fictif (Transavia, Air France, Lufthansa). Il répond même si Duffel est absent ou trop lent.

Amadeus n’est pas branché. Duffel couvre l’API externe demandée. Le fournisseur fictif couvre le second comparateur. Si `DUFFEL_API_TOKEN` est vide, seule la démonstration répond.

Une marge fixe, en centimes, est ajoutée à chaque offre avant l’affichage. La valeur par défaut est `FLIGHT_MARGIN_CENTS=1500`, soit 15,00. Les prix sont triés du moins cher au plus cher, par devise. La compagnie, les horaires, la durée et les escales sont affichés quand Duffel ou le fournisseur fictif les fournissent.

Chaque fournisseur a un délai maximum (`FLIGHT_SEARCH_TIMEOUT_MS`, 30 secondes par défaut). Duffel a souvent besoin de 10 à 20 secondes. S’il échoue, ses offres manquent et un message l’indique. Si les deux échouent, la recherche s’arrête avec une erreur lisible.

Le tableau de bord Duffel, page **Vols**, reste vide : le prototype lit les offres, il ne crée pas de commande Duffel. Le billet est enregistré ici, le paiement part chez Stripe.

## Réservation

Cinq étapes : Recherche, Offre, Voyageurs, Vérification, Confirmation. Aucun compte client n’est demandé.

À la vérification, le serveur redemande le tarif au fournisseur. Le paiement Stripe est ouvert en capture manuelle : rien n’est encaissé tant que le montant accepté n’est pas confirmé.

Le bouton **Simuler une hausse**, visible hors production, ajoute 65 €. Un billet à 430 € passe ainsi à 495 €. Le client voit l’ancien prix et le nouveau. Il peut accepter le nouveau montant ou choisir une autre offre. Les voyageurs déjà saisis restent affichés. L’ancien montant n’est pas facturé. En production, ce bouton est refusé.

Si le client ferme le navigateur avant la fin, le dossier reste en attente et n’est pas encaissé.

## Agence

L’espace agence montre le montant réservé, le montant encaissé et le restant à encaisser, puis le tableau des dossiers avec des pastilles de statut. Le détail d’un dossier contient les paiements et l’historique : réservation créée, tarif modifié, paiement confirmé, et les incidents (montant incorrect, devise incorrecte, paiement échoué, session expirée).

Stripe met à jour le statut tout seul. Une notification déjà traitée ne déclenche pas un second encaissement. Un montant différent du dossier passe en **anomalie**, sans capture. Une notification sans dossier correspondant est ignorée.

Carte de test Stripe : `4242 4242 4242 4242`, une date future, un CVC quelconque.

## Intégrer un autre système

Le métier ne parle pas directement à Duffel ni à Stripe. Chaque système externe a un adapteur : un fournisseur de vols d’un côté, une passerelle de paiement de l’autre. Une notification entrante est enregistrée avant traitement. La même notification, reçue une seconde fois, est ignorée.

Un logiciel comptable, un autre fournisseur de billets ou un CRM s’ajoutent de la même façon, sans réécrire la réservation.

1. Un dossier confirmé, un paiement encaissé ou un tarif modifié produit un événement interne.
2. Chaque système a son connecteur. Un nouveau fournisseur de vols reprend le même contrat que Duffel. Un comptable reçoit une écriture. Un CRM reçoit le client et le dossier.
3. La référence du dossier (RES-001, LDT-…) reste la clé. L’identifiant externe est stocké à côté, comme le paiement Stripe l’est déjà.
4. Chaque envoi a une clé d’idempotence. Rejouer une notification ne crée ni une deuxième facture, ni un deuxième contact.
5. Un connecteur en panne n’empêche pas la confirmation du client. L’échec reste dans l’historique, et l’envoi est réessayé.

Le jour où le logiciel interne AOS sera accessible, ce sera un connecteur de plus : même événement, autre destination.

## Vérification

```bash
curl http://localhost:5000/api/health
```

Réponse attendue :

```json
{"status":"ok","service":"la-dream-travel-api"}
```

Dans `server/` :

```bash
npm test
npm run typecheck
```

Dans `client/` :

```bash
npm run build
```

## Structure

- `client/` — React 18, TypeScript, Vite, Tailwind CSS
- `server/` — Express 4, TypeScript, port 5000
- `supabase/migrations/` — schéma des dossiers, voyageurs, paiements, événements Stripe et historique
- `supabase/seed.sql` — trois dossiers en attente

Les montants sont stockés en centimes.
