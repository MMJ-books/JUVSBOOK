// Tests de bout en bout : les vraies fonctions Netlify sont appelées avec de vraies requêtes web.
// Seuls le stockage (en mémoire) et CinetPay (serveur local reproduisant les formats de sa documentation) sont simulés.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { setStoreFactory } from "../lib/core.mjs";
import { expectedHmac } from "../lib/cinetpay.mjs";
import pub from "../netlify/functions/api-public.mjs";
import adm from "../netlify/functions/api-admin.mjs";

/* ---------- stockage en mémoire (même contrat que Netlify Blobs, dont onlyIfNew) ---------- */
class Mem {
  constructor() { this.m = new Map(); }
  async set(key, value, opts = {}) {
    await null;
    if (opts.onlyIfNew && this.m.has(key)) return { modified: false };
    const buf = typeof value === "string" ? Buffer.from(value) : Buffer.from(value instanceof ArrayBuffer ? new Uint8Array(value) : value);
    this.m.set(key, { buf, metadata: opts.metadata || {} });
    return { modified: true, etag: "e" };
  }
  async get(key, { type } = {}) { const e = (await this.getWithMetadata(key, { type })); return e ? e.data : null; }
  async getWithMetadata(key, { type } = {}) {
    await null;
    const e = this.m.get(key); if (!e) return null;
    let data;
    if (type === "json") data = JSON.parse(e.buf.toString("utf8"));
    else if (type === "arrayBuffer") data = e.buf.buffer.slice(e.buf.byteOffset, e.buf.byteOffset + e.buf.byteLength);
    else if (type === "stream") data = new Response(e.buf).body;
    else data = e.buf.toString("utf8");
    return { data, metadata: e.metadata, etag: "e" };
  }
  async delete(key) { this.m.delete(key); }
  async list({ prefix = "" } = {}) { await null; return { blobs: [...this.m.keys()].filter((k) => k.startsWith(prefix)).sort().map((key) => ({ key, etag: "e" })), directories: [] }; }
}
const stores = new Map();
setStoreFactory((name) => { if (!stores.has(name)) stores.set(name, new Mem()); return stores.get(name); });

/* ---------- faux CinetPay (formats copiés de docs.cinetpay.com ; le cas « en attente » est propre au test) ---------- */
const cinet = { inits: [], modes: new Map(), server: null, url: "" };
before(async () => {
  cinet.server = http.createServer((req, res) => {
    let raw = ""; req.on("data", (c) => (raw += c)); req.on("end", () => {
      const b = raw ? JSON.parse(raw) : {}; const out = (o) => { res.setHeader("content-type", "application/json"); res.end(JSON.stringify(o)); };
      if (req.url === "/v2/payment") { cinet.inits.push(b); return out({ code: "201", message: "CREATED", data: { payment_url: `https://checkout.mock/pay/${b.transaction_id}`, payment_token: "tok" } }); }
      if (req.url === "/v2/payment/check") {
        const m = cinet.modes.get(b.transaction_id) || { mode: "PENDING" };
        if (m.mode === "ACCEPTED") return out({ code: "00", message: "SUCCES", data: { amount: String(m.amount ?? cinet.inits.find((i) => i.transaction_id === b.transaction_id).amount), currency: m.currency || "XOF", status: "ACCEPTED", payment_method: "MOBILE_MONEY", operator_id: "OP-TEST-1" } });
        if (m.mode === "REFUSED") return out({ code: "627", message: "PAYMENT_FAILED", data: { status: "REFUSED", currency: "XOF" } });
        return out({ code: "662", message: "WAITING_CUSTOMER_PAYMENT", data: { status: "PENDING" } });
      }
      res.statusCode = 404; out({});
    });
  });
  await new Promise((r) => cinet.server.listen(0, "127.0.0.1", r));
  cinet.url = `http://127.0.0.1:${cinet.server.address().port}/v2`;
});
after(() => cinet.server.close());

