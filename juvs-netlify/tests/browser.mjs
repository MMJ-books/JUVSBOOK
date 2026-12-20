// Parcours réel dans Chromium : boutique → paiement simulé → téléchargement → administration.
// Lancer : NODE_PATH=$(npm root -g) node tests/browser.mjs   (nécessite Playwright, non inclus dans « npm test »)
import { createRequire } from "node:module";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { startDev } from "./devserver.mjs";
const { chromium } = createRequire(import.meta.url)("playwright");

const OUT = process.env.SHOTS || "/tmp/jb-shots"; fs.mkdirSync(OUT, { recursive: true });
const ok = (c, m) => { console.log((c ? "✔ " : "✘ ") + m); if (!c) process.exitCode = 1; };
const PDF = (t) => Buffer.concat([Buffer.from("%PDF-1.4\n% " + t + "\n"), Buffer.alloc(4000, 0x42), Buffer.from("\n%%EOF\n")]);

// faux CinetPay (formats de la documentation ; l'état « en attente » est propre au test)
const cp = { inits: [], accepted: new Set() };
const cpSrv = http.createServer((req, res) => { let raw = ""; req.on("data", (c) => (raw += c)); req.on("end", () => {
  const b = raw ? JSON.parse(raw) : {}; const out = (o) => { res.setHeader("content-type", "application/json"); res.end(JSON.stringify(o)); };
  if (req.url === "/v2/payment") { cp.inits.push(b); return out({ code: "201", message: "CREATED", data: { payment_url: "https://checkout.mock/pay/" + b.transaction_id, payment_token: "t" } }); }
  if (cp.accepted.has(b.transaction_id)) { const i = cp.inits.find((x) => x.transaction_id === b.transaction_id); return out({ code: "00", message: "SUCCES", data: { amount: String(i.amount), currency: "XOF", status: "ACCEPTED", payment_method: "MOBILE_MONEY", operator_id: "OP-1" } }); }
  out({ code: "662", message: "WAITING_CUSTOMER_PAYMENT", data: { status: "PENDING" } });
}); });
await new Promise((r) => cpSrv.listen(0, "127.0.0.1", r));

const dev = await startDev();
Object.assign(process.env, { APP_SECRET: "s".repeat(48), BASE_URL: dev.base, ADMIN_EMAIL: "admin@juvs.test", ADMIN_PASSWORD: "MotDePasse-Admin-123",
  CINETPAY_APIKEY: "k", CINETPAY_SITE_ID: "SITE1", CINETPAY_SECRET_KEY: "sk", CINETPAY_BASE_URL: `http://127.0.0.1:${cpSrv.address().port}/v2`, DOWNLOAD_MAX: "3" });

// préparation par l'API : promo valide, PDF importé, livre publié
const H = { "x-requested-with": "juvsbooks", "content-type": "application/json" };
const lg = await fetch(dev.base + "/api/admin/login", { method: "POST", headers: H, body: JSON.stringify({ email: "admin@juvs.test", password: "MotDePasse-Admin-123" }) });
const cookie = lg.headers.get("set-cookie").split(";")[0];
const A = (m, p, body, raw) => fetch(dev.base + p, { method: m, headers: { ...H, cookie, ...(raw ? { "content-type": "application/octet-stream" } : {}) }, body: raw || (body ? JSON.stringify(body) : undefined) });
const day = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
const SLUG = "du-premier-poussin-au-premier-million", bookPdf = PDF("livre");
await A("PUT", `/api/admin/products/${SLUG}`, { promo: { price: 3500, start: day(-1), end: day(30), active: true } });
await A("POST", `/api/admin/products/${SLUG}/pdf?upload=abcdefgh1234&i=1`, null, bookPdf);
await A("POST", `/api/admin/products/${SLUG}/pdf-finish?upload=abcdefgh1234&n=1`, {});
await A("POST", `/api/admin/products/${SLUG}/status`, { status: "published" });

const browser = await chromium.launch(); const errors = [];
const watch = (p) => { p.on("pageerror", (e) => errors.push("pageerror: " + e.message)); p.on("console", (m) => { if (m.type() === "error" && !/fonts\.g|ERR_|Failed to load resource/.test(m.text())) errors.push("console: " + m.text()); }); };
const ctxOpts = (extra) => ({ extraHTTPHeaders: {}, ...extra });
const route = (p) => p.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());

