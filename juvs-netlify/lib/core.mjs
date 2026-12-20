// Briques communes : variables d'environnement, erreurs HTTP, signatures, stockage privé (Netlify Blobs).
import crypto from "node:crypto";
import { getStore } from "@netlify/blobs";

/* ---------- environnement ---------- */
export function env(key, fallback) {
  let v;
  try { v = globalThis.Netlify && globalThis.Netlify.env.get(key); } catch (_) { /* hors Netlify */ }
  if (v == null || v === "") v = process.env[key];
  return v == null || v === "" ? fallback : v;
}

export function loadConfig() {
  const secret = env("APP_SECRET", "");
  return {
    secret,
    secretOk: secret.length >= 32,
    baseUrl: String(env("BASE_URL", env("URL", "http://localhost:8888"))).replace(/\/$/, ""),
    cinetpay: {
      apikey: env("CINETPAY_APIKEY", ""),
      siteId: env("CINETPAY_SITE_ID", ""),
      secretKey: env("CINETPAY_SECRET_KEY", ""),
      baseUrl: String(env("CINETPAY_BASE_URL", "https://api-checkout.cinetpay.com/v2")).replace(/\/$/, ""),
    },
    downloadHours: Number(env("DOWNLOAD_VALID_HOURS", 72)),
    downloadMax: Number(env("DOWNLOAD_MAX", 5)),
    renewMax: Number(env("RENEW_MAX", 3)),
    pdfMaxMb: Number(env("PDF_MAX_MB", 18)), // limite de Netlify : 20 Mo par réponse
    adminEmail: String(env("ADMIN_EMAIL", "")).trim().toLowerCase(),
    adminPassword: env("ADMIN_PASSWORD", ""),
  };
}

/* ---------- erreurs et réponses ---------- */
export class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; this.name = "HttpError"; }
}
export const json = (status, body, headers = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers } });

export function guard(handler) {
  return async (req, context) => {
    try { return await handler(req, context); }
    catch (e) {
      if (e && e.name === "HttpError") return json(e.status, { error: e.message });
      console.error("Erreur interne :", e && e.stack ? e.stack : e);
      return json(500, { error: "Erreur interne. Réessaie dans un instant." });
    }
  };
}

/* ---------- signatures ---------- */
export const hmac = (secret, data) => crypto.createHmac("sha256", secret).update(data).digest("hex");
export function safeEq(a, b) {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}
export const sha256 = (s) => crypto.createHash("sha256").update(s).digest();
export const rnd = (n) => crypto.randomBytes(n).toString("hex").toUpperCase().slice(0, n);

/* ---------- stockage privé ---------- */
let factory = (name) => getStore({ name, consistency: "strong" });
export const setStoreFactory = (f) => { factory = f; }; // utilisé par les tests
export const store = (name) => factory(name);

export async function getJSON(st, key) {
  const v = await st.get(key, { type: "json" });
  return v == null ? null : v;
}
export const putJSON = (st, key, value, opts) => st.set(key, JSON.stringify(value), opts);
export async function listKeys(st, prefix) {
  const r = await st.list({ prefix });
  return r.blobs.map((b) => b.key);
}
// Compteur atomique sans base de données : chaque « place » est une clé créée une seule fois (onlyIfNew).
// Deux requêtes simultanées ne peuvent jamais prendre la même place ; le total ne dépasse donc jamais `max`.
export async function claimSlot(st, prefix, max, value) {
  for (let i = 1; i <= max; i++) {
    const r = await st.set(`${prefix}/${i}`, JSON.stringify(value || { at: new Date().toISOString() }), { onlyIfNew: true });
    if (r && r.modified) return i;
  }
  return 0;
}
export const countKeys = async (st, prefix) => (await listKeys(st, prefix + "/")).length;

export async function audit(actor, action, target, detail) {
  const key = `${new Date().toISOString()}-${rnd(4)}`;
  await putJSON(store("audit"), key, { at: new Date().toISOString(), actor, action, target: target || null, detail: detail || null });
}
