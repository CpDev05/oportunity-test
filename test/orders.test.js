import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { connectDb, ensureIndexes, seedCustomers } from "../src/db.js";
import { createCatalogClient } from "../src/catalogClient.js";
import { createApp } from "../src/app.js";

const VALID_PRODUCTS = [
  { id: 1, title: "Producto Uno", price: 19.99 },
  { id: 2, title: "Producto Dos", price: 50 },
  { id: 3, title: "Producto Tres", price: 33.33 },
];

// Estado configurable del catálogo falso que se levanta dentro del test.
const catalogState = {
  products: new Map(),
  failures: new Map(),
  delays: new Map(),
};

let client;
let db;
let appServer;
let fakeCatalogServer;
let baseUrl;

function handleCatalogRequest(req, res) {
  const match = req.url.match(/^\/products\/(\d+)$/);
  if (!match) {
    res.writeHead(404, { "content-type": "application/json" });
    res.end(JSON.stringify({ message: "Not found" }));
    return;
  }

  const id = Number(match[1]);
  const delay = catalogState.delays.get(id) || 0;
  const respond = () => {
    const failureStatus = catalogState.failures.get(id);
    if (failureStatus) {
      res.writeHead(failureStatus, { "content-type": "application/json" });
      res.end(JSON.stringify({ message: "fallo simulado" }));
      return;
    }
    const product = catalogState.products.get(id);
    if (!product) {
      res.writeHead(404, { "content-type": "application/json" });
      res.end(JSON.stringify({ message: "Product not found" }));
      return;
    }
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify(product));
  };

  if (delay > 0) setTimeout(respond, delay);
  else respond();
}

before(async () => {
  const mongoUrl =
    process.env.TEST_MONGO_URL || process.env.MONGO_URL || "mongodb://127.0.0.1:27018";
  const dbName = process.env.TEST_DB_NAME || "orderhub_test";

  const connection = await connectDb({ mongoUrl, dbName });
  client = connection.client;
  db = connection.db;

  await db.dropDatabase();
  await ensureIndexes(db);
  await seedCustomers(db);

  fakeCatalogServer = http.createServer(handleCatalogRequest);
  await new Promise((resolve) => fakeCatalogServer.listen(0, "127.0.0.1", resolve));
  const catalogPort = fakeCatalogServer.address().port;

  const catalog = createCatalogClient({
    baseUrl: `http://127.0.0.1:${catalogPort}`,
    timeoutMs: 500,
  });
  const app = createApp({ db, catalog });

  appServer = http.createServer(app);
  await new Promise((resolve) => appServer.listen(0, "127.0.0.1", resolve));
  baseUrl = `http://127.0.0.1:${appServer.address().port}`;
});

beforeEach(async () => {
  catalogState.products = new Map(VALID_PRODUCTS.map((p) => [p.id, { ...p }]));
  catalogState.failures = new Map();
  catalogState.delays = new Map();
  await db.collection("orders").deleteMany({});
});

after(async () => {
  if (appServer) {
    appServer.closeAllConnections?.();
    await new Promise((resolve) => appServer.close(resolve));
  }
  if (fakeCatalogServer) {
    fakeCatalogServer.closeAllConnections?.();
    await new Promise((resolve) => fakeCatalogServer.close(resolve));
  }
  if (db) await db.dropDatabase();
  if (client) await client.close();
});

async function request(method, path, body) {
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: body === undefined ? {} : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  return { status: response.status, body: text ? JSON.parse(text) : null };
}

const postOrder = (body) => request("POST", "/orders", body);
const getOrders = (query) => request("GET", `/orders${query ? `?${query}` : ""}`);
const countOrders = (filter = {}) => db.collection("orders").countDocuments(filter);

test("POST /orders crea la orden con centavos correctos y snapshot (201)", async () => {
  const res = await postOrder({
    externalOrderId: "ORD-CENTS-1",
    customerId: "c1",
    items: [
      { productId: 1, quantity: 2 },
      { productId: 3, quantity: 1 },
    ],
  });

  assert.equal(res.status, 201);
  assert.equal(res.body.externalOrderId, "ORD-CENTS-1");
  assert.equal(res.body.customerId, "c1");
  assert.equal(res.body.status, "CONFIRMED");
  assert.equal(res.body.subtotalCents, 1999 * 2 + 3333);
  assert.equal(res.body.discountCents, 0);
  assert.equal(res.body.totalCents, 1999 * 2 + 3333);
  assert.equal(res.body.fingerprint, undefined);
  assert.ok(!Number.isNaN(Date.parse(res.body.createdAt)));
  assert.deepEqual(res.body.items, [
    {
      productId: 1,
      title: "Producto Uno",
      unitPriceCents: 1999,
      quantity: 2,
      lineTotalCents: 3998,
    },
    {
      productId: 3,
      title: "Producto Tres",
      unitPriceCents: 3333,
      quantity: 1,
      lineTotalCents: 3333,
    },
  ]);
  assert.equal(await countOrders(), 1);
});

