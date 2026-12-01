# PLAN_TP — Web Temps Réel, TP noté 1 : suivi de commandes en direct (SSE)

## 1. Sujet

Suivi de commandes en direct d'une boutique en ligne. Les commandes sont créées et
modifiées par une API REST ; une page de suivi affiche l'état d'une commande et se met à
jour sans rechargement grâce aux **Server-Sent Events** (séance 4).

## 2. Objectifs pédagogiques

- Concevoir une petite API REST (routes, verbes, codes de retour) avec règles métier.
- Persister des données avec JsonDB.
- Implémenter **à la main** un flux SSE (en-têtes, format `event:` / `id:` / `data:` / `retry:`).
- Gérer la liste des abonnés (ajout / retrait à la déconnexion).
- Filtrer les événements **côté serveur** pour un client donné.
- Exploiter les mécanismes natifs d'`EventSource` : reconnexion, `Last-Event-ID`, `retry`.
- Livrer un projet lançable avec Docker.

## 3. Technologies imposées

| Élément | Choix |
|---|---|
| Serveur | Node.js ≥ 18 (image `node:22-alpine`), **Express 5**, **TypeScript** |
| Persistance | **JsonDB** (`node-json-db`) |
| Temps réel | SSE codé à la main (ni lib SSE, ni socket.io, ni polling) |
| Client | HTML + JavaScript simple servis par Express (`express.static`) |
| Typage | Les 3 types fournis (`User`, `Product`, `Order` + `Status`), aucun `any` |
| Lancement | `docker compose up --build -d` → `http://localhost:3000` |

## 4. Liste exhaustive des exigences

### Règles métier
- **F1** — ≥ 3 produits, ≥ 2 utilisateurs ; users/products/orders stockés dans JsonDB, persistants après redémarrage.
- **F2** — Création de commande (client, produit, quantité). Refus si champ manquant/invalide, client ou produit inexistant, stock insuffisant. Sinon le stock diminue.
- **F3** — Avancement d'un statut à la fois : `preparing` → `shipped` → `delivered`, pas de retour arrière.
- **F4** — Annulation uniquement en `preparing`, stock rendu ; impossible si `shipped`/`delivered`. La commande annulée est conservée (`cancelled`).
- **F5** — 20 s après `shipped`, passage automatique à `delivered`.

### API REST
- **F6** — API couvrant F1–F4, codes d'erreur adaptés, chaque route documentée dans le README.

### Temps réel
- **F7** — Diffusion SSE de chaque création, changement de statut, annulation, et de chaque variation de stock. Événements **nommés**, ceux des commandes distincts de ceux du stock.
- **F8** — Un abonné qui quitte la page est retiré des abonnés.

### Page de suivi
- **F9** — Page de suivi d'une commande : affiche le statut, mise à jour en direct (y compris la livraison auto F5).
- **F10** — Elle ne reçoit **que** les événements de sa commande : tri fait par le serveur.

### Bonus
- **B1 (2 pts)** — Après coupure réseau, la page récupère les événements manqués de sa commande, et seulement ceux-là.
- **B2 (1 pt)** — Commande livrée/annulée → le flux se termine et le navigateur ne se reconnecte plus.
- **B3 (1 pt)** — Le serveur impose un délai de reconnexion de 5 s.
- **B4 (1 pt)** — La connexion survit à un proxy qui coupe les connexions inactives après 30 s.

### Rendu
- `node_modules` exclu, README : lancement, documentation de l'API, **lien du dépôt Git**, liste des exigences terminées / non terminées.
- Commits réguliers.

## 5. Conception technique

```
src/
  types.ts          les 3 types fournis (inchangés)
  db.ts             JsonDB + données initiales (seed)
  sse.ts            gestion des abonnés, envoi/diffusion, historique des événements
  orders.ts         règles métier (création, transitions, annulation, livraison auto)
  routes.ts         routes REST + routes SSE
  server.ts         point d'entrée Express
public/
  index.html        boutique : produits (stock en direct), commandes, formulaire
  suivi.html        page de suivi d'une commande (?id=…)
  *.js              scripts clients
tests/smoke.mjs     test de bout en bout de l'API et du SSE
Dockerfile, docker-compose.yml
```

