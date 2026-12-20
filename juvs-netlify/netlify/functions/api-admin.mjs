// Administration : connexion, livres (édition, promotions, import PDF/couverture), commandes, paramètres, journal.
// Tout est contrôlé côté serveur : sans cookie de session administrateur valide, aucune route ne répond.
import { guard, json, loadConfig, HttpError, store, getJSON, listKeys, audit } from "../../lib/core.mjs";
import { CATEGORIES, loadProducts, saveProducts, loadSettings, saveSettings, pdfSlugs } from "../../lib/catalog.mjs";
import * as shop from "../../lib/commerce.mjs";
import { makeSessionCookie, clearCookie, isAdmin, requireAdmin, checkCredentials, rateLimit, csrf, isSecure } from "../../lib/session.mjs";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const SLUG_RE = /^[a-z0-9-]{1,80}$/;
const CHUNK_MAX = 3 * 1024 * 1024;
const isPrice = (n) => Number.isInteger(n) && n >= 5 && n <= 1_000_000 && n % 5 === 0;
const slugify = (s) => String(s).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 70);
const ab = (buf) => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);

function parseProductFields(b, current, categories) {
  const out = { ...current };
  if (b.title !== undefined) { out.title = String(b.title).trim(); if (out.title.length < 2 || out.title.length > 160) throw new HttpError(400, "Titre : 2 à 160 caractères."); }
  if (b.subtitle !== undefined) { out.subtitle = String(b.subtitle).trim().slice(0, 200); }
  if (b.description !== undefined) { out.description = String(b.description).trim().slice(0, 4000); }
  if (b.category !== undefined) { if (!categories.includes(b.category)) throw new HttpError(400, "Catégorie inconnue."); out.category = b.category; }
  if (b.price !== undefined) { if (!isPrice(Number(b.price))) throw new HttpError(400, "Prix : nombre entier, multiple de 5 (exigé par CinetPay)."); out.price = Number(b.price); }
  if (b.promo !== undefined) {
    if (b.promo === null) out.promo = null;
    else {
      const p = { price: Number(b.promo.price), start: String(b.promo.start), end: String(b.promo.end), active: b.promo.active !== false };
      if (!isPrice(p.price) || p.price >= out.price) throw new HttpError(400, "Prix promo : entier, multiple de 5, inférieur au prix normal.");
      if (!DATE_RE.test(p.start) || !DATE_RE.test(p.end) || p.start > p.end) throw new HttpError(400, "Dates de promotion invalides (AAAA-MM-JJ, début avant fin).");
      out.promo = p;
    }
  } else if (out.promo && out.promo.price >= out.price) throw new HttpError(400, "Le prix promo doit rester inférieur au prix normal.");
  return out;
}

