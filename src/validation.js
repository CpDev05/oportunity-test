import { createHash } from "node:crypto";

function invalid(message) {
  const err = new Error(message);
  err.status = 400;
  err.code = "INVALID_REQUEST";
  return err;
}

// Valida el cuerpo de POST /orders y devuelve solo los campos relevantes.
export function validateCreateOrderPayload(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw invalid("El cuerpo debe ser un objeto JSON");
  }

  const { externalOrderId, customerId, items } = body;

  if (typeof externalOrderId !== "string" || externalOrderId.trim() === "") {
    throw invalid("externalOrderId es obligatorio y no puede estar vacío");
  }
  if (typeof customerId !== "string" || customerId.trim() === "") {
    throw invalid("customerId es obligatorio y no puede estar vacío");
  }
  if (!Array.isArray(items) || items.length === 0) {
    throw invalid("items debe ser un arreglo no vacío");
  }

  const seenProductIds = new Set();
  const normalizedItems = items.map((item, index) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      throw invalid(`items[${index}] debe ser un objeto`);
    }
    const { productId, quantity } = item;
    if (!Number.isInteger(productId) || productId <= 0) {
      throw invalid(`items[${index}].productId debe ser un entero positivo`);
    }
    if (!Number.isInteger(quantity) || quantity <= 0) {
      throw invalid(`items[${index}].quantity debe ser un entero positivo`);
    }
    if (seenProductIds.has(productId)) {
      throw invalid(`productId repetido: ${productId}`);
    }
    seenProductIds.add(productId);
    return { productId, quantity };
  });

  return {
    externalOrderId: externalOrderId.trim(),
    customerId: customerId.trim(),
    items: normalizedItems,
  };
}

// Huella canónica del payload: items ordenados por productId para ignorar su orden.
export function fingerprintPayload({ customerId, items }) {
  const canonical = {
    customerId,
    items: [...items]
      .sort((a, b) => a.productId - b.productId)
      .map(({ productId, quantity }) => ({ productId, quantity })),
  };
  return createHash("sha256").update(JSON.stringify(canonical)).digest("hex");
}

function parsePositiveInt(value, name, fallback, max) {
  if (value === undefined) return fallback;
  if (typeof value !== "string" || !/^[1-9]\d*$/.test(value)) {
    throw invalid(`${name} debe ser un entero positivo`);
  }
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed)) {
    throw invalid(`${name} debe ser un entero positivo`);
  }
  if (max !== undefined && parsed > max) {
    throw invalid(`${name} no puede ser mayor que ${max}`);
  }
  return parsed;
}

// Valida la query de GET /orders: page >= 1, 1 <= limit <= 100, customerId opcional.
export function validateListQuery(query) {
  const rawCustomerId = query.customerId;
  if (
    rawCustomerId !== undefined &&
    (typeof rawCustomerId !== "string" || rawCustomerId.trim() === "")
  ) {
    throw invalid("customerId debe ser un texto no vacío");
  }

  return {
    customerId: rawCustomerId === undefined ? undefined : rawCustomerId.trim(),
    page: parsePositiveInt(query.page, "page", 1),
    limit: parsePositiveInt(query.limit, "limit", 10, 100),
  };
}
