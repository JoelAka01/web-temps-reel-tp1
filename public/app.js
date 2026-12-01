const labels = {
  preparing: "En préparation",
  shipped: "Expédiée",
  delivered: "Livrée",
  cancelled: "Annulée",
};

let users = [];
let products = [];
let orders = [];

function el(tag, text) {
  const e = document.createElement(tag);
  if (text !== undefined) e.textContent = text;
  return e;
}

function renderProducts() {
  const tbody = document.getElementById("products");
  tbody.innerHTML = "";
  for (const p of products) {
    const tr = el("tr");
    tr.append(el("td", p.id), el("td", p.name), el("td", p.stock));
    tbody.append(tr);
  }
  const select = document.getElementById("product-select");
  const selected = select.value;
  select.innerHTML = "";
  for (const p of products) {
    const option = el("option", `${p.name} (stock ${p.stock})`);
    option.value = p.id;
    select.append(option);
  }
  if (selected) select.value = selected;
}

function renderUsers() {
  const select = document.getElementById("user-select");
  for (const u of users) {
    const option = el("option", u.name);
    option.value = u.id;
    select.append(option);
  }
}

function actionButton(label, orderId, status) {
  const button = el("button", label);
  button.addEventListener("click", () => changeStatus(orderId, status));
  return button;
}

function renderOrders() {
  const tbody = document.getElementById("orders");
  tbody.innerHTML = "";
  for (const o of [...orders].reverse()) {
    const user = users.find((u) => u.id === o.userId);
    const product = products.find((p) => p.id === o.productId);
    const status = el("span", labels[o.status]);
    status.className = "status " + o.status;

    const actions = el("td");
    if (o.status === "preparing") {
      actions.append(actionButton("Expédier", o.id, "shipped"), " ", actionButton("Annuler", o.id, "cancelled"), " ");
    } else if (o.status === "shipped") {
      actions.append(actionButton("Livrer", o.id, "delivered"), " ");
    }
    const link = el("a", "Suivre");
    link.href = "suivi.html?id=" + o.id;
    actions.append(link);

    const tr = el("tr");
    const statusCell = el("td");
    statusCell.append(status);
    tr.append(el("td", o.id), el("td", user ? user.name : o.userId), el("td", product ? product.name : o.productId), el("td", o.quantity), statusCell, actions);
    tbody.append(tr);
  }
}

function showMessage(text, isError) {
  const p = document.getElementById("form-message");
  p.textContent = text;
  p.className = isError ? "error" : "";
}

async function changeStatus(orderId, status) {
  const res = await fetch("/api/orders/" + orderId, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ status }),
  });
  if (!res.ok) showMessage((await res.json()).error, true);
  // Pas de mise à jour locale : l'affichage est rafraîchi par l'événement SSE.
}

document.getElementById("order-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const form = new FormData(e.target);
  const res = await fetch("/api/orders", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      userId: Number(form.get("userId")),
      productId: Number(form.get("productId")),
      quantity: Number(form.get("quantity")),
    }),
  });
  const body = await res.json();
  if (res.ok) showMessage(`Commande #${body.id} créée.`, false);
  else showMessage(body.error, true);
});

function upsertOrder(order) {
  const index = orders.findIndex((o) => o.id === order.id);
  if (index === -1) orders.push(order);
  else orders[index] = order;
  renderOrders();
}

async function init() {
  [users, products, orders] = await Promise.all([
    fetch("/api/users").then((r) => r.json()),
    fetch("/api/products").then((r) => r.json()),
    fetch("/api/orders").then((r) => r.json()),
  ]);
  renderUsers();
  renderProducts();
  renderOrders();

  const source = new EventSource("/api/events");
  source.addEventListener("open", () => (document.getElementById("connection").textContent = "connecté"));
  source.addEventListener("error", () => (document.getElementById("connection").textContent = "reconnexion…"));

  for (const name of ["order-created", "order-status", "order-cancelled"]) {
    source.addEventListener(name, (e) => upsertOrder(JSON.parse(e.data)));
  }
  source.addEventListener("stock", (e) => {
    const { productId, stock } = JSON.parse(e.data);
    const product = products.find((p) => p.id === productId);
    if (product) {
      product.stock = stock;
      renderProducts();
    }
  });
}

init();
