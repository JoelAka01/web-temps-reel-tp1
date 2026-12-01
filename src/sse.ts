import { Request, Response } from "express";
import { Order, Product } from "./types";
import { db } from "./db";

// Un abonné = une réponse HTTP laissée ouverte.
// orderId = null : flux global ; sinon : flux de suivi d'une seule commande (F10).
type Subscriber = {
  res: Response;
  orderId: number | null;
};

type OrderEventName = "order-created" | "order-status" | "order-cancelled";

// B1 : chaque événement diffusé est numéroté et conservé pour pouvoir être rejoué.
type StoredEvent = {
  id: number;
  event: OrderEventName | "stock";
  orderId: number | null; // null pour les événements de stock
  data: Order | { productId: number; stock: number };
};

const subscribers = new Set<Subscriber>();

const RETRY_MS = 5_000; // B3
const HEARTBEAT_MS = 15_000; // B4 : bien en dessous des 30 s du proxy

// Copie en mémoire de l'historique (lecture synchrone), sauvegardée dans JsonDB
// pour que les identifiants restent croissants après un redémarrage.
let history: StoredEvent[] = [];

export async function initSse(): Promise<void> {
  history = await db.getObjectDefault<StoredEvent[]>("/events", []);
}

function lastId(): number {
  return history.length > 0 ? history[history.length - 1].id : 0;
}

// Écrit un événement au format SSE : "id: <n>\nevent: <nom>\ndata: <json>\n\n"
function send(res: Response, stored: StoredEvent): void {
  res.write(`id: ${stored.id}\n`);
  res.write(`event: ${stored.event}\n`);
  res.write(`data: ${JSON.stringify(stored.data)}\n\n`);
}

// Un abonné est concerné par un événement si c'est le flux global,
// ou si l'événement porte sur sa commande (le tri est fait ici, côté serveur : F10).
function concerns(sub: Subscriber, stored: StoredEvent): boolean {
  return sub.orderId === null || sub.orderId === stored.orderId;
}

function parseLastEventId(req: Request): number | null {
  const header = req.header("Last-Event-ID");
  const id = Number(header);
  return header !== undefined && Number.isInteger(id) && id >= 0 ? id : null;
}

// Ouvre un flux SSE et enregistre l'abonné jusqu'à sa déconnexion.
export function subscribe(req: Request, res: Response, orderId: number | null): void {
  res.writeHead(200, {
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-cache",
    Connection: "keep-alive",
    "X-Accel-Buffering": "no", // évite la mise en tampon par un proxy nginx
  });

  // B3 : le navigateur attendra 5 s avant chaque tentative de reconnexion.
  res.write(`retry: ${RETRY_MS}\n\n`);

  const subscriber: Subscriber = { res, orderId };

  // B1 : à la reconnexion, EventSource renvoie l'en-tête Last-Event-ID.
  const lastEventId = parseLastEventId(req);
  if (lastEventId !== null) {
    // On rejoue uniquement les événements manqués qui concernent cet abonné.
    for (const stored of history) {
      if (stored.id > lastEventId && concerns(subscriber, stored)) send(res, stored);
    }
  } else {
    // Première connexion : un bloc ne contenant qu'un "id" met à jour lastEventId
    // côté navigateur sans déclencher d'événement. Ainsi, même si la connexion coupe
    // avant le premier événement, la reconnexion enverra un Last-Event-ID.
    res.write(`id: ${lastId()}\n\n`);
  }

  // B4 : un commentaire SSE (ligne commençant par ":") est ignoré par EventSource
  // mais fait transiter des octets : la connexion n'est jamais inactive 30 s.
  const heartbeat = setInterval(() => res.write(": ping\n\n"), HEARTBEAT_MS);

  subscribers.add(subscriber);
  console.log(`[SSE] nouvel abonné ${orderId === null ? "global" : `commande ${orderId}`} (${subscribers.size} au total)`);

  // F8 : changement de page ou fermeture d'onglet -> le navigateur ferme la connexion.
  req.on("close", () => {
    clearInterval(heartbeat);
    subscribers.delete(subscriber);
    console.log(`[SSE] abonné parti (${subscribers.size} restants)`);
  });
}

function broadcast(event: StoredEvent["event"], orderId: number | null, data: StoredEvent["data"]): void {
  const stored: StoredEvent = { id: lastId() + 1, event, orderId, data };
  history.push(stored);
  db.push("/events[]", stored).catch((err) => console.error(err));

  for (const sub of subscribers) {
    if (concerns(sub, stored)) send(sub.res, stored);
  }
}

// F7 : événements des commandes...
export function broadcastOrder(event: OrderEventName, order: Order): void {
  broadcast(event, order.id, { ...order });
}

// ...distincts des événements de stock (envoyés au flux global uniquement).
export function broadcastStock(product: Product): void {
  broadcast("stock", null, { productId: product.id, stock: product.stock });
}