test("POST /orders aplica 10% de descuento cuando subtotal >= 10000 y redondea al centavo", async () => {
  const exact = await postOrder({
    externalOrderId: "ORD-DISC-1",
    customerId: "c1",
    items: [{ productId: 2, quantity: 2 }],
  });
  assert.equal(exact.status, 201);
  assert.equal(exact.body.subtotalCents, 10000);
  assert.equal(exact.body.discountCents, 1000);
  assert.equal(exact.body.totalCents, 9000);

  const rounded = await postOrder({
    externalOrderId: "ORD-DISC-2",
    customerId: "c1",
    items: [{ productId: 3, quantity: 4 }],
  });
  assert.equal(rounded.status, 201);
  assert.equal(rounded.body.subtotalCents, 13332);
  assert.equal(rounded.body.discountCents, 1333);
  assert.equal(rounded.body.totalCents, 11999);
});

test("POST /orders reintento idéntico con items en otro orden devuelve 200 sin duplicar", async () => {
  const first = await postOrder({
    externalOrderId: "ORD-IDEM-1",
    customerId: "c1",
    items: [
      { productId: 1, quantity: 1 },
      { productId: 2, quantity: 2 },
    ],
  });
  assert.equal(first.status, 201);

  const retry = await postOrder({
    externalOrderId: "ORD-IDEM-1",
    customerId: "c1",
    items: [
      { productId: 2, quantity: 2 },
      { productId: 1, quantity: 1 },
    ],
  });
  assert.equal(retry.status, 200);
  assert.equal(retry.body._id, first.body._id);
  assert.equal(retry.body.totalCents, first.body.totalCents);
  assert.equal(await countOrders({ externalOrderId: "ORD-IDEM-1" }), 1);
});

test("POST /orders mismo externalOrderId con payload distinto devuelve 409", async () => {
  const first = await postOrder({
    externalOrderId: "ORD-CONFLICT-1",
    customerId: "c1",
    items: [{ productId: 1, quantity: 1 }],
  });
  assert.equal(first.status, 201);

  const differentQuantity = await postOrder({
    externalOrderId: "ORD-CONFLICT-1",
    customerId: "c1",
    items: [{ productId: 1, quantity: 2 }],
  });
  assert.equal(differentQuantity.status, 409);

  const differentCustomer = await postOrder({
    externalOrderId: "ORD-CONFLICT-1",
    customerId: "c3",
    items: [{ productId: 1, quantity: 1 }],
  });
  assert.equal(differentCustomer.status, 409);

  assert.equal(await countOrders({ externalOrderId: "ORD-CONFLICT-1" }), 1);
});

test("POST /orders responde 404 si el cliente no existe y 403 si está inactivo", async () => {
  const notFound = await postOrder({
    externalOrderId: "ORD-NOCUSTOMER-1",
    customerId: "c999",
    items: [{ productId: 1, quantity: 1 }],
  });
  assert.equal(notFound.status, 404);

  const inactive = await postOrder({
    externalOrderId: "ORD-INACTIVE-1",
    customerId: "c2",
    items: [{ productId: 1, quantity: 1 }],
  });
  assert.equal(inactive.status, 403);

  assert.equal(await countOrders(), 0);
});

test("POST /orders responde 400 con productId repetido", async () => {
  const res = await postOrder({
    externalOrderId: "ORD-DUP-1",
    customerId: "c1",
    items: [
      { productId: 1, quantity: 1 },
      { productId: 1, quantity: 3 },
    ],
  });
  assert.equal(res.status, 400);
  assert.equal(await countOrders(), 0);
});

test("POST /orders responde 422 si el producto no existe en el catálogo", async () => {
  const res = await postOrder({
    externalOrderId: "ORD-NOPROD-1",
    customerId: "c1",
    items: [{ productId: 999, quantity: 1 }],
  });
  assert.equal(res.status, 422);
  assert.equal(await countOrders(), 0);
});

