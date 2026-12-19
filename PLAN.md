# PLAN — OrderHub (Prueba técnica Junior Developer AI-Driven)

## Requisitos

API HTTP en Node 18+ (ES modules) con Express y el driver oficial de MongoDB.

- `POST /orders` con `{ externalOrderId, customerId, items: [{ productId, quantity }] }`:
  - Validación: `externalOrderId` no vacío, `customerId` no vacío, `items` no vacío, `productId` y `quantity` enteros positivos, sin `productId` repetidos. Datos inválidos → `400`.
  - Cliente inexistente → `404`; cliente inactivo → `403`.
  - Catálogo externo: `GET {CATALOG_BASE_URL}/products/{id}` (por defecto `https://dummyjson.com`). Solo se usan `id`, `title` y `price`; nunca precios del cliente.
  - Precio a centavos con `Math.round(price * 100)`. `subtotalCents = Σ unitPriceCents * quantity`. Si `subtotalCents >= 10000`, `discountCents = Math.round(subtotalCents * 0.1)`. `totalCents = subtotalCents - discountCents`. Todo en enteros.
  - Se guarda `status: "CONFIRMED"`, `createdAt`, snapshot de items (`productId`, `title`, `unitPriceCents`, `quantity`, `lineTotalCents`) y la huella (`fingerprint`) del payload.
  - Se guarda solo si todas las consultas externas son válidas: se arma la orden en memoria y se hace un único `insertOne`.
  - Idempotencia: mismo `externalOrderId` y mismo payload (ignorando orden de items) → `200` con la orden previa sin duplicar; payload distinto → `409`; primera creación → `201`.
  - Concurrencia: índice único en `externalOrderId`; si `insertOne` falla con código `11000`, se relee la orden ganadora y se responde `200` (misma huella) o `409` (distinta).
  - Errores del catálogo: 404 → `422`; timeout (`AbortController`, `CATALOG_TIMEOUT_MS`, 5000 por defecto) → `504`; 5xx, error de red, JSON inválido o campos faltantes/mal tipados → `502`.
- `GET /orders?customerId=c1&page=1&limit=10`:
  - Filtro opcional por cliente, orden `createdAt` descendente con desempate por `_id`, paginación y respuesta `{ data, total, page, limit }`.
  - `page` y `limit` enteros positivos, `limit` máximo 100; si no → `400`.
- Seed idempotente de clientes: `c1` Ana activa, `c2` Luis inactivo, `c3` Sol activa.
- Índices al arrancar: único en `orders.externalOrderId` y compuesto `{ customerId: 1, createdAt: -1 }`.
- Variables de entorno: `MONGO_URL`, `DB_NAME`, `PORT`, `CATALOG_BASE_URL`, `CATALOG_TIMEOUT_MS`.
- `queries.js` con consultas `mongosh` B1–B5 (noviembre 2026 UTC: `$gte 2026-11-01`, `$lt 2026-12-01`).
- Tests con `node:test` contra un servidor HTTP falso que emula el catálogo.

## Base de datos con Docker

No hay MongoDB local. Se incluye `docker-compose.yml` con el servicio `mongo` (imagen oficial `mongo:7`, puerto `27018` en el host para no chocar con un MongoDB existente en `27017`, volumen y healthcheck). Los tests usan una base separada (`orderhub_test`) contra ese contenedor y la limpian antes/después.

## Dudas y supuestos

1. `customerId` debe ser string no vacío; si falta o es inválido → `400` (el contrato solo lo exige explícitamente para `externalOrderId`).
2. `fingerprint` = SHA-256 de `{ customerId, items ordenados por productId }`. Incluye `customerId` para que el mismo `externalOrderId` con otro cliente devuelva `409`.
3. Orden de comprobaciones en `POST`: validación → búsqueda por `externalOrderId` → cliente `404/403` → catálogo → `insertOne`. Un reintento idéntico devuelve `200` aunque el cliente se haya desactivado después.
4. Respuestas: POST `201`/`200` devuelve la orden sin `fingerprint`; errores `{ error: { code, message } }`; GET `{ data, total, page, limit }`.
5. `GET /orders`: `page=1` y `limit=10` por defecto si se omiten; valores `0`, negativos, decimales, texto o `limit > 100` → `400`. `customerId` vacío → `400`.
6. Catálogo: `price` debe ser número finito ≥ 0, `id` numérico y `title` string no vacío; si no, `502`. Las consultas a productos se hacen secuencialmente por simplicidad.
7. Un `price` en catálogo con decimales se redondea a centavos con `Math.round(price * 100)`.
8. `createdAt` lo genera el servidor (`new Date()`).
9. El formato de error del JSON mal formado en Express también es `400`.
10. `queries.js` es un script de `mongosh` para ejecutar manualmente; no lo usa la app.

## Tareas ordenadas

1. **PLAN.md** — este documento. Primer commit, solo este archivo.
2. **queries.js** — B1 (clientes activos), B2 (órdenes CONFIRMED de noviembre), B3 (aggregate por cliente), B4 ($lookup con pipeline y clientes con cero órdenes), B5 (índices). Segundo commit, solo este archivo.
3. **Base del proyecto** — `package.json` (ESM, scripts `start`, `test`, `mongo:up`, `mongo:down`), `.gitignore`, `docker-compose.yml`.
4. **src/db.js** — conexión, creación de índices y seed idempotente de clientes.
5. **src/validation.js** — validación de payload y query, cálculo de fingerprint.
6. **src/catalogClient.js** — cliente HTTP del catálogo con timeout y clasificación de errores.
7. **src/orderService.js** — lógica de creación idempotente/concurrente, cálculo en centavos y listado paginado.
8. **src/app.js** — Express, rutas `POST /orders` y `GET /orders`, manejo de JSON inválido y errores.
9. **src/server.js** — carga de entorno, conexión, arranque y apagado ordenado.
10. **test/orders.test.js** — pruebas de integración con catálogo falso y MongoDB en Docker.
11. **README.md** — instalación, variables, ejecución, pruebas y uso de un mock del catálogo.

## Criterios de aceptación

- Historial de commits en el orden exigido; `PLAN.md` y `queries.js` aislados en los dos primeros commits.
- `npm test` en verde con el resultado real mostrado, incluyendo:
  - 201 con centavos correctos y snapshot de items;
  - descuento cuando el subtotal es ≥ 10000;
  - reintento idéntico con items en otro orden → 200 y una sola orden;
  - mismo `externalOrderId` con payload distinto → 409;
  - 404 cliente inexistente, 403 cliente inactivo, 400 `productId` repetido, 422 producto inexistente;
  - catálogo 500 → 502 sin guardar orden;
  - dos POST simultáneos idénticos → una sola orden (201 y 200);
  - GET con paginación, orden y `total`; `limit=101` → 400.
- Cálculos monetarios solo con enteros; nunca se guarda una orden parcial.
- Si algo no se puede ejecutar, se indica explícitamente en la entrega.
