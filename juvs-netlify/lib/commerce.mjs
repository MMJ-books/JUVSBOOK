// Cœur du commerce : commandes, vérification indépendante du paiement, livraison sécurisée.
// Règle d'or : une commande n'est « payée » QUE si l'API de vérification du prestataire confirme
// (code 00 + statut ACCEPTED + même montant + même devise).
//
// Les enregistrements sont écrits une seule fois et jamais modifiés (aucune lecture-modification-écriture) :
//   orders: o/<ref> commande · t/<transId> → ref · init/<ref> lien de paiement · chk/<ref> dernière vérification
//           paid/<ref> paiement vérifié (créé une seule fois, onlyIfNew) · failed/<ref> · mismatch/<ref>
//   delivery: rn/<ref>/<n> renouvellements · dl/<ref>/<époque>/<n> téléchargements (places atomiques)
import { HttpError, hmac, safeEq, rnd, store, getJSON, putJSON, claimSlot, countKeys } from "./core.mjs";
import * as cp from "./cinetpay.mjs";
import { loadProducts, loadSettings, pdfSlugs, priceFor } from "./catalog.mjs";

const orders = () => store("orders");
const delivery = () => store("delivery");
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export const orderToken = (ctx, ref) => hmac(ctx.cfg.secret, `ord:${ref}`);
export const getOrder = (ref) => getJSON(orders(), `o/${String(ref || "").replace(/[^A-Za-z0-9-]/g, "")}`);

export async function salesEnabled(ctx) {
  const s = await loadSettings();
  return ctx.cfg.secretOk && cp.isConfigured(ctx.cfg) && s.sales_enabled;
}

export async function authorizeOrder(ctx, ref, token, isAdmin) {
  const order = await getOrder(ref);
  if (!order) throw new HttpError(404, "Commande introuvable.");
  if (isAdmin || (token && safeEq(orderToken(ctx, order.ref), String(token)))) return order;
  throw new HttpError(403, "Accès refusé à cette commande.");
}

/* ---------- création de commande et démarrage du paiement ---------- */
export async function createCheckout(ctx, { slug, name, email, phone }) {
  if (!(await salesEnabled(ctx))) throw new HttpError(503, "Les ventes en ligne ne sont pas encore ouvertes. Commande par WhatsApp en attendant.");
  name = String(name || "").trim(); email = String(email || "").trim().toLowerCase(); phone = String(phone || "").trim();
  if (name.length < 2 || name.length > 100) throw new HttpError(400, "Indique ton nom (2 à 100 caractères).");
  if (!EMAIL_RE.test(email) || email.length > 160) throw new HttpError(400, "Adresse e-mail invalide.");
  if (phone && !/^[0-9+\s().-]{6,20}$/.test(phone)) throw new HttpError(400, "Numéro de téléphone invalide.");

  const [products, pdfs] = await Promise.all([loadProducts(), pdfSlugs()]);
  const product = products.find((p) => p.slug === String(slug || ""));
  if (!product || product.status !== "published" || !pdfs.has(product.slug)) throw new HttpError(404, "Ce livre n'est pas disponible à la vente.");

  const price = priceFor(product, ctx.now());
  if (!Number.isInteger(price.amount) || price.amount % 5 !== 0) throw new HttpError(500, "Prix invalide : un montant multiple de 5 est exigé par le prestataire.");

  const ymd = ctx.now().toISOString().slice(0, 10).replace(/-/g, "");
  const transId = `JB${Date.now().toString(36).toUpperCase()}${rnd(6)}`;
  let order = null;
  for (let i = 0; i < 5 && !order; i++) {
    const cand = {
      ref: `JB-${ymd}-${rnd(5)}`, slug: product.slug, title: product.title, name, email, phone: phone || null,
      listPrice: price.list, amount: price.amount, currency: "XOF", transId, createdAt: ctx.now().toISOString(),
    };
    const r = await orders().set(`o/${cand.ref}`, JSON.stringify(cand), { onlyIfNew: true });
    if (r.modified) order = cand;
  }
  if (!order) throw new HttpError(500, "Impossible de créer la commande. Réessaie.");
  await putJSON(orders(), `t/${transId}`, { ref: order.ref });

  const token = orderToken(ctx, order.ref);
  const r = await cp.initPayment(ctx.cfg, {
    transactionId: transId, amount: price.amount, currency: "XOF", description: product.title.slice(0, 100),
    notifyUrl: `${ctx.cfg.baseUrl}/api/payments/cinetpay/notify`,
    returnUrl: `${ctx.cfg.baseUrl}/commande/${order.ref}/${token}`, metadata: order.ref,
  });
  if (!r.ok) {
    await putJSON(orders(), `failed/${order.ref}`, { at: ctx.now().toISOString(), reason: "init_failed", detail: r.error });
    throw new HttpError(502, "Le service de paiement est indisponible. Réessaie dans un instant.");
  }
  await putJSON(orders(), `init/${order.ref}`, { paymentUrl: r.paymentUrl });
  return { ref: order.ref, accessToken: token, paymentUrl: r.paymentUrl };
}