test("POST /orders responde 502 si el catálogo falla con 500 y no guarda la orden", async () => {
  catalogState.failures.set(1, 500);

  const res = await postOrder({
    externalOrderId: "ORD-CATALOG-500",
    customerId: "c1",
    items: [{ productId: 1, quantity: 1 }],
  });
  assert.equal(res.status, 502);
  assert.equal(await countOrders(), 0);
});

test("POST /orders responde 504 si el catálogo excede el timeout y no guarda la orden", async () => {
  catalogState.delays.set(1, 900);

  const res = await postOrder({
    externalOrderId: "ORD-CATALOG-TIMEOUT",
    customerId: "c1",
    items: [{ productId: 1, quantity: 1 }],
  });
  assert.equal(res.status, 504);
  assert.equal(await countOrders(), 0);
});

test("POST /orders responde 502 si el catálogo devuelve una respuesta inválida", async () => {
  catalogState.products.set(1, { id: 1, title: "Producto Malo", price: "19.99" });

  const res = await postOrder({
    externalOrderId: "ORD-CATALOG-INVALID",
    customerId: "c1",
    items: [{ productId: 1, quantity: 1 }],
  });
  assert.equal(res.status, 502);
  assert.equal(await countOrders(), 0);
});

test("POST /orders simultáneos e idénticos dejan una sola orden (201 y 200)", async () => {
  const payload = {
    externalOrderId: "ORD-CONCURRENT-1",
    customerId: "c1",
    items: [{ productId: 1, quantity: 2 }],
  };

  const [a, b] = await Promise.all([postOrder(payload), postOrder(payload)]);
  const statuses = [a.status, b.status].sort((x, y) => x - y);

  assert.deepEqual(statuses, [200, 201]);
  assert.equal(a.body._id, b.body._id);
  assert.equal(await countOrders({ externalOrderId: "ORD-CONCURRENT-1" }), 1);
});

test("GET /orders filtra, ordena, pagina, devuelve total y rechaza limit > 100", async () => {
  const baseTime = Date.UTC(2026, 10, 1, 12, 0, 0);
  const docs = Array.from({ length: 5 }, (_, i) => ({
    externalOrderId: `ORD-GET-${i}`,
    customerId: "c1",
    items: [],
    subtotalCents: i * 100,
    discountCents: 0,
    totalCents: i * 100,
    status: "CONFIRMED",
    createdAt: new Date(baseTime + i * 60_000),
    fingerprint: `fp-${i}`,
  }));
  docs.push({
    externalOrderId: "ORD-GET-OTHER",
    customerId: "c3",
    items: [],
    subtotalCents: 500,
    discountCents: 0,
    totalCents: 500,
    status: "CONFIRMED",
    createdAt: new Date(baseTime + 10 * 60_000),
    fingerprint: "fp-other",
  });
  await db.collection("orders").insertMany(docs);

  const page1 = await getOrders("customerId=c1&page=1&limit=2");
  assert.equal(page1.status, 200);
  assert.equal(page1.body.total, 5);
  assert.equal(page1.body.page, 1);
  assert.equal(page1.body.limit, 2);
  assert.deepEqual(
    page1.body.data.map((o) => o.externalOrderId),
    ["ORD-GET-4", "ORD-GET-3"]
  );
  assert.equal(page1.body.data[0].fingerprint, undefined);

  const page2 = await getOrders("customerId=c1&page=2&limit=2");
  assert.equal(page2.status, 200);
  assert.deepEqual(
    page2.body.data.map((o) => o.externalOrderId),
    ["ORD-GET-2", "ORD-GET-1"]
  );

  const page3 = await getOrders("customerId=c1&page=3&limit=2");
  assert.equal(page3.status, 200);
  assert.deepEqual(
    page3.body.data.map((o) => o.externalOrderId),
    ["ORD-GET-0"]
  );

  const all = await getOrders();
  assert.equal(all.status, 200);
  assert.equal(all.body.total, 6);
  assert.equal(all.body.page, 1);
  assert.equal(all.body.limit, 10);

  const tooLarge = await getOrders("limit=101");
  assert.equal(tooLarge.status, 400);

  const pageZero = await getOrders("page=0");
  assert.equal(pageZero.status, 400);
});
