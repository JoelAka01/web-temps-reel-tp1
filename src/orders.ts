import { Order } from "./types";
import { getOrders, getProducts, getUsers, saveOrders, saveProducts } from "./db";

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

  return order;
}