/* ===== boutique ===== */
const ctx = await browser.newContext(ctxOpts({ viewport: { width: 1200, height: 900 }, acceptDownloads: true }));
const p = await ctx.newPage(); watch(p); await route(p);
await p.route("https://checkout.mock/**", (r) => r.fulfill({ status: 200, contentType: "text/html", body: "<h1>Page de paiement simulée</h1>" }));
await p.goto(dev.base + "/"); await p.waitForSelector(".hero");
ok((await p.locator("h1").innerText()) === "Transforme ta vie.", "accueil affiché depuis l'API");
await p.goto(dev.base + "/#catalogue"); await p.waitForSelector(".grid .card");
ok((await p.locator(".grid .card").count()) === 8, "catalogue : 8 livres");
await p.fill("#q", "poussin"); await p.waitForTimeout(300);
ok((await p.locator(".grid .card").count()) === 1, "recherche « poussin » : 1 livre");
await p.click(".grid .card h3 a"); await p.waitForSelector(".buybox");
const bb = await p.locator(".buybox").innerText();
ok(bb.includes("3 500 FCFA") && bb.includes("5 000 FCFA") && bb.includes("30 %"), "fiche livre : prix promo, prix barré, 30 % calculé");
await p.waitForTimeout(700); await p.screenshot({ path: `${OUT}/01-livre.png` });
await p.click("text=Acheter ce livre"); await p.waitForSelector("#payform");
await p.fill("#f-name", "Moussa Ouédraogo"); await p.fill("#f-email", "moussa@example.com"); await p.fill("#f-phone", "+226 70 00 00 00");
await Promise.all([p.waitForURL("https://checkout.mock/**"), p.click("#paybtn")]);
ok(p.url().startsWith("https://checkout.mock/pay/"), "redirigé vers la page de paiement du prestataire");
ok(cp.inits[0].amount === 3500, "montant envoyé à CinetPay : 3 500 (prix du serveur)");
const ret = new URL(cp.inits[0].return_url);
await p.goto(dev.base + ret.pathname); await p.waitForSelector("#conf .alert");
ok(/attendons la confirmation/.test(await p.locator("#conf").innerText()), "retour sans paiement confirmé : message d'attente");
ok((await p.locator("a:has-text('Télécharger mon livre')").count()) === 0, "aucun lien avant confirmation");
ok(!p.url().includes("/commande/"), "le jeton est retiré de l'adresse");
cp.accepted.add(cp.inits[0].transaction_id);
await fetch(dev.base + "/api/payments/cinetpay/notify", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: `cpm_site_id=SITE1&cpm_trans_id=${cp.inits[0].transaction_id}` });
await p.click("#again"); await p.waitForSelector("a:has-text('Télécharger mon livre')");
ok(true, "après confirmation : bouton de téléchargement");
await p.waitForTimeout(700); await p.screenshot({ path: `${OUT}/02-confirmation.png` });
const [dl] = await Promise.all([p.waitForEvent("download"), p.click("a:has-text('Télécharger mon livre')")]);
await dl.saveAs(path.join(OUT, "livre.pdf")); ok(fs.readFileSync(path.join(OUT, "livre.pdf")).equals(bookPdf), "PDF téléchargé identique à l'original");
const [rc] = await Promise.all([p.waitForEvent("download"), p.click("a:has-text('Télécharger mon reçu')")]);
await rc.saveAs(path.join(OUT, "recu.pdf")); ok(fs.readFileSync(path.join(OUT, "recu.pdf")).toString("latin1", 0, 5) === "%PDF-", "reçu PDF téléchargé");
await p.goto(dev.base + "/#espace-client"); await p.waitForSelector(".orders li");
ok((await p.locator(".orders li").innerText()).includes("Payée"), "« Mes commandes » retrouve la commande payée");
await p.screenshot({ path: `${OUT}/03-commandes.png` });

