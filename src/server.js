import { connectDb, ensureIndexes, seedCustomers } from "./db.js";
import { createCatalogClient } from "./catalogClient.js";
import { createApp } from "./app.js";

const config = {
  mongoUrl: process.env.MONGO_URL || "mongodb://127.0.0.1:27018",
  dbName: process.env.DB_NAME || "orderhub",
  port: Number(process.env.PORT || 3000),
  catalogBaseUrl: process.env.CATALOG_BASE_URL || "https://dummyjson.com",
  catalogTimeoutMs: Number(process.env.CATALOG_TIMEOUT_MS || 5000),
};

const { client, db } = await connectDb({ mongoUrl: config.mongoUrl, dbName: config.dbName });
await ensureIndexes(db);
await seedCustomers(db);

const catalog = createCatalogClient({
  baseUrl: config.catalogBaseUrl,
  timeoutMs: config.catalogTimeoutMs,
});
const app = createApp({ db, catalog });

const server = app.listen(config.port, () => {
  console.log(`OrderHub escuchando en http://localhost:${config.port}`);
});

async function shutdown() {
  server.close(async () => {
    await client.close();
    process.exit(0);
  });
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