### Routes prévues (F6)
| Verbe | Route | Rôle | Codes |
|---|---|---|---|
| GET | `/api/users` | liste des clients | 200 |
| GET | `/api/products` | liste des produits | 200 |
| GET | `/api/orders` | liste des commandes | 200 |
| GET | `/api/orders/:id` | une commande | 200, 400, 404 |
| POST | `/api/orders` | créer (F2) | 201, 400, 404, 409 |
| PATCH | `/api/orders/:id` | `{ "status": … }` avancer (F3) ou annuler (F4) | 200, 400, 404, 409 |
| GET | `/api/events` | flux SSE global (commandes + stock) | 200 (text/event-stream) |
| GET | `/api/orders/:id/events` | flux SSE d'une seule commande (F10) | 200, 204, 400, 404 |

### Événements SSE (F7)
| Nom | Données | Flux |
|---|---|---|
| `order-created` | la commande | global + commande |
| `order-status` | la commande (nouveau statut) | global + commande |
| `order-cancelled` | la commande | global + commande |
| `stock` | `{ productId, stock }` | global uniquement |
| `end` | `{ orderId, status }` (B2) | commande uniquement |

## 6. Interprétations des consignes ambiguës

1. **Client/produit inexistant (F2)** → `404 Not Found` (la ressource référencée n'existe pas) ; champ manquant ou invalide → `400` ; stock insuffisant → `409 Conflict`.
2. **Transition interdite (F3/F4)** (retour arrière, saut de statut, annulation après expédition) → `409 Conflict` ; valeur de statut inconnue → `400`.
3. **Une seule route PATCH** pour avancer et annuler : la commande annulée est conservée, donc `DELETE` serait trompeur.
4. **Livraison auto après redémarrage (F5)** : les types imposés n'ont pas de date d'expédition ; au démarrage, chaque commande encore `shipped` est reprogrammée pour une livraison 20 s plus tard.
5. **Page de suivi (F10)** : elle se connecte à `/api/orders/:id/events` ; c'est le serveur qui n'envoie que les événements de cette commande. Les événements `stock` ne la concernent pas et ne lui sont pas envoyés.
6. **B1** : chaque événement a un identifiant global croissant, journalisé dans JsonDB (`/events`). À la reconnexion, `EventSource` renvoie `Last-Event-ID` ; le serveur rejoue les événements de **cette** commande dont l'id est supérieur.
7. **B2** : le serveur envoie `end` puis ferme le flux ; le client appelle `close()`. Si le navigateur se reconnecte malgré tout à une commande terminée sans rien à rejouer, le serveur répond `204 No Content`, ce qui stoppe définitivement `EventSource` (spécification HTML).
8. **B4** : un commentaire SSE `: ping` est envoyé toutes les 15 s (< 30 s) sur chaque connexion.

## 7. Ordre de réalisation et critères de validation

| # | Étape | Validation |
|---|---|---|
| 1 | Init projet (TS, Express 5) | `npm run build` OK |
| 2 | F1 : types + JsonDB + seed | `data/db.json` créé, données présentes après redémarrage |
| 3 | Docker | `docker compose up --build -d` répond sur :3000 |
| 4 | F6 lecture + F2 création | 201 / 400 / 404 / 409, stock décrémenté |
| 5 | F3 / F4 | transitions valides 200, invalides 409, stock rendu à l'annulation |
| 6 | F7 / F8 | `curl -N /api/events` reçoit les événements nommés ; log du nombre d'abonnés à la déconnexion |
| 7 | F5 | `delivered` reçu 20 s après `shipped` |
| 8 | F9 / F10 | page de suivi mise à jour en direct, ne reçoit pas les événements d'autres commandes |
| 9 | B3 / B4 / B2 / B1 | `retry: 5000`, pings, `end` + 204, rejeu via `Last-Event-ID` |
| 10 | Tests de bout en bout + README + BILAN | `npm test` vert sur le conteneur Docker |
