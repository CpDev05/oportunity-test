// Consultas para mongosh — OrderHub
// Rango de noviembre 2026 en UTC: [2026-11-01T00:00:00.000Z, 2026-12-01T00:00:00.000Z)

// B1: clientes activos (solo _id y name), ordenados por nombre ascendente
db.customers.find(
  { active: true },
  { _id: 1, name: 1 }
).sort({ name: 1 });

// B2: órdenes CONFIRMED de noviembre 2026, más recientes primero
db.orders.find({
  status: "CONFIRMED",
  createdAt: {
    $gte: ISODate("2026-11-01T00:00:00.000Z"),
    $lt: ISODate("2026-12-01T00:00:00.000Z")
  }
}).sort({ createdAt: -1, _id: -1 });

// B3: total en centavos y cantidad de órdenes CONFIRMED de noviembre por cliente, mayor total primero
db.orders.aggregate([
  {
    $match: {
      status: "CONFIRMED",
      createdAt: {
        $gte: ISODate("2026-11-01T00:00:00.000Z"),
        $lt: ISODate("2026-12-01T00:00:00.000Z")
      }
    }
  },
  {
    $group: {
      _id: "$customerId",
      totalCents: { $sum: "$totalCents" },
      ordersCount: { $sum: 1 }
    }
  },
  { $sort: { totalCents: -1 } }
]);

// B4: todos los clientes con sus órdenes CONFIRMED de noviembre (incluye clientes con cero órdenes)
// El filtro de estado y fechas va dentro del pipeline del $lookup.
db.customers.aggregate([
  {
    $lookup: {
      from: "orders",
      let: { customerId: "$_id" },
      pipeline: [
        {
          $match: {
            $expr: {
              $and: [
                { $eq: ["$customerId", "$$customerId"] },
                { $eq: ["$status", "CONFIRMED"] },
                { $gte: ["$createdAt", ISODate("2026-11-01T00:00:00.000Z")] },
                { $lt: ["$createdAt", ISODate("2026-12-01T00:00:00.000Z")] }
              ]
            }
          }
        },
        { $sort: { createdAt: -1, _id: -1 } }
      ],
      as: "orders"
    }
  }
]);

// B5: índice único en externalOrderId e índice compuesto para listar órdenes por estado y fecha
db.orders.createIndex({ externalOrderId: 1 }, { unique: true });
db.orders.createIndex({ status: 1, createdAt: -1 });
