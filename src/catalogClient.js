function catalogError(status, code, message) {
  const err = new Error(message);
  err.status = status;
  err.code = code;
  return err;
}

// Cliente del catálogo externo. Solo expone id, title y price validados.
export function createCatalogClient({ baseUrl, timeoutMs = 5000 }) {
  const cleanBaseUrl = baseUrl.replace(/\/+$/, "");

  async function getProduct(id) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    let response;
    let data;
    try {
      response = await fetch(`${cleanBaseUrl}/products/${id}`, {
        signal: controller.signal,
        headers: { accept: "application/json" },
      });

      if (response.status === 404) {
        throw catalogError(422, "PRODUCT_NOT_FOUND", `El producto ${id} no existe en el catálogo`);
      }
      if (!response.ok) {
        throw catalogError(
          502,
          "CATALOG_UNAVAILABLE",
          `El catálogo respondió con estado ${response.status}`
        );
      }

      data = await response.json();
    } catch (err) {
      if (err.status) throw err;
      if (err.name === "AbortError" || controller.signal.aborted) {
        throw catalogError(504, "CATALOG_TIMEOUT", `Tiempo de espera agotado al consultar el producto ${id}`);
      }
      throw catalogError(502, "CATALOG_UNAVAILABLE", `No se pudo consultar el catálogo para el producto ${id}`);
    } finally {
      clearTimeout(timer);
    }

    if (
      !data ||
      typeof data !== "object" ||
      !Number.isInteger(data.id) ||
      data.id !== id ||
      typeof data.title !== "string" ||
      data.title.trim() === "" ||
      typeof data.price !== "number" ||
      !Number.isFinite(data.price) ||
      data.price < 0
    ) {
      throw catalogError(502, "CATALOG_INVALID_RESPONSE", `Respuesta inválida del catálogo para el producto ${id}`);
    }

    return { id: data.id, title: data.title, price: data.price };
  }

  return { getProduct };
}