/* ---------- configuration ---------- */
const SECRET = "x".repeat(48), ADMIN_PW = "MotDePasse-Admin-123", CP_SECRET = "cinetpay-secret-key";
function configure(extra = {}) {
  Object.assign(process.env, {
    APP_SECRET: SECRET, BASE_URL: "https://shop.test", ADMIN_EMAIL: "admin@juvs.test", ADMIN_PASSWORD: ADMIN_PW,
    CINETPAY_APIKEY: "apikey-test", CINETPAY_SITE_ID: "SITE1", CINETPAY_SECRET_KEY: CP_SECRET, CINETPAY_BASE_URL: cinet.url,
    DOWNLOAD_VALID_HOURS: "72", DOWNLOAD_MAX: "3", RENEW_MAX: "2", PDF_MAX_MB: "18",
  }, extra);
}
const unconfigure = () => { for (const k of ["APP_SECRET", "CINETPAY_APIKEY", "CINETPAY_SITE_ID"]) delete process.env[k]; };

/* ---------- clients ---------- */
const call = (fn, method, p, { body, headers = {}, raw, ip = "1.1.1.1" } = {}) => {
  const h = { "x-requested-with": "juvsbooks", ...headers };
  let b;
  if (raw !== undefined) b = raw; else if (body !== undefined) { h["content-type"] = "application/json"; b = JSON.stringify(body); }
  return fn(new Request("https://shop.test" + p, { method, headers: h, body: b }), { ip });
};
const pubCall = (m, p, o) => call(pub, m, p, o);
let cookie = "";
const admCall = (m, p, o = {}) => call(adm, m, p, { ...o, headers: { ...(o.headers || {}), cookie } });
const jj = async (r) => r.json();
const login = async () => { const r = await call(adm, "POST", "/api/admin/login", { body: { email: "admin@juvs.test", password: ADMIN_PW }, ip: "10." + Math.random() }); cookie = (r.headers.get("set-cookie") || "").split(";")[0]; return r; };

const today = () => new Date().toISOString().slice(0, 10);
const addDays = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
const makePdf = (n = 6000) => Buffer.concat([Buffer.from("%PDF-1.4\n"), Buffer.alloc(n, 0x41), Buffer.from("\n%%EOF\n")]);
async function uploadPdf(slug, buf, parts = 3) {
  const id = "upload" + Math.random().toString(36).slice(2, 10), size = Math.ceil(buf.length / parts);
  for (let i = 1; i <= parts; i++) {
    const r = await admCall("POST", `/api/admin/products/${slug}/pdf?upload=${id}&i=${i}`, { raw: buf.subarray((i - 1) * size, i * size) });
    assert.equal(r.status, 200);
  }
  return admCall("POST", `/api/admin/products/${slug}/pdf-finish?upload=${id}&n=${parts}`, { body: {} });
}
const SLUG = "du-premier-poussin-au-premier-million";
const PDF = makePdf();
const mockPay = (transId, mode, extra = {}) => cinet.modes.set(transId, { mode, ...extra });
const notify = (transId, headers = {}) => pub(new Request("https://shop.test/api/payments/cinetpay/notify", {
  method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", ...headers },
  body: new URLSearchParams({ cpm_site_id: "SITE1", cpm_trans_id: transId }).toString() }), { ip: "2.2.2.2" });
async function newOrder(overrides = {}) {
  const r = await pubCall("POST", "/api/orders", { body: { product: SLUG, name: "Moussa Ouédraogo", email: "moussa@example.com", phone: "+226 70 00 00 00", ...overrides }, ip: Math.random().toString() });
  const data = await jj(r);
  const init = cinet.inits[cinet.inits.length - 1];
  return { status: r.status, data, transId: init && init.transaction_id, init };
}

/* =================================================================== */
test("sans configuration, le site refuse de vendre et de s'administrer", async () => {
  unconfigure();
  const o = await pubCall("POST", "/api/orders", { body: { product: SLUG, name: "A B", email: "a@b.co" } });
  assert.equal(o.status, 503);
  const l = await call(adm, "POST", "/api/admin/login", { body: { email: "admin@juvs.test", password: ADMIN_PW } });
  assert.equal(l.status, 503);
  configure();
});

