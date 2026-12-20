// Session administrateur : cookie signé (HMAC), httpOnly, 8 h. Un seul compte, défini par variables d'environnement.
import { hmac, safeEq, sha256, HttpError, store, claimSlot } from "./core.mjs";
import crypto from "node:crypto";

export const COOKIE = "jb_admin";
const TTL = 8 * 3600e3;

export function makeSessionCookie(cfg, secure = true) {
  const exp = Date.now() + TTL;
  const v = `${exp}.${hmac(cfg.secret, `adm:${exp}`)}`;
  return `${COOKIE}=${v}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${TTL / 1000}${secure ? "; Secure" : ""}`;
}
export const clearCookie = (secure = true) => `${COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${secure ? "; Secure" : ""}`;

export function isAdmin(cfg, req) {
  if (!cfg.secretOk) return false;
  const m = /(?:^|;\s*)jb_admin=([^;]+)/.exec(req.headers.get("cookie") || "");
  if (!m) return false;
  const [exp, tag] = m[1].split(".");
  return Number(exp) > Date.now() && Boolean(tag) && safeEq(hmac(cfg.secret, `adm:${exp}`), tag);
}
export function requireAdmin(cfg, req) {
  if (!isAdmin(cfg, req)) throw new HttpError(401, "Connexion administrateur requise.");
}

// Mot de passe comparé via SHA-256 (temps constant). Aucun compte n'existe sans ADMIN_EMAIL + ADMIN_PASSWORD.
export function checkCredentials(cfg, email, password) {
  if (!cfg.adminEmail || !cfg.adminPassword || cfg.adminPassword.length < 10) return false;
  const a = sha256(`${String(email).trim().toLowerCase()}\n${password}`);
  const b = sha256(`${cfg.adminEmail}\n${cfg.adminPassword}`);
  return crypto.timingSafeEqual(a, b);
}

// Limite de débit sans base de données : chaque tentative prend une « place » dans la fenêtre de temps.
export async function rateLimit(name, ip, max, windowMs) {
  const win = Math.floor(Date.now() / windowMs);
  const who = crypto.createHash("sha256").update(String(ip || "?")).digest("hex").slice(0, 16);
  const n = await claimSlot(store("ratelimit"), `${name}/${who}/${win}`, max);
  if (!n) throw new HttpError(429, "Trop de tentatives. Patiente un moment puis réessaie.");
}

export function csrf(req) {
  if (req.method !== "GET" && req.method !== "HEAD" && req.headers.get("x-requested-with") !== "juvsbooks") {
    throw new HttpError(403, "Requête refusée.");
  }
}
export const isSecure = (cfg) => cfg.baseUrl.startsWith("https://");
