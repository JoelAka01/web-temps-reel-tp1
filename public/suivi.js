const labels = {
  preparing: "En préparation",
  shipped: "Expédiée",
  delivered: "Livrée",
  cancelled: "Annulée",
};
const steps = ["preparing", "shipped", "delivered"];

const orderId = new URLSearchParams(location.search).get("id");
document.getElementById("order-id").textContent = orderId ? "#" + orderId : "";

function showStatus(status) {
  const el = document.getElementById("status");
  el.textContent = labels[status];
  el.className = "status " + status;
  const reached = steps.indexOf(status);
  document.querySelectorAll(".steps li").forEach((li, i) => {
    li.classList.toggle("done", i <= reached);
  });
}

function log(text) {
  const li = document.createElement("li");
  li.textContent = new Date().toLocaleTimeString() + " — " + text;
  document.getElementById("log").prepend(li);
}

function setConnection(text) {
  document.getElementById("connection").textContent = text;
}

async function init() {
  if (!orderId) {
    document.getElementById("details").innerHTML = '<p class="error">Aucune commande indiquée (paramètre ?id=…).</p>';
    return;
  }

  // État initial via l'API REST
  const res = await fetch("/api/orders/" + orderId);
  if (!res.ok) {
    const body = await res.json();
    document.getElementById("details").innerHTML = '<p class="error"></p>';
    document.querySelector("#details .error").textContent = body.error;
    return;
  }
  const order = await res.json();
  const [users, products] = await Promise.all([
    fetch("/api/users").then((r) => r.json()),
    fetch("/api/products").then((r) => r.json()),
  ]);
  const user = users.find((u) => u.id === order.userId);
  const product = products.find((p) => p.id === order.productId);

  document.getElementById("details").innerHTML = `
    <p><strong>Client :</strong> <span id="d-user"></span></p>
    <p><strong>Produit :</strong> <span id="d-product"></span> × ${order.quantity}</p>
    <p><strong>Passée le :</strong> ${new Date(order.createdAt).toLocaleString()}</p>`;
  document.getElementById("d-user").textContent = user ? user.name : "#" + order.userId;
  document.getElementById("d-product").textContent = product ? product.name : "#" + order.productId;
  showStatus(order.status);

  // Mises à jour en direct : le serveur n'envoie sur ce flux que les événements de CETTE commande (F10).
  const source = new EventSource("/api/orders/" + orderId + "/events");

  source.addEventListener("open", () => setConnection("connectée"));
  source.addEventListener("error", () => {
    setConnection(source.readyState === EventSource.CLOSED ? "fermée" : "perdue, reconnexion…");
  });

  source.addEventListener("order-status", (e) => {
    const data = JSON.parse(e.data);
    showStatus(data.status);
    log("Statut : " + labels[data.status]);
  });

  source.addEventListener("order-cancelled", (e) => {
    const data = JSON.parse(e.data);
    showStatus(data.status);
    log("Commande annulée");
  });

  // B2 : la commande est livrée ou annulée, le serveur clôt le flux.
  // close() empêche EventSource de tenter une reconnexion.
  source.addEventListener("end", (e) => {
    source.close();
    const data = JSON.parse(e.data);
    setConnection("terminée (commande " + labels[data.status].toLowerCase() + ")");
    log("Fin du suivi");
  });
}

init();