/* ---------- vérification indépendante ---------- */
export async function verifyOrder(ctx, order) {
  if (await getJSON(orders(), `paid/${order.ref}`)) return { status: "paid" };
  await putJSON(orders(), `chk/${order.ref}`, { at: Date.now() });

  let res;
  try { res = await cp.checkPayment(ctx.cfg, order.transId); } catch (_) { return { status: "error" }; }
  const d = res && res.data;
  if (!res || !d) return { status: "pending" };

  if (String(res.code) === "00" && d.status === "ACCEPTED") {
    const amountOk = Number(d.amount) === order.amount;
    const currencyOk = d.currency === order.currency;
    if (!amountOk || !currencyOk) {
      await putJSON(orders(), `mismatch/${order.ref}`, { at: ctx.now().toISOString(), amount: d.amount, currency: d.currency });
      return { status: "mismatch" };
    }
    await putJSON(orders(), `paid/${order.ref}`, {
      paidAt: ctx.now().toISOString(), amount: Number(d.amount), currency: d.currency,
      operatorId: d.operator_id || null, paymentMethod: d.payment_method || null, transId: order.transId,
    }, { onlyIfNew: true }); // première confirmation gagnante ; les notifications répétées ne changent rien
    return { status: "paid" };
  }
  if (d.status === "REFUSED") {
    await putJSON(orders(), `failed/${order.ref}`, { at: ctx.now().toISOString(), reason: "refused" });
    return { status: "failed" };
  }
  return { status: "pending" }; // en attente du client, ou statut inconnu : on ne livre rien
}

export async function handleNotification(ctx, form, headerToken) {
  const transId = String((form && form.cpm_trans_id) || "");
  if (!transId) return { status: "ignored" };
  if (form.cpm_site_id && ctx.cfg.cinetpay.siteId && String(form.cpm_site_id) !== ctx.cfg.cinetpay.siteId) return { status: "ignored" };
  if (ctx.cfg.cinetpay.secretKey && headerToken && !cp.verifyHmac(ctx.cfg.cinetpay.secretKey, form, headerToken)) throw new HttpError(401, "Jeton invalide.");
  // Ce n'est PAS la notification qui décide : l'API de vérification tranche.
  const ref = await getJSON(orders(), `t/${transId.replace(/[^A-Za-z0-9]/g, "")}`);
  if (!ref) return { status: "ignored" };
  const order = await getOrder(ref.ref);
  return order ? verifyOrder(ctx, order) : { status: "ignored" };
}

/* ---------- livraison sécurisée ---------- */
const hours = (ctx) => ctx.cfg.downloadHours * 3600e3;
const currentEpoch = (ref) => countKeys(delivery(), `rn/${ref}`);

async function epochExpiry(ctx, ref, epoch, paid) {
  if (epoch === 0) return Date.parse(paid.paidAt) + hours(ctx);
  const rn = await getJSON(delivery(), `rn/${ref}/${epoch}`);
  return rn ? Number(rn.exp) : 0;
}
const mac = (ctx, ref, epoch, exp) => hmac(ctx.cfg.secret, `dl:${ref}:${epoch}:${exp}`).slice(0, 40);
const linkFor = (ctx, ref, epoch, exp) => `${ctx.cfg.baseUrl}/download/${ref}.${epoch}.${mac(ctx, ref, epoch, exp)}`;

