import { Order, Status } from "./types";
import { getOrders, getProducts, getUsers, saveOrders, saveProducts } from "./db";
import { broadcastOrder, broadcastStock } from "./sse";

// Erreur métier portant le code HTTP à renvoyer au client.
export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

function isPositiveInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value > 0;
}

export async function findOrder(id: number): Promise<Order> {
  const orders = await getOrders();
  const order = orders.find((o) => o.id === id);
  if (!order) throw new ApiError(404, `Commande ${id} introuvable`);
  return order;
}

// F2 : création d'une commande avec contrôle des champs, du client, du produit et du stock.
export async function createOrder(body: unknown): Promise<Order> {
  if (typeof body !== "object" || body === null) {
    throw new ApiError(400, "Corps JSON attendu : { userId, productId, quantity }");
  }
  const { userId, productId, quantity } = body as Record<string, unknown>;
  if (!isPositiveInteger(userId)) throw new ApiError(400, "userId doit être un entier positif");
  if (!isPositiveInteger(productId)) throw new ApiError(400, "productId doit être un entier positif");
  if (!isPositiveInteger(quantity)) throw new ApiError(400, "quantity doit être un entier positif");

  const users = await getUsers();
  if (!users.some((u) => u.id === userId)) throw new ApiError(404, `Client ${userId} introuvable`);

  const products = await getProducts();
  const product = products.find((p) => p.id === productId);
  if (!product) throw new ApiError(404, `Produit ${productId} introuvable`);
  if (product.stock < quantity) {
    throw new ApiError(409, `Stock insuffisant pour "${product.name}" (disponible : ${product.stock})`);
  }

  product.stock -= quantity;
  await saveProducts(products);

  const orders = await getOrders();
  const order: Order = {
    id: orders.reduce((max, o) => Math.max(max, o.id), 0) + 1,
    userId,
    productId,
    quantity,
    status: "preparing",
    createdAt: new Date().toISOString(),
  };
  orders.push(order);
  await saveOrders(orders);

  broadcastOrder("order-created", order);
  broadcastStock(product);
  return order;
}

// F3 : statut suivant autorisé pour chaque statut (une seule étape, jamais de retour).
const nextStatus: Record<Status, Status | null> = {
  preparing: "shipped",
  shipped: "delivered",
  delivered: null,
  cancelled: null,
};

const allStatuses: Status[] = ["preparing", "shipped", "delivered", "cancelled"];

function isStatus(value: unknown): value is Status {
  return typeof value === "string" && allStatuses.includes(value as Status);
}

// F3 / F4 : change le statut d'une commande si la transition est autorisée.
export async function updateOrderStatus(id: number, body: unknown): Promise<Order> {
  const requested = typeof body === "object" && body !== null ? (body as Record<string, unknown>).status : undefined;
  if (!isStatus(requested)) {
    throw new ApiError(400, `status doit valoir l'une de ces valeurs : ${allStatuses.join(", ")}`);
  }

  const orders = await getOrders();
  const order = orders.find((o) => o.id === id);
  if (!order) throw new ApiError(404, `Commande ${id} introuvable`);

  if (requested === "cancelled") {
    // F4 : annulation possible uniquement en préparation, le stock est rendu.
    if (order.status !== "preparing") {
      throw new ApiError(409, `Impossible d'annuler une commande au statut "${order.status}"`);
    }
    const products = await getProducts();
    const product = products.find((p) => p.id === order.productId);
    if (product) {
      product.stock += order.quantity;
      await saveProducts(products);
      broadcastStock(product);
    }
  } else if (nextStatus[order.status] !== requested) {
    throw new ApiError(409, `Transition interdite : "${order.status}" -> "${requested}"`);
  }

  order.status = requested;
  await saveOrders(orders);
  broadcastOrder(requested === "cancelled" ? "order-cancelled" : "order-status", order);
  if (requested === "shipped") scheduleDelivery(order.id);
  return order;
}

// F5 : livraison automatique 20 secondes après l'expédition.
const DELIVERY_DELAY_MS = 20_000;

function scheduleDelivery(orderId: number): void {
  setTimeout(async () => {
    try {
      // Même chemin qu'une requête PATCH : contrôle de transition + diffusion SSE.
      await updateOrderStatus(orderId, { status: "delivered" });
      console.log(`[livraison] commande ${orderId} livrée automatiquement`);
    } catch (err) {
      // Déjà livrée manuellement entre-temps : rien à faire.
      if (!(err instanceof ApiError)) console.error(err);
    }
  }, DELIVERY_DELAY_MS);
}

// Au démarrage, les commandes encore expédiées sont reprogrammées (le délai repart de 20 s).
export async function resumeDeliveries(): Promise<void> {
  const orders = await getOrders();
  for (const order of orders) {
    if (order.status === "shipped") scheduleDelivery(order.id);
  }
}
