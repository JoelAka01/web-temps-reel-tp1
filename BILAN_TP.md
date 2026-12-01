# BILAN — TP noté 1 Web Temps Réel (SSE)

## Résultat

- **10 exigences obligatoires (F1 à F10) : toutes réalisées et vérifiées.**
- **4 bonus (B1 à B4) : tous réalisés et vérifiés.**
- Projet lancé et testé avec `docker compose up --build -d`, y compris depuis une archive
  propre du dépôt (`git archive`, décompressée puis lancée).

## Vérifications effectuées

| Vérification | Méthode | Résultat |
|---|---|---|
| Compilation TypeScript strict, aucun `any` | `npx tsc`, recherche de `any` dans `src/` | OK |
| F1 seed + persistance | `data/db.json` créé ; `docker compose restart` → commandes toujours là | OK |
| F2 / F6 codes 201, 400, 404, 409 | curl + `npm test` | OK |
| F3 / F4 transitions, annulation, stock rendu | curl + `npm test` | OK |
| F5 livraison auto | `delivered` reçu en SSE ~20 s après `shipped` ; reprise après redémarrage du conteneur | OK |
| F7 événements nommés | `curl -N /api/events` : `order-created`, `order-status`, `order-cancelled`, `stock` | OK |
| F8 retrait des abonnés | logs serveur « abonné parti (n restants) » à la fermeture du client | OK |
| F9 / F10 filtrage serveur | deux flux de suivi ouverts : chacun ne reçoit que sa commande, aucun `stock` | OK |
| B1 rejeu | reconnexion avec `Last-Event-ID` → seul l'événement manqué de la commande est renvoyé ; ids croissants après redémarrage | OK |
| B2 fin de flux | `end` + fermeture serveur ; `204` à la reconnexion ; rejeu puis `end` si terminé pendant une coupure | OK |
| B3 | `retry: 5000` en tête de flux | OK |
| B4 | flux ouvert 45 s derrière nginx `proxy_read_timeout 30s` grâce à `: ping` toutes les 15 s | OK |
| Test automatisé | `npm test` : **14/14** sur le conteneur Docker (et sur l'archive propre) | OK |

**Non vérifié automatiquement :** le rendu visuel des pages HTML dans un navigateur (pas de
navigateur piloté disponible). Les scripts clients ont été contrôlés syntaxiquement
(`node --check`) et les routes qu'ils utilisent sont couvertes par les tests. À faire avant le
rendu : ouvrir http://localhost:3000, créer une commande, cliquer *Suivre*, puis *Expédier*
depuis un autre onglet et attendre 20 s. Pour tester B1 à la main : DevTools → Network →
*Offline* quelques secondes pendant qu'on change le statut depuis un autre onglet.

## Fichiers créés

| Fichier | Rôle |
|---|---|
| `src/types.ts` | types fournis |
| `src/db.ts` | JsonDB + seed |
| `src/orders.ts` | règles métier F2-F5 |
| `src/sse.ts` | SSE F7, F8, F10, B1-B4 |
| `src/routes.ts` | routes REST/SSE + middleware d'erreurs |
| `src/server.ts` | point d'entrée |
| `public/index.html`, `public/app.js` | boutique (flux global) |
| `public/suivi.html`, `public/suivi.js` | page de suivi (F9) |
| `public/style.css` | styles |
| `tests/smoke.mjs` | test de bout en bout |
| `Dockerfile`, `docker-compose.yml`, `.dockerignore` | lancement Docker |
| `package.json`, `package-lock.json`, `tsconfig.json`, `.gitignore` | configuration |
| `README.md`, `PLAN_TP.md`, `BILAN_TP.md` | documentation |

## Points à savoir expliquer à l'oral

1. **Format SSE** : réponse `text/event-stream` laissée ouverte ; chaque message est un bloc de
   lignes `id:`, `event:`, `data:` terminé par une ligne vide. `retry:` règle le délai de
   reconnexion, une ligne `:` est un commentaire ignoré par le navigateur.
2. **Abonnés** : un `Set` de `{ res, orderId, heartbeat }` ; `req.on("close")` retire l'abonné.
3. **Filtrage serveur (F10)** : `concerns()` dans `sse.ts` décide, pour chaque abonné, s'il doit
   recevoir l'événement ; le navigateur n'en reçoit jamais d'autres.
4. **Erreurs** : `ApiError(status, message)` levée dans `orders.ts`, convertie en réponse JSON par
   le middleware d'erreurs ; Express 5 transmet automatiquement les rejets des handlers `async`.
5. **B1** : `EventSource` mémorise le dernier `id:` reçu et l'envoie dans `Last-Event-ID` ; le
   serveur filtre l'historique sur `id > Last-Event-ID` **et** sur la commande.
6. **B2** : `close()` côté client + `204` côté serveur (la spécification dit qu'une réponse
   autre que 200 `text/event-stream` arrête définitivement `EventSource`).

## Problèmes rencontrés

- `node-json-db` 2.6.2 plante sous Node 22.19 (imports internes `#/…`) → version figée à 2.3.1.

## Problèmes non résolus

- Aucun connu. Limites assumées (voir README) : historique d'événements non purgé ; après un
  redémarrage, le délai de 20 s d'une commande expédiée repart de zéro.
