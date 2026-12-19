# OrderHub

API de órdenes en Node 18+ (ES modules), Express y el driver oficial de MongoDB.

## Requisitos

- Node.js 18+
- Docker (para MongoDB) o una instancia de MongoDB accesible vía `MONGO_URL`

## Instalación

```bash
npm install
```

## Variables de entorno

| Variable | Valor por defecto | Descripción |
| --- | --- | --- |
| `MONGO_URL` | `mongodb://127.0.0.1:27018` | Cadena de conexión de MongoDB |
| `DB_NAME` | `orderhub` | Nombre de la base de datos |
| `PORT` | `3000` | Puerto HTTP de la API |
| `CATALOG_BASE_URL` | `https://dummyjson.com` | URL base del catálogo externo |
| `CATALOG_TIMEOUT_MS` | `5000` | Timeout en ms para cada consulta al catálogo |

## Levantar MongoDB con Docker

```bash
docker compose up -d mongo
```

El contenedor expone MongoDB en `127.0.0.1:27018` para no chocar con un MongoDB que ya esté usando el puerto `27017`. El volumen `mongo-data` conserva los datos entre reinicios.

> Nota Windows/WSL: si el comando `docker` no está integrado en tu distro WSL, ejecuta `docker compose up -d mongo` desde PowerShell o habilita la integración de WSL en Docker Desktop.

Para detenerlo:

```bash
docker compose down
```

Al arrancar, la aplicación crea los índices (`externalOrderId` único y `{ customerId: 1, createdAt: -1 }`) y hace un seed idempotente de los clientes `c1` (Ana, activa), `c2` (Luis, inactivo) y `c3` (Sol, activa).

## Ejecutar la API

```bash
npm start
```

Ejemplos:

```bash
curl -X POST http://localhost:3000/orders \
  -H "Content-Type: application/json" \
  -d '{
    "externalOrderId": "ORD-001",
    "customerId": "c1",
    "items": [{ "productId": 1, "quantity": 2 }]
  }'

curl "http://localhost:3000/orders?customerId=c1&page=1&limit=10"
```

- `POST /orders`: primera creación `201`; reintento idéntico `200`; mismo `externalOrderId` con payload distinto `409`; validación `400`; cliente inexistente `404`; cliente inactivo `403`; producto inexistente `422`; fallo del catálogo `502`; timeout `504`.
- `GET /orders`: filtro opcional `customerId`, `page` (por defecto 1) y `limit` (por defecto 10, máximo 100); responde `{ data, total, page, limit }`.

Los errores tienen la forma `{ "error": { "code": "...", "message": "..." } }`.

## Probar

Con MongoDB levantado:

```bash
npm test
```

Los tests usan `node:test`, levantan un servidor HTTP falso como catálogo y usan la base `orderhub_test` (se puede cambiar con `TEST_MONGO_URL` y `TEST_DB_NAME`). Se limpia la base al empezar y al terminar.

## Usar un mock del catálogo

Basta con apuntar `CATALOG_BASE_URL` a cualquier servicio HTTP que responda `GET /products/{id}` con `{ id, title, price }`:

```bash
CATALOG_BASE_URL=http://127.0.0.1:4010 npm start
```

Ejemplo de mock mínimo con Node:

```bash
node -e '
const http = require("node:http");
const products = { 1: { id: 1, title: "Producto mock", price: 19.99 } };
http.createServer((req, res) => {
  const id = Number((req.url.match(/^\/products\/(\d+)$/) || [])[1]);
  const p = products[id];
  res.writeHead(p ? 200 : 404, { "content-type": "application/json" });
  res.end(JSON.stringify(p || { message: "Not found" }));
}).listen(4010, "127.0.0.1");
'
```

Con `CATALOG_BASE_URL` apuntando al mock, un POST con `productId: 1` y `quantity: 2` debe devolver `unitPriceCents: 1999`, `subtotalCents: 3998` y `totalCents: 3998`.

## Consultas `mongosh`

`queries.js` contiene las consultas B1–B5 comentadas. Para ejecutarlo contra el contenedor:

```bash
docker exec -i orderhub-mongo mongosh orderhub --quiet < queries.js
```

## Estructura

- `src/server.js`: carga variables de entorno, conecta a MongoDB, crea índices/seed y arranca Express.
- `src/app.js`: construye la app, define rutas y el manejo centralizado de errores.
- `src/db.js`: conexión, índices y seed de clientes.
- `src/validation.js`: validación de payload/query y huella canónica del payload.
- `src/catalogClient.js`: cliente HTTP del catálogo con timeout y clasificación de errores.
- `src/orderService.js`: lógica de creación idempotente/concurrente, cálculo en centavos y listado paginado.
- `queries.js`: consultas de `mongosh` (B1–B5).
- `test/orders.test.js`: pruebas de integración.
