# Web Temps Réel — TP noté 1 : suivi de commandes en direct (SSE)

**Dépôt Git : https://github.com/JoelAka01/web-temps-reel-tp1**

Suivi de commandes d'une boutique en ligne. Les commandes sont créées et modifiées par une
API REST ; une page de suivi affiche l'état d'une commande et se met à jour en direct grâce
aux **Server-Sent Events**, codés à la main.

Stack : Node.js 22, Express 5, TypeScript (strict, aucun `any`), JsonDB, HTML/JS sans framework.

## Lancement

Seul Docker est nécessaire :

```bash
docker compose up --build -d
```

Puis ouvrir **http://localhost:3000** :

- `/` : boutique — produits (stock en direct), formulaire de commande, liste des commandes avec
  boutons *Expédier*, *Livrer*, *Annuler* et lien *Suivre* ;
- `/suivi.html?id=<id>` : page de suivi d'une commande.

Les données sont dans `data/db.json`, conservé dans le volume Docker `db-data` (elles survivent à
`docker compose restart` / `down` + `up`). Pour repartir de zéro : `docker compose down -v`.

Arrêt : `docker compose down`.

### Sans Docker (développement)

```bash
npm install
npm run dev        # compile TypeScript dans dist/ puis lance le serveur
```

### Tests

Avec le serveur lancé (Docker ou `npm run dev`) :

```bash
npm test           # node tests/smoke.mjs — ~25 s (attend la livraison automatique)
```

## Structure

```
src/
  types.ts     types fournis par le sujet (User, Product, Status, Order)
  db.ts        JsonDB (data/db.json) + données initiales : 2 utilisateurs, 3 produits
  orders.ts    règles métier : création, transitions, annulation, livraison auto (F2-F5)
  sse.ts       flux SSE : abonnés, diffusion, filtrage par commande, rejeu, fin de flux
  routes.ts    routes REST et SSE, gestion des erreurs
  server.ts    point d'entrée Express
public/        pages HTML + JS servies par Express (index.html, suivi.html)
tests/         test de bout en bout
```

## API REST

Toutes les routes sont préfixées par `/api`. Les corps sont en JSON. En cas de refus, la
réponse est `{ "error": "<message>" }` avec le code indiqué.

### `GET /api/users`
Liste des clients. → `200` + `User[]`

### `GET /api/products`
Liste des produits et de leur stock. → `200` + `Product[]`

### `GET /api/orders`
Liste de toutes les commandes (y compris annulées). → `200` + `Order[]`

### `GET /api/orders/:id`
Une commande.

| Code | Cas |
|---|---|
| `200` | commande trouvée → `Order` |
| `400` | identifiant non entier positif |
| `404` | commande inexistante |

### `POST /api/orders` — créer une commande (F2)

```json
{ "userId": 1, "productId": 3, "quantity": 2 }
```

La commande est créée au statut `preparing` et le stock du produit diminue de `quantity`.

| Code | Cas |
|---|---|
| `201` | commande créée → `Order` |
| `400` | corps absent ou JSON mal formé ; champ manquant ou non entier positif |
| `404` | client (`userId`) ou produit (`productId`) inexistant |
| `409` | stock insuffisant |

### `PATCH /api/orders/:id` — changer le statut (F3) ou annuler (F4)

```json
{ "status": "shipped" }
```

Transitions autorisées, une étape à la fois et sans retour en arrière :

```
preparing ──> shipped ──> delivered      (delivered est aussi atteint seul 20 s après shipped : F5)
    └───────> cancelled                  (stock rendu au produit)
```

| Code | Cas |
|---|---|
| `200` | transition effectuée → `Order` mis à jour |
| `400` | identifiant invalide ; `status` absent ou hors de `preparing`, `shipped`, `delivered`, `cancelled` |
| `404` | commande inexistante |
| `409` | transition interdite (saut d'étape, retour en arrière, annulation d'une commande expédiée/livrée, commande déjà terminée) |

Une commande annulée n'est pas supprimée : elle reste dans la base avec le statut `cancelled`.

## Flux temps réel (SSE)

### `GET /api/events` — flux global
Reçoit **tous** les événements : commandes et stock. Utilisé par la page d'accueil.

