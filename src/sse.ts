import { Request, Response } from "express";
import { Order, Product } from "./types";

// Un abonné = une réponse HTTP laissée ouverte.
// orderId = null : flux global ; sinon : flux de suivi d'une seule commande (F10).
type Subscriber = {
  res: Response;
  orderId: number | null;
};

const subscribers = new Set<Subscriber>();

const RETRY_MS = 5_000; // B3
const HEARTBEAT_MS = 15_000; // B4 : bien en dessous des 30 s du proxy

// Écrit un événement au format SSE : "event: <nom>\ndata: <json>\n\n"
function send(res: Response, event: string, data: unknown): void {
  res.write(`event: ${event}\n`);
  res.write(`data: ${JSON.stringify(data)}\n\n`);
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

  // B4 : un commentaire SSE (ligne commençant par ":") est ignoré par EventSource
  // mais fait transiter des octets : la connexion n'est jamais inactive 30 s.
  const heartbeat = setInterval(() => res.write(": ping\n\n"), HEARTBEAT_MS);

  const subscriber: Subscriber = { res, orderId };
  subscribers.add(subscriber);
  console.log(`[SSE] nouvel abonné ${orderId === null ? "global" : `commande ${orderId}`} (${subscribers.size} au total)`);

  // F8 : changement de page ou fermeture d'onglet -> le navigateur ferme la connexion.
  req.on("close", () => {
    clearInterval(heartbeat);
    subscribers.delete(subscriber);
    console.log(`[SSE] abonné parti (${subscribers.size} restants)`);
  });
}

// F7 : événements des commandes...
// F10 : le tri est fait ici, côté serveur : un flux de suivi ne reçoit que sa commande.
export function broadcastOrder(event: "order-created" | "order-status" | "order-cancelled", order: Order): void {
  for (const sub of subscribers) {
    if (sub.orderId === null || sub.orderId === order.id) send(sub.res, event, order);
  }
}

// ...distincts des événements de stock (envoyés au flux global uniquement).
export function broadcastStock(product: Product): void {
  for (const sub of subscribers) {
    if (sub.orderId === null) send(sub.res, "stock", { productId: product.id, stock: product.stock });
  }
}
