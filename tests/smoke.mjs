// Test de bout en bout de l'API REST et des flux SSE.
// Prérequis : le serveur tourne (docker compose up --build -d ou npm run dev).
// Lancement : npm test   (ou BASE_URL=http://localhost:3000 node tests/smoke.mjs)
import assert from "node:assert/strict";

const BASE = (process.env.BASE_URL ?? "http://localhost:3000") + "/api";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let passed = 0;
async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  ok  ${name}`);
  } catch (err) {
    console.error(`  KO  ${name}\n      ${err.message}`);
    process.exitCode = 1;
  }
}

async function api(method, path, body) {
  const res = await fetch(BASE + path, {
    method,
    headers: body === undefined ? {} : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

// Ouvre un flux SSE avec fetch et découpe les blocs "champ: valeur" séparés par une ligne vide.
async function openStream(path, headers = {}) {
  const controller = new AbortController();
  const res = await fetch(BASE + path, { headers, signal: controller.signal });
  const stream = { status: res.status, blocks: [], ended: false, close: () => controller.abort() };
  if (res.status !== 200) return stream;
  (async () => {
    const decoder = new TextDecoder();
    let buffer = "";
    try {
      for await (const chunk of res.body) {
        buffer += decoder.decode(chunk, { stream: true });
        let index;
        while ((index = buffer.indexOf("\n\n")) !== -1) {
          const raw = buffer.slice(0, index);
          buffer = buffer.slice(index + 2);
          const block = {};
          for (const line of raw.split("\n")) {
            if (line.startsWith(":")) block.comment = line;
            else {
              const [field, ...rest] = line.split(": ");
              block[field] = rest.join(": ");
            }
          }
          stream.blocks.push(block);
        }
      }
      stream.ended = true; // fermé par le serveur
    } catch {
      /* fermé par le client */
    }
  })();
  await sleep(300);
  return stream;
}

const events = (stream) => stream.blocks.filter((b) => b.event);

console.log(`Tests sur ${BASE}\n`);

const products = (await api("GET", "/products")).body;
const users = (await api("GET", "/users")).body;
const product = products.find((p) => p.stock >= 3);

await test("F1 : au moins 3 produits et 2 utilisateurs", async () => {
  assert.ok(products.length >= 3);
  assert.ok(users.length >= 2);
  assert.ok(product, "un produit avec au moins 3 en stock est nécessaire");
});

await test("F2 : refus 400 (champ manquant, invalide, JSON mal formé)", async () => {
  assert.equal((await api("POST", "/orders", { userId: 1, productId: 1 })).status, 400);
  assert.equal((await api("POST", "/orders", { userId: 1, productId: 1, quantity: 0 })).status, 400);
  assert.equal((await api("POST", "/orders", { userId: "1", productId: 1, quantity: 1 })).status, 400);
  const res = await fetch(BASE + "/orders", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{oops" });
  assert.equal(res.status, 400);
});

await test("F2 : refus 404 (client ou produit inexistant)", async () => {
  assert.equal((await api("POST", "/orders", { userId: 999, productId: 1, quantity: 1 })).status, 404);
  assert.equal((await api("POST", "/orders", { userId: 1, productId: 999, quantity: 1 })).status, 404);
});

await test("F2 : refus 409 si stock insuffisant", async () => {
  const r = await api("POST", "/orders", { userId: 1, productId: product.id, quantity: product.stock + 1 });
  assert.equal(r.status, 409);
});

let global;
let order;
await test("F2 + F7 : création 201, stock diminué, événements order-created et stock", async () => {
  global = await openStream("/events");
  const r = await api("POST", "/orders", { userId: 1, productId: product.id, quantity: 2 });
  assert.equal(r.status, 201);
  order = r.body;
  assert.equal(order.status, "preparing");
  const after = (await api("GET", "/products")).body.find((p) => p.id === product.id);
  assert.equal(after.stock, product.stock - 2);
  await sleep(200);
  const names = events(global).map((b) => b.event);
  assert.ok(names.includes("order-created"));
  assert.ok(names.includes("stock"));
  const stockEvent = events(global).find((b) => b.event === "stock");
  assert.deepEqual(JSON.parse(stockEvent.data), { productId: product.id, stock: product.stock - 2 });
});

await test("F6 : GET /orders/:id -> 200, 404, 400", async () => {
  assert.equal((await api("GET", `/orders/${order.id}`)).status, 200);
  assert.equal((await api("GET", "/orders/999999")).status, 404);
  assert.equal((await api("GET", "/orders/abc")).status, 400);
});

await test("F3 : transitions interdites -> 409, statut inconnu -> 400", async () => {
  assert.equal((await api("PATCH", `/orders/${order.id}`, { status: "delivered" })).status, 409);
  assert.equal((await api("PATCH", `/orders/${order.id}`, { status: "preparing" })).status, 409);
  assert.equal((await api("PATCH", `/orders/${order.id}`, { status: "lost" })).status, 400);
  assert.equal((await api("PATCH", "/orders/999999", { status: "shipped" })).status, 404);
});

let other;
await test("F4 : annulation en préparation -> 200, stock rendu, order-cancelled", async () => {
  other = (await api("POST", "/orders", { userId: 2, productId: product.id, quantity: 1 })).body;
  const before = (await api("GET", "/products")).body.find((p) => p.id === product.id).stock;
  const r = await api("PATCH", `/orders/${other.id}`, { status: "cancelled" });
  assert.equal(r.status, 200);
  assert.equal(r.body.status, "cancelled");
  const after = (await api("GET", "/products")).body.find((p) => p.id === product.id).stock;
  assert.equal(after, before + 1);
  await sleep(200);
  assert.ok(events(global).some((b) => b.event === "order-cancelled"));
  assert.equal((await api("GET", `/orders/${other.id}`)).body.status, "cancelled", "commande annulée conservée");
});

let tracking;
let lastSeenId;
await test("F9 / F10 / B3 : flux de suivi -> retry 5000, uniquement les événements de sa commande", async () => {
  tracking = await openStream(`/orders/${order.id}/events`);
  assert.equal(tracking.status, 200);
  assert.ok(tracking.blocks.some((b) => b.retry === "5000"));
  // Événements sur une AUTRE commande et sur le stock : ne doivent pas arriver ici.
  const noise = (await api("POST", "/orders", { userId: 2, productId: product.id, quantity: 1 })).body;
  await api("PATCH", `/orders/${noise.id}`, { status: "cancelled" });
  await sleep(200);
  assert.equal(events(tracking).length, 0, "aucun événement étranger attendu");
  lastSeenId = Number(tracking.blocks.filter((b) => b.id !== undefined).at(-1).id);
});

await test("F3 : avance preparing -> shipped (200) puis retour arrière / annulation refusés (409)", async () => {
  const r = await api("PATCH", `/orders/${order.id}`, { status: "shipped" });
  assert.equal(r.status, 200);
  await sleep(200);
  const received = events(tracking);
  assert.equal(received.length, 1);
  assert.equal(received[0].event, "order-status");
  assert.equal(JSON.parse(received[0].data).status, "shipped");
  assert.equal((await api("PATCH", `/orders/${order.id}`, { status: "preparing" })).status, 409);
  assert.equal((await api("PATCH", `/orders/${order.id}`, { status: "cancelled" })).status, 409);
});

await test("B1 : reconnexion avec Last-Event-ID -> uniquement les événements manqués de la commande", async () => {
  const replay = await openStream(`/orders/${order.id}/events`, { "Last-Event-ID": String(lastSeenId) });
  await sleep(200);
  const received = events(replay);
  assert.equal(received.length, 1, "seul le passage à shipped a été manqué");
  assert.equal(JSON.parse(received[0].data).id, order.id);
  replay.close();
});

await test("F8 : les abonnés fermés n'empêchent pas la diffusion", async () => {
  global.close();
  await sleep(200);
  assert.equal((await api("GET", "/products")).status, 200);
});

await test("F5 + B2 : livraison automatique après 20 s, puis événement end et fermeture du flux", async () => {
  console.log("      (attente de la livraison automatique, ~20 s)");
  const start = Date.now();
  while (!tracking.ended && Date.now() - start < 25_000) await sleep(500);
  const elapsed = (Date.now() - start) / 1000;
  const received = events(tracking);
  const delivered = received.find((b) => b.event === "order-status" && JSON.parse(b.data).status === "delivered");
  assert.ok(delivered, "événement delivered reçu");
  assert.equal(received.at(-1).event, "end");
  assert.ok(tracking.ended, "flux fermé par le serveur");
  assert.ok(elapsed > 15, `livré après ${elapsed}s`);
  assert.equal((await api("GET", `/orders/${order.id}`)).body.status, "delivered");
});

await test("B2 : reconnexion sur une commande terminée -> 204 No Content", async () => {
  const s = await openStream(`/orders/${order.id}/events`);
  assert.equal(s.status, 204);
});

console.log(`\n${passed} test(s) réussi(s)${process.exitCode ? ", des échecs" : ""}.`);
