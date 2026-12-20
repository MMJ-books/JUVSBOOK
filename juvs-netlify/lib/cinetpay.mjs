// Intégration CinetPay, d'après la documentation officielle (docs.cinetpay.com, API checkout v2) :
//  - initialisation : POST {base}/payment        → code "201", data.payment_url / data.payment_token
//  - vérification   : POST {base}/payment/check  → code "00" + data.status "ACCEPTED" = paiement réussi
//  - notification   : POST (formulaire) sur notify_url, toujours revérifiée avec l'API de vérification
//  - HMAC           : en-tête x-token = HMAC-SHA256 des 16 champs du formulaire concaténés, clé secrète du marchand
// Contraintes de la doc : montant entier multiple de 5, devise XOF/XAF/CDF/GNF/USD, transaction_id unique.
import crypto from "node:crypto";
import { safeEq } from "./core.mjs";

export const HMAC_FIELDS = [
  "cpm_site_id", "cpm_trans_id", "cpm_trans_date", "cpm_amount", "cpm_currency", "signature", "payment_method",
  "cel_phone_num", "cpm_phone_prefixe", "cpm_language", "cpm_version", "cpm_payment_config", "cpm_page_action",
  "cpm_custom", "cpm_designation", "cpm_error_message",
];

export const isConfigured = (cfg) => Boolean(cfg.cinetpay.apikey && cfg.cinetpay.siteId);

async function post(cfg, path, body) {
  const res = await fetch(cfg.cinetpay.baseUrl + path, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(15000),
  });
  let j = null;
  try { j = await res.json(); } catch (_) { /* réponse non JSON */ }
  return { httpStatus: res.status, json: j };
}

export async function initPayment(cfg, p) {
  const r = await post(cfg, "/payment", {
    apikey: cfg.cinetpay.apikey, site_id: cfg.cinetpay.siteId, transaction_id: p.transactionId, amount: p.amount,
    currency: p.currency, description: p.description, notify_url: p.notifyUrl, return_url: p.returnUrl,
    channels: "MOBILE_MONEY", // le paiement par carte exige l'adresse complète du client, que nous ne collectons pas
    lang: "fr", metadata: p.metadata || "",
  });
  const d = r.json && r.json.data;
  if (r.json && String(r.json.code) === "201" && d && d.payment_url) return { ok: true, paymentUrl: d.payment_url };
  return { ok: false, error: r.json ? `${r.json.code || r.httpStatus} ${r.json.message || ""}`.trim() : `HTTP ${r.httpStatus}` };
}

export async function checkPayment(cfg, transactionId) {
  const r = await post(cfg, "/payment/check", { apikey: cfg.cinetpay.apikey, site_id: cfg.cinetpay.siteId, transaction_id: transactionId });
  return r.json;
}

export function expectedHmac(secretKey, form) {
  const data = HMAC_FIELDS.map((f) => (form[f] == null ? "" : String(form[f]))).join("");
  return crypto.createHmac("sha256", secretKey).update(data).digest("hex");
}
export const verifyHmac = (secretKey, form, token) => Boolean(token) && safeEq(expectedHmac(secretKey, form), String(token).toLowerCase());
