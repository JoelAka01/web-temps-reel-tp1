import { JsonDB, Config } from "node-json-db";
import { User, Product, Order } from "./types";

// Fichier data/db.json, sauvegardé à chaque écriture (saveOnPush = true)
// pour que les données survivent à un redémarrage du serveur (F1).
export const db = new JsonDB(new Config("data/db", true, true, "/"));

const initialUsers: User[] = [
  { id: 1, name: "Alice Martin", username: "alice", email: "alice@example.com" },
  { id: 2, name: "Bob Durand", username: "bob", email: "bob@example.com" },
];

const initialProducts: Product[] = [
  { id: 1, name: "Clavier mécanique", stock: 10 },
  { id: 2, name: "Souris sans fil", stock: 5 },
  { id: 3, name: "Écran 27 pouces", stock: 3 },
];

// Remplit la base au premier lancement uniquement.
export async function initDb(): Promise<void> {
  if (!(await db.exists("/users"))) await db.push("/users", initialUsers);
  if (!(await db.exists("/products"))) await db.push("/products", initialProducts);
  if (!(await db.exists("/orders"))) await db.push("/orders", []);
}

export function getUsers(): Promise<User[]> {
  return db.getObject<User[]>("/users");
}

export function getProducts(): Promise<Product[]> {
  return db.getObject<Product[]>("/products");
}

export function getOrders(): Promise<Order[]> {
  return db.getObject<Order[]>("/orders");
}

export async function saveProducts(products: Product[]): Promise<void> {
  await db.push("/products", products);
}

export async function saveOrders(orders: Order[]): Promise<void> {
  await db.push("/orders", orders);
}