async function route(req, context) {
  const cfg = loadConfig();
  const ctx = { cfg, now: () => new Date() };
  const url = new URL(req.url);
  const path = url.pathname.replace(/^\/api\/admin/, "").replace(/\/+$/, "") || "/";
  const ip = (context && context.ip) || req.headers.get("x-nf-client-connection-ip") || "";
  if (!cfg.secretOk) throw new HttpError(503, "Le site n'est pas configuré : APP_SECRET manquant ou trop court (32 caractères minimum).");
  csrf(req);

  if (req.method === "POST" && path === "/login") {
    await rateLimit("login", ip, 8, 15 * 60e3);
    const b = await req.json().catch(() => ({}));
    if (!checkCredentials(cfg, b.email || "", String(b.password || ""))) throw new HttpError(401, "E-mail ou mot de passe incorrect.");
    await audit(cfg.adminEmail, "login", null, null);
    return json(200, { ok: true, email: cfg.adminEmail }, { "set-cookie": makeSessionCookie(cfg, isSecure(cfg)) });
  }
  if (req.method === "POST" && path === "/logout") return json(200, { ok: true }, { "set-cookie": clearCookie(isSecure(cfg)) });
  if (req.method === "GET" && path === "/me") return json(200, { admin: isAdmin(cfg, req), email: isAdmin(cfg, req) ? cfg.adminEmail : null });

  requireAdmin(cfg, req);
  const actor = cfg.adminEmail;
  const body = async () => req.json().catch(() => ({}));

  /* ----- tableau de bord ----- */
  if (req.method === "GET" && path === "/dashboard") {
    const [okeys, paidKeys, products, pdfs, open] = await Promise.all([listKeys(store("orders"), "o/"), listKeys(store("orders"), "paid/"), loadProducts(), pdfSlugs(), shop.salesEnabled(ctx)]);
    let revenue = 0;
    for (const k of paidKeys) { const p = await getJSON(store("orders"), k); if (p) revenue += Number(p.amount); }
    return json(200, { orders: okeys.length, paid: paidKeys.length, revenue, published: products.filter((p) => p.status === "published" && pdfs.has(p.slug)).length, books: products.length, salesOpen: open, cinetpay: Boolean(cfg.cinetpay.apikey && cfg.cinetpay.siteId), secretKey: Boolean(cfg.cinetpay.secretKey) });
  }

  /* ----- livres ----- */
  if (req.method === "GET" && path === "/products") {
    const [products, pdfs] = await Promise.all([loadProducts(), pdfSlugs()]);
    return json(200, { categories: CATEGORIES.map(([slug, name]) => ({ slug, name })), maxPdfMb: cfg.pdfMaxMb, products: products.map((p) => ({ ...p, hasPdf: pdfs.has(p.slug) })) });
  }
  if (req.method === "POST" && path === "/products") {
    const b = await body();
    const list = await loadProducts();
    const slug = slugify(b.title || "");
    if (!SLUG_RE.test(slug)) throw new HttpError(400, "Titre invalide.");
    if (list.some((p) => p.slug === slug)) throw new HttpError(409, "Un livre avec ce titre existe déjà.");
    const created = parseProductFields({ subtitle: "", description: "", ...b }, { slug, position: list.length, status: "draft", promo: null, subtitle: "", description: "" }, CATEGORIES.map((c) => c[0]));
    if (!isPrice(created.price) || !created.category) throw new HttpError(400, "Indique la catégorie et un prix (entier, multiple de 5).");
    await saveProducts([...list, created]);
    await audit(actor, "product.create", slug, null);
    return json(201, { product: created });
  }

  const pm = /^\/products\/([a-z0-9-]+)(?:\/(status|pdf|pdf-finish|cover))?$/.exec(path);
  if (pm) {
    const slug = pm[1], sub = pm[2];
    const list = await loadProducts();
    const idx = list.findIndex((p) => p.slug === slug);
    if (idx < 0) throw new HttpError(404, "Livre introuvable.");

    if (req.method === "PUT" && !sub) {
      const next = parseProductFields(await body(), list[idx], CATEGORIES.map((c) => c[0]));
      list[idx] = next; await saveProducts(list);
      await audit(actor, "product.update", slug, null);
      return json(200, { product: next });
    }
    if (req.method === "POST" && sub === "status") {
      const b = await body();
      if (!["draft", "soon", "published"].includes(b.status)) throw new HttpError(400, "Statut invalide.");
      // Règle absolue : on ne publie jamais un livre sans son vrai PDF.
      if (b.status === "published" && !(await pdfSlugs()).has(slug)) throw new HttpError(409, "Importe d'abord le vrai PDF de ce livre avant de le publier.");
      list[idx] = { ...list[idx], status: b.status }; await saveProducts(list);
      await audit(actor, "product.status", slug, { status: b.status });
      return json(200, { product: list[idx] });
    }
    if (req.method === "POST" && sub === "pdf") { // envoi par morceaux (limite de 6 Mo par requête chez Netlify)
      const up = url.searchParams.get("upload") || "", i = Number(url.searchParams.get("i"));
      if (!/^[A-Za-z0-9]{8,32}$/.test(up) || !Number.isInteger(i) || i < 1 || i > 40) throw new HttpError(400, "Paramètres d'envoi invalides.");
      const buf = Buffer.from(await req.arrayBuffer());
      if (!buf.length || buf.length > CHUNK_MAX) throw new HttpError(413, "Morceau trop grand ou vide.");
      await store("tmp").set(`${slug}/${up}/${i}`, ab(buf));
      return json(200, { ok: true, i });
    }
    if (req.method === "POST" && sub === "pdf-finish") {
      const up = url.searchParams.get("upload") || "", n = Number(url.searchParams.get("n"));
      if (!/^[A-Za-z0-9]{8,32}$/.test(up) || !Number.isInteger(n) || n < 1 || n > 40) throw new HttpError(400, "Paramètres invalides.");
      const parts = [];
      for (let i = 1; i <= n; i++) {
        const part = await store("tmp").get(`${slug}/${up}/${i}`, { type: "arrayBuffer" });
        if (!part) throw new HttpError(409, `Morceau ${i} manquant : recommence l'envoi.`);
        parts.push(Buffer.from(part));
      }
      const pdf = Buffer.concat(parts);
      for (let i = 1; i <= n; i++) await store("tmp").delete(`${slug}/${up}/${i}`);
      if (pdf.length > cfg.pdfMaxMb * 1024 * 1024) throw new HttpError(413, `PDF trop lourd (maximum ${cfg.pdfMaxMb} Mo).`);
      if (pdf.subarray(0, 5).toString("latin1") !== "%PDF-" || !pdf.subarray(Math.max(0, pdf.length - 2048)).toString("latin1").includes("%%EOF")) {
        throw new HttpError(400, "Ce fichier n'est pas un PDF valide.");
      }
      await store("pdf").set(slug, ab(pdf));
      await audit(actor, "product.pdf", slug, { bytes: pdf.length });
      return json(200, { ok: true, bytes: pdf.length });
    }
    if (req.method === "POST" && sub === "cover") {
      const buf = Buffer.from(await req.arrayBuffer());
      if (!buf.length || buf.length > CHUNK_MAX) throw new HttpError(413, "Image trop grande (3 Mo maximum).");
      const type = buf.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47])) ? "image/png"
        : buf.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff])) ? "image/jpeg"
        : buf.subarray(0, 4).toString("latin1") === "RIFF" && buf.subarray(8, 12).toString("latin1") === "WEBP" ? "image/webp" : null;
      if (!type) throw new HttpError(400, "Image PNG, JPEG ou WebP uniquement.");
      await store("covers").set(slug, ab(buf), { metadata: { type } });
      list[idx] = { ...list[idx], cover: Date.now().toString(36) }; await saveProducts(list);
      await audit(actor, "product.cover", slug, null);
      return json(200, { ok: true });
    }
  }

  /* ----- commandes ----- */
  if (req.method === "GET" && path === "/orders") {
    const o = store("orders");
    const [keys, paid, failed] = await Promise.all([listKeys(o, "o/"), listKeys(o, "paid/"), listKeys(o, "failed/")]);
    const paidSet = new Set(paid.map((k) => k.slice(5))), failedSet = new Set(failed.map((k) => k.slice(7)));
    const rows = [];
    for (const k of keys.sort().reverse().slice(0, 200)) {
      const ord = await getJSON(o, k); if (!ord) continue;
      rows.push({ ref: ord.ref, title: ord.title, name: ord.name, email: ord.email, amount: ord.amount, currency: ord.currency, createdAt: ord.createdAt, status: paidSet.has(ord.ref) ? "paid" : failedSet.has(ord.ref) ? "failed" : "pending" });
    }
    return json(200, { orders: rows });
  }
  const om = /^\/orders\/([A-Za-z0-9-]+)(?:\/(recheck))?$/.exec(path);
  if (om) {
    const order = await shop.getOrder(om[1]);
    if (!order) throw new HttpError(404, "Commande introuvable.");
    if (req.method === "POST" && om[2] === "recheck") {
      const r = await shop.verifyOrder(ctx, order);
      await audit(actor, "order.recheck", order.ref, { result: r.status });
      return json(200, r);
    }
    if (req.method === "GET" && !om[2]) {
      const o = store("orders");
      const [paid, failed, mismatch] = await Promise.all([getJSON(o, `paid/${order.ref}`), getJSON(o, `failed/${order.ref}`), getJSON(o, `mismatch/${order.ref}`)]);
      return json(200, { order, paid, failed, mismatch, status: await shop.statusOf(order) });
    }
  }

  /* ----- paramètres et journal ----- */
  if (req.method === "GET" && path === "/settings") return json(200, { ...(await loadSettings()), cinetpay: Boolean(cfg.cinetpay.apikey && cfg.cinetpay.siteId), baseUrl: cfg.baseUrl, notifyUrl: `${cfg.baseUrl}/api/payments/cinetpay/notify` });
  if (req.method === "PUT" && path === "/settings") {
    const b = await body();
    await saveSettings({ sales_enabled: Boolean(b.sales_enabled) });
    await audit(actor, "settings.sales", null, { sales_enabled: Boolean(b.sales_enabled) });
    return json(200, await loadSettings());
  }
  if (req.method === "GET" && path === "/audit") {
    const a = store("audit");
    const keys = (await listKeys(a, "")).sort().reverse().slice(0, 100);
    const rows = []; for (const k of keys) { const v = await getJSON(a, k); if (v) rows.push(v); }
    return json(200, { entries: rows });
  }
  throw new HttpError(404, "Introuvable.");
}

export default guard(route);
export const config = { path: "/api/admin/*" };