test("administration : accès fermé sans connexion, jeton anti-CSRF exigé, mauvais mot de passe refusé", async () => {
  configure(); cookie = "";
  assert.equal((await admCall("GET", "/api/admin/products")).status, 401);
  assert.equal((await admCall("GET", "/api/admin/orders")).status, 401);
  const noCsrf = await adm(new Request("https://shop.test/api/admin/login", { method: "POST", body: "{}" }), { ip: "9.9.9.9" });
  assert.equal(noCsrf.status, 403);
  const bad = await call(adm, "POST", "/api/admin/login", { body: { email: "admin@juvs.test", password: "faux" } });
  assert.equal(bad.status, 401);
  const forged = await adm(new Request("https://shop.test/api/admin/products", { headers: { cookie: "jb_admin=99999999999999.abcdef", "x-requested-with": "juvsbooks" } }), { ip: "3.3.3.3" });
  assert.equal(forged.status, 401, "un cookie falsifié ne donne aucun accès");
  const ok = await login();
  assert.equal(ok.status, 200);
  assert.match(ok.headers.get("set-cookie"), /HttpOnly/);
  assert.match(ok.headers.get("set-cookie"), /Secure/);
  assert.equal((await admCall("GET", "/api/admin/products")).status, 200);
});

test("connexion : trop de tentatives → 429", async () => {
  let last;
  for (let i = 0; i < 10; i++) last = await call(adm, "POST", "/api/admin/login", { body: { email: "x@y.z", password: "nope" }, ip: "7.7.7.7" });
  assert.equal(last.status, 429);
});

test("catalogue public : 8 livres « bientôt disponible », aucun fichier ni brouillon exposé", async () => {
  const c = await jj(await pubCall("GET", "/api/catalog"));
  assert.equal(c.products.length, 8);
  assert.equal(c.categories.length, 10);
  assert.ok(c.products.every((p) => p.status === "soon" && p.available === false));
  assert.ok(!JSON.stringify(c).includes("pdf"), "aucune mention de fichier PDF");
  assert.equal(c.shop.salesOpen, true);
});

test("validation des prix et des promotions côté serveur", async () => {
  await login();
  const put = (body) => admCall("PUT", `/api/admin/products/${SLUG}`, { body });
  assert.equal((await put({ price: 1234 })).status, 400, "pas un multiple de 5");
  assert.equal((await put({ price: -5 })).status, 400);
  assert.equal((await put({ promo: { price: 6000, start: today(), end: addDays(5) } })).status, 400, "promo ≥ prix normal");
  assert.equal((await put({ promo: { price: 3500, start: addDays(5), end: today() } })).status, 400, "dates à l'envers");
  assert.equal((await put({ promo: { price: 3500, start: "pas-une-date", end: today() } })).status, 400);
  assert.equal((await put({ promo: { price: 3500, start: addDays(-1), end: addDays(30), active: true } })).status, 200);
});

test("promotions : pourcentage calculé, promo expirée ou future jamais affichée", async () => {
  await login();
  const view = async () => (await jj(await pubCall("GET", "/api/catalog"))).products.find((p) => p.slug === SLUG);
  let p = await view();
  assert.deepEqual([p.price, p.promo.price, p.promo.percent], [5000, 3500, 30]);
  await admCall("PUT", `/api/admin/products/${SLUG}`, { body: { promo: { price: 3500, start: addDays(-20), end: addDays(-1), active: true } } });
  assert.equal((await view()).promo, null, "expirée");
  await admCall("PUT", `/api/admin/products/${SLUG}`, { body: { promo: { price: 3500, start: addDays(2), end: addDays(9), active: true } } });
  assert.equal((await view()).promo, null, "pas encore commencée");
  await admCall("PUT", `/api/admin/products/${SLUG}`, { body: { promo: { price: 3500, start: addDays(-1), end: addDays(30), active: false } } });
  assert.equal((await view()).promo, null, "désactivée");
  await admCall("PUT", `/api/admin/products/${SLUG}`, { body: { promo: { price: 3500, start: addDays(-1), end: addDays(30), active: true } } });
  assert.equal((await view()).promo.percent, 30);
});

