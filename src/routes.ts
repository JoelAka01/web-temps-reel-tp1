import { Router, Request, Response, NextFunction } from "express";
import { getOrders, getProducts, getUsers } from "./db";
import { ApiError, createOrder, findOrder, updateOrderStatus } from "./orders";
import { subscribe } from "./sse";

export const router = Router();

function parseId(raw: string): number {
  const id = Number(raw);
  if (!Number.isInteger(id) || id <= 0) throw new ApiError(400, "Identifiant invalide");
  return id;
}

router.get("/users", async (_req: Request, res: Response) => {
  res.json(await getUsers());
});

router.get("/products", async (_req: Request, res: Response) => {
  res.json(await getProducts());
});

router.get("/orders", async (_req: Request, res: Response) => {
  res.json(await getOrders());
});

router.get("/orders/:id", async (req: Request<{ id: string }>, res: Response) => {
  res.json(await findOrder(parseId(req.params.id)));
});

router.post("/orders", async (req: Request, res: Response) => {
  const order = await createOrder(req.body);
  res.status(201).json(order);
});

// F3 (avancer d'un statut) et F4 (annuler) : { "status": "shipped" | "delivered" | "cancelled" }
router.patch("/orders/:id", async (req: Request<{ id: string }>, res: Response) => {
  res.json(await updateOrderStatus(parseId(req.params.id), req.body));
});

// F7 : flux SSE global (toutes les commandes + le stock)
router.get("/events", (req: Request, res: Response) => {
  subscribe(req, res, null);
});

// F9 / F10 : flux SSE de suivi d'une seule commande
router.get("/orders/:id/events", async (req: Request<{ id: string }>, res: Response) => {
  const order = await findOrder(parseId(req.params.id)); // 400 / 404 avant d'ouvrir le flux
  subscribe(req, res, order.id);
});

// Express 5 transmet automatiquement les erreurs des handlers async à ce middleware.
export function errorHandler(err: unknown, _req: Request, res: Response, _next: NextFunction): void {
  if (err instanceof ApiError) {
    res.status(err.status).json({ error: err.message });
    return;
  }
  // JSON mal formé dans le corps de la requête (levé par express.json())
  if (err instanceof SyntaxError) {
    res.status(400).json({ error: "JSON invalide" });
    return;
  }
  console.error(err);
  res.status(500).json({ error: "Erreur interne du serveur" });
}
