import { Request, Response } from "express";
import { Order, Product } from "./types";

// Un abonné = une réponse HTTP laissée ouverte.
const subscribers = new Set<Response>();

// Écrit un événement au format SSE : "event: <nom>\ndata: <json>\n\n"
function send(res: Response, event: string, data: unknown): void {
  res.write(`event: ${event}\n`);
  res.write(`data: ${JSON.stringify(data)}\n\n`);
}

// Ouvre un flux SSE et enregistre l'abonné jusqu'à sa déconnexion.
export function subscribe(req: Request, res: Response): void {
  res.writeHead(200, {
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-cache",
    Connection: "keep-alive",
  });

  subscribers.add(res);
  console.log(`[SSE] nouvel abonné (${subscribers.size} au total)`);

  // F8 : changement de page ou fermeture d'onglet -> le navigateur ferme la connexion.
  req.on("close", () => {
    subscribers.delete(res);
    console.log(`[SSE] abonné parti (${subscribers.size} restants)`);
  });
}

function broadcast(event: string, data: unknown): void {
  for (const res of subscribers) send(res, event, data);
}

// F7 : événements des commandes...
export function broadcastOrder(event: "order-created" | "order-status" | "order-cancelled", order: Order): void {
  broadcast(event, order);
}

// ...distincts des événements de stock.
export function broadcastStock(product: Product): void {
  broadcast("stock", { productId: product.id, stock: product.stock });
}
