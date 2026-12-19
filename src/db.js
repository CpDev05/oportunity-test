import { MongoClient } from "mongodb";

// Conecta al MongoDB indicado y devuelve el cliente y la base de datos.
export async function connectDb({ mongoUrl, dbName }) {
  const client = new MongoClient(mongoUrl);
  await client.connect();
  return { client, db: client.db(dbName) };
}

// Crea los índices necesarios al arrancar (idempotente).
export async function ensureIndexes(db) {
  await db.collection("orders").createIndexes([
    { key: { externalOrderId: 1 }, name: "externalOrderId_unique", unique: true },
    { key: { customerId: 1, createdAt: -1 }, name: "customerId_createdAt" },
  ]);
}

const SEED_CUSTOMERS = [
  { _id: "c1", name: "Ana", active: true },
  { _id: "c2", name: "Luis", active: false },
  { _id: "c3", name: "Sol", active: true },
];

// Inserta los clientes de ejemplo solo si no existen ($setOnInsert + upsert).
export async function seedCustomers(db) {
  await db.collection("customers").bulkWrite(
    SEED_CUSTOMERS.map(({ _id, ...fields }) => ({
      updateOne: {
        filter: { _id },
        update: { $setOnInsert: fields },
        upsert: true,
      },
    }))
  );
}