test("publication : impossible sans vrai PDF ; faux PDF refusé ; import par morceaux accepté", async () => {
  await login();
  const pubTry = await admCall("POST", `/api/admin/products/${SLUG}/status`, { body: { status: "published" } });
  assert.equal(pubTry.status, 409);
  const fake = await uploadPdf(SLUG, Buffer.from("ceci n'est pas un pdf, juste du texte ".repeat(50)));
  assert.equal(fake.status, 400);
  const noEof = await uploadPdf(SLUG, Buffer.concat([Buffer.from("%PDF-1.4\n"), Buffer.alloc(3000, 0x41)]));
  assert.equal(noEof.status, 400, "PDF tronqué (sans %%EOF) refusé");
  const good = await uploadPdf(SLUG, PDF);
  assert.equal(good.status, 200);
  assert.equal((await admCall("POST", `/api/admin/products/${SLUG}/status`, { body: { status: "published" } })).status, 200);
  const c = await jj(await pubCall("GET", "/api/catalog"));
  assert.equal(c.products.find((p) => p.slug === SLUG).available, true);
});

test("couverture : image valide acceptée et servie, texte refusé", async () => {
  await login();
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(200, 1)]);
  assert.equal((await admCall("POST", `/api/admin/products/${SLUG}/cover`, { raw: png })).status, 200);
  assert.equal((await admCall("POST", `/api/admin/products/${SLUG}/cover`, { raw: Buffer.from("<script>alert(1)</script>") })).status, 400);
  const c = await jj(await pubCall("GET", "/api/catalog"));
  const url = c.products.find((p) => p.slug === SLUG).cover;
  assert.match(url, /^\/cover\//);
  const img = await pubCall("GET", url.split("?")[0]);
  assert.equal(img.headers.get("content-type"), "image/png");
});

test("ventes fermées : sans clés CinetPay, ou interrupteur coupé → 503", async () => {
  await login();
  delete process.env.CINETPAY_APIKEY;
  assert.equal((await newOrder()).status, 503);
  configure();
  await admCall("PUT", "/api/admin/settings", { body: { sales_enabled: false } });
  assert.equal((await newOrder()).status, 503);
  await admCall("PUT", "/api/admin/settings", { body: { sales_enabled: true } });
});

