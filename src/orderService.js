import {
  validateCreateOrderPayload,
  fingerprintPayload,
  validateListQuery,
} from "./validation.js";

function httpError(status, code, message) {
  const err = new Error(message);
  err.status = status;
  err.code = code;
  return err;
}

function toPublicOrder(order) {
  if (!order) return order;
  const { fingerprint, ...publicOrder } = order;
  return publicOrder;
}

// Resuelve un reintento: misma huella -> orden previa; huella distinta -> 409.
function resolveExisting(existing, fingerprint) {
  if (existing.fingerprint !== fingerprint) {
    throw httpError(409, "IDEMPOTENCY_CONFLICT", "El externalOrderId ya existe con un payload distinto");
  }
  return { order: toPublicOrder(existing), created: false };
}

// Arma la orden completa en memoria (sin tocar la base de datos).
function buildOrder(payload, productsById, fingerprint) {
  let subtotalCents = 0;
  const items = payload.items.map((item) => {
    const product = productsById.get(item.productId);
    const unitPriceCents = Math.round(product.price * 100);
    const lineTotalCents = unitPriceCents * item.quantity;
    subtotalCents += lineTotalCents;
    return {
      productId: product.id,
      title: product.title,
      unitPriceCents,
      quantity: item.quantity,
      lineTotalCents,
    };
  });

  const discountCents = subtotalCents >= 10000 ? Math.round(subtotalCents * 0.1) : 0;
  const totalCents = subtotalCents - discountCents;

  return {
    externalOrderId: payload.externalOrderId,
    customerId: payload.customerId,
    items,
    subtotalCents,
    discountCents,
    totalCents,
    status: "CONFIRMED",
    createdAt: new Date(),
    fingerprint,
  };
}

// Crea una orden de forma idempotente y segura ante solicitudes concurrentes.
export async function createOrder(db, catalog, body) {
  const payload = validateCreateOrderPayload(body);
  const fingerprint = fingerprintPayload(payload);
  const orders = db.collection("orders");

  const existing = await orders.findOne({ externalOrderId: payload.externalOrderId });
  if (existing) return resolveExisting(existing, fingerprint);

  const customer = await db.collection("customers").findOne({ _id: payload.customerId });
  if (!customer) {
    throw httpError(404, "CUSTOMER_NOT_FOUND", `El cliente ${payload.customerId} no existe`);
  }
  if (!customer.active) {
    throw httpError(403, "CUSTOMER_INACTIVE", `El cliente ${payload.customerId} está inactivo`);
  }

  const productsById = new Map();
  for (const item of payload.items) {
    const product = await catalog.getProduct(item.productId);
    productsById.set(item.productId, product);
  }

  const order = buildOrder(payload, productsById, fingerprint);

  try {
    const result = await orders.insertOne(order);
    order._id = result.insertedId;
    return { order: toPublicOrder(order), created: true };
  } catch (err) {
    if (err.code === 11000) {
      const winner = await orders.findOne({ externalOrderId: payload.externalOrderId });
      if (winner) return resolveExisting(winner, fingerprint);
    }
    throw err;
  }
}

// Lista órdenes paginadas, más recientes primero, con filtro opcional por cliente.
export async function listOrders(db, rawQuery) {
  const { customerId, page, limit } = validateListQuery(rawQuery);
  const filter = customerId === undefined ? {} : { customerId };
  const orders = db.collection("orders");

  const [data, total] = await Promise.all([
    orders
      .find(filter, { projection: { fingerprint: 0 } })
      .sort({ createdAt: -1, _id: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .toArray(),
    orders.countDocuments(filter),
  ]);

  return { data, total, page, limit };
}