const m = await browser.newContext({ viewport: { width: 400, height: 800 } }); const mp = await m.newPage(); watch(mp); await route(mp);
for (const h of ["#accueil", "#catalogue", "#livre-" + SLUG, "#faq", "#contact", "#paiement-" + SLUG, "#espace-client"]) {
  await mp.goto(dev.base + "/" + h); await mp.waitForTimeout(350);
  const sw = await mp.evaluate(() => document.documentElement.scrollWidth); ok(sw <= 400, `mobile ${h.slice(0, 20)} sans défilement horizontal (${sw}px)`);
}
await mp.goto(dev.base + "/#catalogue"); await mp.waitForSelector(".grid .card"); await mp.waitForTimeout(700); await mp.screenshot({ path: `${OUT}/04-mobile.png` });

/* ===== administration ===== */
const a = await browser.newContext({ viewport: { width: 1300, height: 900 } }); const ap = await a.newPage(); watch(ap); await route(ap);
await ap.goto(dev.base + "/admin"); await ap.waitForSelector("#lf");
await ap.fill("#le", "admin@juvs.test"); await ap.fill("#lp", "faux-mot-de-passe-xyz"); await ap.click("#lf button");
await ap.waitForSelector(".alert.err"); ok(true, "admin : mauvais mot de passe refusé");
await ap.fill("#le", "admin@juvs.test"); await ap.fill("#lp", "MotDePasse-Admin-123"); await ap.click("#lf button");
await ap.waitForSelector(".tiles"); ok((await ap.locator("main").innerText()).includes("3 500 FCFA"), "tableau de bord : chiffre d'affaires = paiement vérifié");
await ap.screenshot({ path: `${OUT}/05-admin.png` });
await ap.click("button[data-view=books]"); await ap.waitForSelector("tr[data-edit]");
ok((await ap.locator("tr[data-edit]").count()) === 8, "admin : 8 livres listés");
await ap.locator("tr[data-edit]", { hasText: "Djandjou fantôme" }).click(); await ap.waitForSelector("#bookform");
await ap.selectOption("select[name=status]", "published"); await ap.click("#bookform button[type=submit]");
await ap.waitForSelector(".toast:has-text('PDF')"); ok(true, "admin : publication refusée sans PDF");
const f = path.join(OUT, "djandjou.pdf"); fs.writeFileSync(f, PDF("djandjou"));
await ap.setInputFiles("#pdffile", f); await ap.click("button[data-act=pdf]");
await ap.waitForSelector(".toast:has-text('PDF importé')"); ok(true, "admin : PDF importé depuis l'interface");
await ap.waitForSelector(".flag.ok:has-text('PDF importé')");
await ap.selectOption("select[name=status]", "published"); await ap.click("#bookform button[type=submit]");
await ap.waitForSelector(".toast:has-text('enregistré')");
const cat = await (await fetch(dev.base + "/api/catalog")).json();
ok(cat.products.find((x) => x.slug === "djandjou-fantome").available === true, "admin : après import du PDF, le livre devient vendable");
await ap.screenshot({ path: `${OUT}/06-admin-livre.png` });
await ap.click("button[data-view=orders]"); await ap.waitForSelector("tr[data-order]"); await ap.locator("tr[data-order]").first().click();
await ap.waitForSelector("#odetail .panel2"); ok((await ap.locator("#odetail").innerText()).includes("Paiement vérifié"), "admin : détail de commande avec paiement vérifié");
for (const v of ["settings", "audit"]) { await ap.click(`button[data-view=${v}]`); await ap.waitForSelector("main h1"); }
ok((await ap.locator("main").innerText()).includes("product.pdf"), "admin : journal d'audit rempli");
const anon = await (await browser.newContext()).newPage(); watch(anon); await route(anon);
await anon.goto(dev.base + "/admin"); await anon.waitForSelector("#lf");
const prod = await anon.evaluate(async () => (await fetch("/api/admin/products", { headers: { "x-requested-with": "juvsbooks" } })).status);
ok(prod === 401, "un visiteur sans connexion ne peut pas lire l'administration");
ok(errors.length === 0, "aucune erreur JavaScript ni violation de sécurité : " + (errors.length ? JSON.stringify(errors.slice(0, 4)) : "0 erreur"));
await browser.close(); await dev.stop(); cpSrv.close();