async function activeDownload(ctx, order, paid) {
  const epoch = await currentEpoch(order.ref);
  const exp = await epochExpiry(ctx, order.ref, epoch, paid);
  const used = await countKeys(delivery(), `dl/${order.ref}/${epoch}`);
  const remaining = ctx.cfg.downloadMax - used;
  if (exp > ctx.now().getTime() && remaining > 0) return { url: linkFor(ctx, order.ref, epoch, exp), expiresAt: new Date(exp).toISOString(), remaining };
  return null;
}

export async function renewLink(ctx, order) {
  const paid = await getJSON(orders(), `paid/${order.ref}`);
  if (!paid) throw new HttpError(409, "Le paiement de cette commande n'est pas confirmé.");
  const n = await claimSlot(delivery(), `rn/${order.ref}`, ctx.cfg.renewMax, { at: ctx.now().toISOString(), exp: ctx.now().getTime() + hours(ctx) });
  if (!n) throw new HttpError(429, "Nombre de renouvellements atteint. Contacte-nous sur WhatsApp.");
  return activeDownload(ctx, order, paid);
}

export async function consumeDownload(ctx, tokenStr) {
  const [ref, epochStr, tag] = String(tokenStr || "").split(".");
  const epoch = Number(epochStr);
  const order = Number.isInteger(epoch) && epoch >= 0 ? await getOrder(ref) : null;
  const paid = order ? await getJSON(orders(), `paid/${order.ref}`) : null;
  if (!order || !tag) throw new HttpError(404, "Lien invalide.");
  if (!paid) throw new HttpError(403, "Paiement non confirmé.");
  if (epoch !== (await currentEpoch(order.ref))) throw new HttpError(410, "Ce lien n'est plus valable. Demande un nouveau lien.");
  const exp = await epochExpiry(ctx, order.ref, epoch, paid);
  if (!exp || !safeEq(mac(ctx, order.ref, epoch, exp), tag)) throw new HttpError(404, "Lien invalide.");
  if (exp <= ctx.now().getTime()) throw new HttpError(410, "Ce lien a expiré. Demande un nouveau lien.");
  const n = await claimSlot(delivery(), `dl/${order.ref}/${epoch}`, ctx.cfg.downloadMax);
  if (!n) throw new HttpError(410, "Ce lien a atteint sa limite de téléchargements. Demande un nouveau lien.");
  const body = await store("pdf").get(order.slug, { type: "stream" });
  if (!body) throw new HttpError(404, "Fichier indisponible. Contacte-nous sur WhatsApp.");
  return { body, filename: `${order.slug}.pdf` };
}

/* ---------- vue d'une commande ---------- */
export async function statusOf(order) {
  if (await getJSON(orders(), `paid/${order.ref}`)) return "paid";
  if (await getJSON(orders(), `failed/${order.ref}`)) return "failed";
  return "pending";
}

export async function orderView(ctx, order, { recheck }) {
  let status = await statusOf(order);
  if (status === "pending" && recheck) {
    const chk = await getJSON(orders(), `chk/${order.ref}`);
    if (!chk || Date.now() - chk.at > 4000) { await verifyOrder(ctx, order); status = await statusOf(order); }
  }
  const paid = status === "paid" ? await getJSON(orders(), `paid/${order.ref}`) : null;
  const dl = paid ? await activeDownload(ctx, order, paid) : null;
  const epoch = paid ? await currentEpoch(order.ref) : 0;
  return {
    ref: order.ref, status, title: order.title, slug: order.slug, amount: order.amount, currency: order.currency,
    createdAt: order.createdAt, paidAt: paid ? paid.paidAt : null,
    download: dl, canRenew: Boolean(paid) && !dl && epoch < ctx.cfg.renewMax, hasReceipt: Boolean(paid),
  };
}

export const paymentOf = (ref) => getJSON(orders(), `paid/${ref}`);
export const ordersStore = orders;
