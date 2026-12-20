// Routes publiques : catalogue, commandes, notification de paiement, téléchargement sécurisé, reçus, couvertures.
import { guard, json, loadConfig, HttpError, store } from "../../lib/core.mjs";
import { SHOP, categories, loadProducts, pdfSlugs, productView } from "../../lib/catalog.mjs";
import * as shop from "../../lib/commerce.mjs";
import { buildReceipt, receiptNumber } from "../../lib/receipt.mjs";
import { isAdmin, csrf, rateLimit } from "../../lib/session.mjs";

const SEC = { "x-content-type-options": "nosniff", "referrer-policy": "no-referrer" };

async function route(req, context) {
  const cfg = loadConfig();
  const ctx = { cfg, now: () => new Date() };
  const url = new URL(req.url);
  const path = url.pathname.replace(/\/+$/, "");
  const ip = (context && context.ip) || req.headers.get("x-nf-client-connection-ip") || "";
  const needSecret = () => { if (!cfg.secretOk) throw new HttpError(503, "Le site n'est pas encore configuré (APP_SECRET)."); };

  if (req.method === "GET" && path === "/api/catalog") {
    const [products, pdfs, open] = await Promise.all([loadProducts(), pdfSlugs(), shop.salesEnabled(ctx)]);
    return json(200, {
      shop: { name: SHOP.name, slogan: SHOP.slogan, founder: SHOP.founder, whatsapp: SHOP.whatsapp, whatsappIntl: SHOP.whatsappIntl, salesOpen: open, downloadHours: cfg.downloadHours, downloadMax: cfg.downloadMax },
      categories: categories(),
      products: products.filter((p) => p.status === "soon" || p.status === "published").sort((a, b) => a.position - b.position).map((p) => productView(p, pdfs.has(p.slug), ctx.now())),
    });
  }
  if (req.method === "GET" && path === "/api/me") return json(200, { user: null }); // pas de comptes clients : on retrouve sa commande par son lien

  const cover = /^\/cover\/([a-z0-9-]+)$/.exec(path);
  if (req.method === "GET" && cover) {
    const e = await store("covers").getWithMetadata(cover[1], { type: "arrayBuffer" });
    if (!e) return new Response("Introuvable", { status: 404 });
    return new Response(e.data, { headers: { ...SEC, "content-type": e.metadata.type || "image/png", "cache-control": "public, max-age=31536000, immutable" } });
  }

  const dl = /^\/download\/([A-Za-z0-9.-]+)$/.exec(path);
  if (req.method === "GET" && dl) {
    needSecret();
    await rateLimit("dl", ip, 30, 60e3);
    const { body, filename } = await shop.consumeDownload(ctx, dl[1]);
    return new Response(body, { headers: { ...SEC, "content-type": "application/pdf", "content-disposition": `attachment; filename="${filename}"`, "cache-control": "no-store" } });
  }

  if (path === "/api/payments/cinetpay/notify") {
    if (req.method === "GET") return new Response("OK"); // CinetPay « ping » l'URL pour vérifier qu'elle répond
    needSecret();
    const form = Object.fromEntries(new URLSearchParams(await req.text()));
    const r = await shop.handleNotification(ctx, form, req.headers.get("x-token"));
    return json(200, { received: true, status: r.status });
  }

  csrf(req);
  if (req.method === "POST" && path === "/api/orders") {
    needSecret();
    await rateLimit("order", ip, 20, 10 * 60e3);
    const b = await req.json().catch(() => ({}));
    return json(201, await shop.createCheckout(ctx, { slug: b.product, name: b.name, email: b.email, phone: b.phone }));
  }

  const m = /^\/api\/orders\/([A-Za-z0-9-]+)\/(status|renew|receipt)$/.exec(path);
  if (m) {
    needSecret();
    const token = url.searchParams.get("t") || req.headers.get("x-order-token");
    const order = await shop.authorizeOrder(ctx, m[1], token, isAdmin(cfg, req));
    if (m[2] === "status" && req.method === "GET") return json(200, await shop.orderView(ctx, order, { recheck: true }));
    if (m[2] === "renew" && req.method === "POST") {
      await rateLimit("renew", ip, 10, 10 * 60e3);
      return json(200, { download: await shop.renewLink(ctx, order) });
    }
    if (m[2] === "receipt" && req.method === "GET") {
      const payment = await shop.paymentOf(order.ref);
      if (!payment) throw new HttpError(409, "Aucun reçu : le paiement n'est pas confirmé.");
      const bytes = await buildReceipt({ order, payment, shop: SHOP });
      return new Response(bytes, { headers: { ...SEC, "content-type": "application/pdf", "content-disposition": `attachment; filename="recu-${order.ref}.pdf"`, "cache-control": "no-store" } });
    }
  }
  throw new HttpError(404, "Introuvable.");
}

export default guard(route);
export const config = {
  path: ["/api/catalog", "/api/me", "/api/orders", "/api/orders/*", "/api/payments/cinetpay/notify", "/download/*", "/cover/*"],
};