test("commande : prix calculé par le serveur (jamais celui du navigateur), champs validés", async () => {
  configure();
  const bad1 = await newOrder({ name: "" }); assert.equal(bad1.status, 400);
  const bad2 = await newOrder({ email: "pas-un-mail" }); assert.equal(bad2.status, 400);
  const bad3 = await newOrder({ product: "djandjou-fantome" }); assert.equal(bad3.status, 404, "livre non publié");
  const bad4 = await newOrder({ product: "inconnu" }); assert.equal(bad4.status, 404);
  const o = await newOrder({ price: 1, amount: 1 });
  assert.equal(o.status, 201);
  assert.equal(o.init.amount, 3500, "montant envoyé à CinetPay = prix promo du serveur");
  assert.equal(o.init.currency, "XOF");
  assert.equal(o.init.notify_url, "https://shop.test/api/payments/cinetpay/notify");
  assert.match(o.init.return_url, /^https:\/\/shop\.test\/commande\/JB-\d{8}-[A-Z0-9]{5}\/[0-9a-f]{64}$/);
  assert.equal(o.init.channels, "MOBILE_MONEY");
  assert.match(o.data.paymentUrl, /^https:\/\/checkout\.mock\/pay\//);
});

test("retour du client sans paiement confirmé : rien n'est livré", async () => {
  const o = await newOrder();
  const t = o.data.accessToken, ref = o.data.ref;
  const st = await jj(await pubCall("GET", `/api/orders/${ref}/status?t=${t}`));
  assert.equal(st.status, "pending");
  assert.equal(st.download, null);
  assert.equal((await pubCall("GET", `/api/orders/${ref}/receipt?t=${t}`)).status, 409);
  assert.equal((await pubCall("POST", `/api/orders/${ref}/renew?t=${t}`, { body: {} })).status, 409);
  assert.equal((await pubCall("GET", `/download/${ref}.0.${"a".repeat(40)}`)).status, 403);
});

test("accès à une commande : jeton obligatoire, jeton d'une autre commande refusé", async () => {
  const a = await newOrder(), b = await newOrder();
  assert.equal((await pubCall("GET", `/api/orders/${a.data.ref}/status`)).status, 403);
  assert.equal((await pubCall("GET", `/api/orders/${a.data.ref}/status?t=${b.data.accessToken}`)).status, 403);
  assert.equal((await pubCall("GET", `/api/orders/${a.data.ref}/status?t=${a.data.accessToken}`)).status, 200);
  assert.equal((await pubCall("GET", "/api/orders/JB-00000000-XXXXX/status?t=abc")).status, 404);
});

test("notification non confirmée par l'API de vérification : la commande reste en attente", async () => {
  const o = await newOrder();
  const r = await notify(o.transId);
  assert.equal(r.status, 200);
  assert.equal((await jj(r)).status, "pending");
  assert.equal((await jj(await pubCall("GET", `/api/orders/${o.data.ref}/status?t=${o.data.accessToken}`))).status, "pending");
  assert.equal((await jj(await notify("TRANSINCONNUE"))).status, "ignored");
  assert.equal((await pubCall("GET", "/api/payments/cinetpay/notify")).status, 200, "le « ping » de CinetPay obtient OK");
});

test("jeton HMAC : faux jeton → 401, bon jeton accepté (la vérification reste maître)", async () => {
  const o = await newOrder();
  assert.equal((await notify(o.transId, { "x-token": "00".repeat(32) })).status, 401);
  const form = { cpm_site_id: "SITE1", cpm_trans_id: o.transId };
  const good = await notify(o.transId, { "x-token": expectedHmac(CP_SECRET, form) });
  assert.equal(good.status, 200);
  assert.equal((await jj(good)).status, "pending", "bon jeton mais paiement non confirmé → rien livré");
});

test("montant ou devise différents : jamais marqué payé", async () => {
  const o = await newOrder();
  mockPay(o.transId, "ACCEPTED", { amount: 1000 });
  assert.equal((await jj(await notify(o.transId))).status, "mismatch");
  const st = await jj(await pubCall("GET", `/api/orders/${o.data.ref}/status?t=${o.data.accessToken}`));
  assert.equal(st.status, "pending"); assert.equal(st.download, null);
  const o2 = await newOrder();
  mockPay(o2.transId, "ACCEPTED", { currency: "USD" });
  assert.equal((await jj(await notify(o2.transId))).status, "mismatch");
});

test("paiement refusé → commande échouée, aucun reçu ni lien", async () => {
  const o = await newOrder();
  mockPay(o.transId, "REFUSED");
  assert.equal((await jj(await notify(o.transId))).status, "failed");
  const st = await jj(await pubCall("GET", `/api/orders/${o.data.ref}/status?t=${o.data.accessToken}`));
  assert.equal(st.status, "failed"); assert.equal(st.download, null);
});

test("paiement confirmé : lien, PDF identique, reçu PDF complet", async () => {
  const o = await newOrder();
  mockPay(o.transId, "ACCEPTED");
  assert.equal((await jj(await notify(o.transId))).status, "paid");
  const st = await jj(await pubCall("GET", `/api/orders/${o.data.ref}/status?t=${o.data.accessToken}`));
  assert.equal(st.status, "paid");
  assert.ok(st.download.url.startsWith("https://shop.test/download/"));
  assert.equal(st.download.remaining, 3);

  const dl = await pubCall("GET", new URL(st.download.url).pathname);
  assert.equal(dl.status, 200);
  assert.equal(dl.headers.get("content-type"), "application/pdf");
  assert.ok(Buffer.from(await dl.arrayBuffer()).equals(PDF), "le PDF téléchargé est identique au PDF importé");

  const rc = await pubCall("GET", `/api/orders/${o.data.ref}/receipt?t=${o.data.accessToken}`);
  assert.equal(rc.status, 200);
  const bytes = Buffer.from(await rc.arrayBuffer());
  assert.equal(bytes.subarray(0, 5).toString(), "%PDF-");
  const f = path.join(os.tmpdir(), `recu-${Date.now()}.pdf`); fs.writeFileSync(f, bytes);
  try {
    const txt = execFileSync("pdftotext", ["-layout", f, "-"]).toString();
    for (const s of ["JUV'S BOOKS", "REC-", o.data.ref, "Moussa Ouédraogo", "Du premier poussin", "3 500 FCFA", "XOF", o.transId, "OP-TEST-1", "PAYÉ"]) assert.ok(txt.includes(s), `le reçu contient « ${s} »`);
  } catch (e) { if (e.code !== "ENOENT") throw e; } finally { fs.unlinkSync(f); }
  assert.equal((await pubCall("GET", `/api/orders/${o.data.ref}/receipt`)).status, 403, "reçu protégé par le jeton");
});

test("3 notifications simultanées : un seul paiement enregistré ; répétition sans effet", async () => {
  const o = await newOrder();
  mockPay(o.transId, "ACCEPTED");
  const rs = await Promise.all([notify(o.transId), notify(o.transId), notify(o.transId)]);
  assert.ok(rs.every((r) => r.status === 200));
  const keys = [...stores.get("orders").m.keys()].filter((k) => k === `paid/${o.data.ref}`);
  assert.equal(keys.length, 1);
  const before = JSON.stringify(await stores.get("orders").getWithMetadata(`paid/${o.data.ref}`, { type: "json" }));
  await notify(o.transId);
  assert.equal(JSON.stringify(await stores.get("orders").getWithMetadata(`paid/${o.data.ref}`, { type: "json" })), before);
});

test("limite de téléchargements atomique : 6 demandes simultanées, exactement 3 réussissent", async () => {
  const o = await newOrder(); mockPay(o.transId, "ACCEPTED"); await notify(o.transId);
  const st = await jj(await pubCall("GET", `/api/orders/${o.data.ref}/status?t=${o.data.accessToken}`));
  const p = new URL(st.download.url).pathname;
  const rs = await Promise.all(Array.from({ length: 6 }, () => pubCall("GET", p)));
  const codes = rs.map((r) => r.status).sort();
  assert.deepEqual(codes, [200, 200, 200, 410, 410, 410]);
  const after = await jj(await pubCall("GET", `/api/orders/${o.data.ref}/status?t=${o.data.accessToken}`));
  assert.equal(after.download, null);
  assert.equal(after.canRenew, true);
});

test("lien falsifié refusé ; renouvellement : nouveau lien, ancien invalide, limite atteinte → 429", async () => {
  const o = await newOrder(); mockPay(o.transId, "ACCEPTED"); await notify(o.transId);
  const st = await jj(await pubCall("GET", `/api/orders/${o.data.ref}/status?t=${o.data.accessToken}`));
  const p = new URL(st.download.url).pathname;
  assert.equal((await pubCall("GET", p.slice(0, -3) + "abc")).status, 404, "signature modifiée");
  assert.equal((await pubCall("GET", p.replace(/\.0\./, ".7."))).status, 410, "époque inventée");
  const r1 = await jj(await pubCall("POST", `/api/orders/${o.data.ref}/renew?t=${o.data.accessToken}`, { body: {} }));
  assert.ok(r1.download.url && r1.download.url !== st.download.url);
  assert.equal((await pubCall("GET", p)).status, 410, "l'ancien lien ne marche plus");
  assert.equal((await pubCall("GET", new URL(r1.download.url).pathname)).status, 200);
  const r2 = await pubCall("POST", `/api/orders/${o.data.ref}/renew?t=${o.data.accessToken}`, { body: {} });
  assert.equal(r2.status, 200);
  const r3 = await pubCall("POST", `/api/orders/${o.data.ref}/renew?t=${o.data.accessToken}`, { body: {}, ip: "5.5.5.5" });
  assert.equal(r3.status, 429);
});

test("lien expiré → 410, puis renouvellement possible", async () => {
  process.env.DOWNLOAD_VALID_HOURS = "0.00004"; // ≈ 0,14 s
  const o = await newOrder(); mockPay(o.transId, "ACCEPTED"); await notify(o.transId);
  const st1 = await jj(await pubCall("GET", `/api/orders/${o.data.ref}/status?t=${o.data.accessToken}`));
  await new Promise((r) => setTimeout(r, 400));
  if (st1.download) assert.equal((await pubCall("GET", new URL(st1.download.url).pathname)).status, 410);
  const st2 = await jj(await pubCall("GET", `/api/orders/${o.data.ref}/status?t=${o.data.accessToken}`));
  assert.equal(st2.download, null); assert.equal(st2.canRenew, true);
  process.env.DOWNLOAD_VALID_HOURS = "72";
  const r = await jj(await pubCall("POST", `/api/orders/${o.data.ref}/renew?t=${o.data.accessToken}`, { body: {} }));
  assert.equal((await pubCall("GET", new URL(r.download.url).pathname)).status, 200);
});

test("administration : commandes, détail, tableau de bord = paiements vérifiés uniquement", async () => {
  await login();
  const list = await jj(await admCall("GET", "/api/admin/orders"));
  assert.ok(list.orders.length >= 8, `commandes listées : ${list.orders.length}`);
  const paid = list.orders.filter((o) => o.status === "paid");
  const d = await jj(await admCall("GET", "/api/admin/dashboard"));
  assert.equal(d.paid, paid.length);
  assert.equal(d.revenue, paid.length * 3500, "chiffre d'affaires = somme des paiements vérifiés");
  const det = await jj(await admCall("GET", `/api/admin/orders/${paid[0].ref}`));
  assert.equal(det.status, "paid"); assert.ok(det.paid.operatorId);
  const mm = list.orders.find((o) => o.status === "pending");
  const rc = await jj(await admCall("POST", `/api/admin/orders/${mm.ref}/recheck`, { body: {} }));
  assert.ok(["pending", "mismatch", "error"].includes(rc.status));
  const anon = await call(adm, "GET", `/api/admin/orders/${paid[0].ref}`);
  assert.equal(anon.status, 401, "sans connexion, aucun détail de commande");
});

test("journal d'audit : actions sensibles enregistrées", async () => {
  await login();
  const a = await jj(await admCall("GET", "/api/admin/audit"));
  const acts = new Set(a.entries.map((e) => e.action));
  for (const x of ["login", "product.update", "product.pdf", "product.status", "product.cover"]) assert.ok(acts.has(x), x);
});

test("création d'un livre : brouillon invisible, doublon refusé, prix validé", async () => {
  await login();
  assert.equal((await admCall("POST", "/api/admin/products", { body: { title: "Mon nouveau livre", category: "romance", price: 1500 } })).status, 201);
  assert.equal((await admCall("POST", "/api/admin/products", { body: { title: "Mon nouveau livre", category: "romance", price: 1500 } })).status, 409);
  assert.equal((await admCall("POST", "/api/admin/products", { body: { title: "Autre livre", category: "inconnue", price: 1500 } })).status, 400);
  assert.equal((await admCall("POST", "/api/admin/products", { body: { title: "Autre livre", category: "romance", price: 1501 } })).status, 400);
  const c = await jj(await pubCall("GET", "/api/catalog"));
  assert.ok(!c.products.some((p) => p.slug === "mon-nouveau-livre"), "un brouillon n'apparaît pas dans la boutique");
});
