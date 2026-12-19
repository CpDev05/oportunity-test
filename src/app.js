import express from "express";
import { createOrder, listOrders } from "./orderService.js";

// Construye la app Express con las dependencias inyectadas (db y catálogo).
export function createApp({ db, catalog }) {
  const app = express();
  app.use(express.json());

  app.post("/orders", async (req, res) => {
    const { order, created } = await createOrder(db, catalog, req.body);
    res.status(created ? 201 : 200).json(order);
  });

  app.get("/orders", async (req, res) => {
    res.json(await listOrders(db, req.query));
  });

  app.use((req, res) => {
    res.status(404).json({ error: { code: "NOT_FOUND", message: "Ruta no encontrada" } });
  });

  // Manejo centralizado de errores: JSON mal formado, errores HTTP y fallos inesperados.
  app.use((err, req, res, next) => {
    if (res.headersSent) return next(err);

    if (err.type === "entity.parse.failed") {
      return res.status(400).json({ error: { code: "INVALID_JSON", message: "JSON inválido" } });
    }
    if (Number.isInteger(err.status)) {
      return res.status(err.status).json({
        error: { code: err.code || "BAD_REQUEST", message: err.message },
      });
    }

    console.error(err);
    return res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "Error interno del servidor" },
    });
  });

  return app;
}
