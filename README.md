# L.A Dream Travel

Socle de développement : client React, API Express et dossier réservé à Supabase.

## Prérequis

- Node.js 22 ou plus récent
- npm

## Démarrage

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

- API : http://localhost:5000/api/health
- Accueil : http://localhost:5173

La page d’accueil affiche la réponse de `GET /api/health`. En développement, Vite transmet les requêtes `/api` vers le port 5000. Copier `server/.env.example` vers `server/.env` et `client/.env.example` vers `client/.env` seulement si une valeur doit changer. Les valeurs par défaut suffisent pour cette étape.

## Vérification

Avec l’API déjà démarrée :

```bash
curl http://localhost:5000/api/health
```

Réponse attendue :

```json
{"status":"ok","service":"la-dream-travel-api"}
```

Puis, dans `server/` :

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
- `supabase/migrations/` — migrations SQL à venir

Les montants seront stockés en centimes. Aucun secret ne doit figurer dans `client/`.