### `GET /api/orders/:id/events` — flux de suivi d'une commande (F9, F10)
Le serveur n'écrit sur ce flux **que** les événements de cette commande (pas ceux des autres
commandes, ni ceux du stock) : le tri est fait côté serveur.

| Code | Cas |
|---|---|
| `200` | flux `text/event-stream` ouvert |
| `204` | commande livrée/annulée et rien à rattraper : `EventSource` ne se reconnecte plus (B2) |
| `400` / `404` | identifiant invalide / commande inexistante |

### Événements nommés (F7)

| `event:` | `data:` | Flux |
|---|---|---|
| `order-created` | la commande (`Order`) | global + commande |
| `order-status` | la commande avec son nouveau statut (`shipped`, `delivered`) | global + commande |
| `order-cancelled` | la commande annulée | global + commande |
| `stock` | `{ "productId": 3, "stock": 1 }` | global uniquement |
| `end` | `{ "orderId": 4, "status": "delivered" }` — fin du suivi (B2) | commande uniquement |

Chaque événement de commande ou de stock porte un `id:` croissant (B1).

### Fonctionnement

- **F8** : à la fermeture de la connexion (`req.on("close")`), l'abonné est retiré de la liste et
  son timer de ping arrêté. Le serveur journalise le nombre d'abonnés.
- **B1** : les événements sont numérotés et historisés dans JsonDB (`/events`). À la
  reconnexion, `EventSource` envoie l'en-tête `Last-Event-ID` ; le serveur rejoue les
  événements d'id supérieur **qui concernent ce flux** (sa commande uniquement). À la première
  connexion, le serveur envoie un bloc `id: <dernier id>` sans données, pour que le navigateur
  ait un `Last-Event-ID` même si la coupure survient avant le premier événement.
- **B2** : quand la commande passe à `delivered` ou `cancelled`, le serveur envoie `end` puis
  ferme la réponse ; la page appelle `source.close()`. Si le navigateur se reconnecte quand même,
  il reçoit `204 No Content`, ce qui arrête définitivement `EventSource`. Si la commande s'est
  terminée pendant une coupure, les événements manqués sont rejoués avant `end`.
- **B3** : chaque flux commence par `retry: 5000`.
- **B4** : un commentaire `: ping` est envoyé toutes les 15 s, donc la connexion n'est jamais
  inactive 30 s. Vérifié derrière un nginx avec `proxy_read_timeout 30s` : le flux reste ouvert.

## État des exigences

| Exigence | État |
|---|---|
| F1 — 3 produits, 2 utilisateurs, persistance JsonDB | ✅ terminé |
| F2 — création, contrôles, stock diminué | ✅ terminé |
| F3 — transitions une à une, pas de retour | ✅ terminé |
| F4 — annulation en préparation, stock rendu | ✅ terminé |
| F5 — livraison automatique après 20 s | ✅ terminé |
| F6 — API REST, codes d'erreur, routes documentées | ✅ terminé |
| F7 — diffusion SSE nommée (commandes / stock) | ✅ terminé |
| F8 — retrait des abonnés à la déconnexion | ✅ terminé |
| F9 — page de suivi mise à jour en direct | ✅ terminé |
| F10 — tri des événements côté serveur | ✅ terminé |
| B1 — rattrapage des événements manqués | ✅ terminé |
| B2 — fin du flux, plus de reconnexion | ✅ terminé |
| B3 — délai de reconnexion de 5 s | ✅ terminé |
| B4 — connexion maintenue derrière un proxy (30 s) | ✅ terminé |

Exigences non terminées : aucune.

## Choix et limites

- Client ou produit inexistant dans le corps d'un `POST` → `404` ; stock insuffisant et
  transitions interdites → `409 Conflict` (conflit avec l'état actuel de la ressource).
- Les types fournis n'ont pas de date d'expédition : après un redémarrage, une commande encore
  `shipped` est livrée 20 s après le redémarrage.
- La page de suivi lit l'état initial par `GET /api/orders/:id` puis ouvre le flux.
- L'historique des événements (B1) n'est pas purgé : suffisant pour le TP.
- `node-json-db` est figé en 2.3.1 : les versions 2.6.x utilisent des imports `#/…` refusés
  par Node 22.19.
