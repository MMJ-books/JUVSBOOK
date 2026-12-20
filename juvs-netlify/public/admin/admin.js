/* Administration JUV'S BOOKS. Toutes les autorisations sont contrôlées par le serveur : cette interface ne fait que les utiliser. */
(function () {
  "use strict";
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const fcfa = (n) => Number(n || 0).toLocaleString("fr-FR").replace(/[\u202f\u00a0]/g, " ") + " FCFA";
  const when = (iso) => (iso ? new Date(iso).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short", timeZone: "UTC" }) : "");
  async function api(method, url, body, raw) {
    const opt = { method, headers: { "x-requested-with": "juvsbooks" } };
    if (raw) { opt.headers["content-type"] = "application/octet-stream"; opt.body = raw; }
    else if (body !== undefined) { opt.headers["content-type"] = "application/json"; opt.body = JSON.stringify(body); }
    try {
      const res = await fetch(url, opt);
      let data = null; try { data = await res.json(); } catch (_) { /* non JSON */ }
      return { ok: res.ok, status: res.status, data };
    } catch (_) { return { ok: false, status: 0, data: { error: "Connexion impossible." } }; }
  }
  const toast = (msg, bad) => {
    const t = document.createElement("div"); t.className = "toast"; t.textContent = msg; t.setAttribute("role", "status");
    if (bad) t.style.background = "#c0392b";
    document.body.appendChild(t); setTimeout(() => t.remove(), 4200);
  };
  const say = (r, ok) => toast(r.ok ? ok : (r.data && r.data.error) || "Erreur", !r.ok);

  let ME = null, view = "dash", editing = null, CATS = [], MAXPDF = 18;
  const VIEWS = [["dash", "Tableau de bord"], ["books", "Livres"], ["orders", "Commandes"], ["settings", "Paramètres"], ["audit", "Journal"]];
  const ST = { paid: "Payée", pending: "En attente", failed: "Échouée" };
  const BOOKST = { draft: "Brouillon", soon: "Bientôt disponible", published: "En vente" };

  function loginScreen(msg) {
    $("#root").innerHTML = `<div class="login"><h1 style="font-size:1.6rem;margin-bottom:6px">Administration</h1><p class="sub">JUV'S BOOKS · accès réservé</p>
      ${msg ? `<div class="alert err" role="alert">${esc(msg)}</div>` : ""}
      <form id="lf" class="form"><div class="field"><label for="le">E-mail</label><input id="le" name="email" type="email" autocomplete="username" required></div>
      <div class="field"><label for="lp">Mot de passe</label><input id="lp" name="password" type="password" autocomplete="current-password" required></div>
      <button class="btn block" type="submit">Se connecter</button></form></div>`;
  }
  function shell() {
    $("#root").innerHTML = `<div class="shell"><aside><div class="brand">JUV'S BOOKS<br><span class="muted" style="font-size:.74rem;font-family:var(--body);font-weight:500">Administration</span></div>
      ${VIEWS.map(([k, t]) => `<button type="button" data-view="${k}"${k === view ? ' aria-current="page"' : ""}>${t}</button>`).join("")}
      <div class="sp"></div><button type="button" data-go="/">Voir la boutique</button><button type="button" id="lo">Déconnexion</button></aside><main id="main"></main></div>`;
    render();
  }
  const main = (html) => { $("#main").innerHTML = html; };
  const loading = () => main(`<p class="muted"><span class="spin"></span>Chargement…</p>`);

  async function render() {
    document.querySelectorAll("aside [data-view]").forEach((b) => (b.getAttribute("data-view") === view ? b.setAttribute("aria-current", "page") : b.removeAttribute("aria-current")));
    loading();
    if (view === "dash") return dash();
    if (view === "books") return editing ? editor(editing) : books();
    if (view === "orders") return orders();
    if (view === "settings") return settings();
    if (view === "audit") return audit();
  }

  async function dash() {
    const r = await api("GET", "/api/admin/dashboard"); if (!r.ok) return main(`<div class="alert err">${esc(r.data && r.data.error)}</div>`);
    const d = r.data;
    main(`<h1>Tableau de bord</h1><p class="sub">Chiffres issus uniquement de paiements vérifiés auprès de CinetPay.</p>
      <div class="tiles"><div class="tile"><b>${fcfa(d.revenue)}</b><span>Chiffre d'affaires</span></div><div class="tile"><b>${d.paid}</b><span>Commandes payées</span></div>
      <div class="tile"><b>${d.orders - d.paid}</b><span>Commandes non payées</span></div><div class="tile"><b>${d.published} / ${d.books}</b><span>Livres en vente</span></div></div>
      <h2>État des ventes en ligne</h2><div class="panel2">
      <p>Clés CinetPay : <span class="flag ${d.cinetpay ? "ok" : "no"}">${d.cinetpay ? "configurées" : "manquantes"}</span> · Clé secrète (jeton HMAC) : <span class="flag ${d.secretKey ? "ok" : "no"}">${d.secretKey ? "configurée" : "absente"}</span><br>
      Ventes : <span class="flag ${d.salesOpen ? "ok" : "no"}">${d.salesOpen ? "OUVERTES" : "FERMÉES"}</span></p>
      ${d.salesOpen ? "" : `<p class="muted" style="margin:0">Les ventes restent fermées tant que les clés CinetPay ne sont pas ajoutées dans Netlify et que l'interrupteur n'est pas activé dans Paramètres.</p>`}</div>`);
  }

  async function books() {
    const r = await api("GET", "/api/admin/products"); if (!r.ok) return main(`<div class="alert err">${esc(r.data && r.data.error)}</div>`);
    CATS = r.data.categories; MAXPDF = r.data.maxPdfMb; window.__P = r.data.products;
    main(`<h1>Livres</h1><p class="sub">Un livre ne peut être mis en vente qu'avec son vrai PDF.</p>
      <div class="tblw"><table class="tbl"><thead><tr><th>Livre</th><th>Statut</th><th>PDF</th><th class="num">Prix</th><th>Promo</th></tr></thead><tbody>
      ${r.data.products.map((p) => `<tr class="clk" data-edit="${esc(p.slug)}"><td><strong>${esc(p.title)}</strong></td><td>${BOOKST[p.status]}</td>
        <td><span class="flag ${p.hasPdf ? "ok" : "no"}">${p.hasPdf ? "importé" : "manquant"}</span></td><td class="num">${fcfa(p.price)}</td>
        <td>${p.promo ? `${fcfa(p.promo.price)}<br><span class="muted" style="font-size:.78rem">jusqu'au ${esc(p.promo.end)}${p.promo.active === false ? " (désactivée)" : ""}</span>` : "—"}</td></tr>`).join("")}</tbody></table></div>
      <h2>Ajouter un livre</h2><form class="panel2 grid2" id="newbook"><div class="field wide"><label>Titre</label><input name="title" required minlength="2" maxlength="160"></div>
      <div class="field"><label>Catégorie</label><select name="category">${CATS.map((c) => `<option value="${esc(c.slug)}">${esc(c.name)}</option>`).join("")}</select></div>
      <div class="field"><label>Prix normal (FCFA, multiple de 5)</label><input name="price" type="number" min="5" step="5" required></div>
      <div class="wide"><button class="btn" type="submit">Créer le brouillon</button></div></form>`);
  }

  function editor(slug) {
    const p = (window.__P || []).find((x) => x.slug === slug); if (!p) { editing = null; return books(); }
    const pr = p.promo || { price: "", start: "", end: "", active: true };
    main(`<p><button class="btn ghost sm" data-act="back">← Retour</button></p><h1>${esc(p.title)}</h1>
      <form id="bookform" class="panel2 grid2" data-slug="${esc(p.slug)}">
      <div class="field wide"><label>Titre</label><input name="title" value="${esc(p.title)}" maxlength="160" required></div>
      <div class="field wide"><label>Sous-titre</label><input name="subtitle" value="${esc(p.subtitle)}" maxlength="200"></div>
      <div class="field wide"><label>Description</label><textarea name="description" rows="5" maxlength="4000">${esc(p.description)}</textarea></div>
      <div class="field"><label>Catégorie</label><select name="category">${CATS.map((c) => `<option value="${esc(c.slug)}"${c.slug === p.category ? " selected" : ""}>${esc(c.name)}</option>`).join("")}</select></div>
      <div class="field"><label>Prix normal (FCFA)</label><input name="price" type="number" min="5" step="5" value="${esc(p.price)}" required></div>
      <div class="field"><label>Prix promo (FCFA, vide = aucune)</label><input name="promo_price" type="number" min="5" step="5" value="${esc(pr.price)}"></div>
      <div class="field"><label>Promo : début</label><input name="promo_start" type="date" value="${esc(pr.start)}"></div>
      <div class="field"><label>Promo : fin</label><input name="promo_end" type="date" value="${esc(pr.end)}"></div>
      <div class="field"><label><input name="promo_active" type="checkbox"${pr.active !== false ? " checked" : ""}> Promotion active</label></div>
      <div class="field"><label>Statut</label><select name="status"><option value="draft"${p.status === "draft" ? " selected" : ""}>Brouillon (invisible)</option><option value="soon"${p.status === "soon" ? " selected" : ""}>Bientôt disponible</option><option value="published"${p.status === "published" ? " selected" : ""}>En vente</option></select></div>
      <div class="wide"><button class="btn" type="submit">Enregistrer</button></div></form>
      <div class="panel2"><h2 style="margin-top:0">Fichier PDF</h2><p>État : <span class="flag ${p.hasPdf ? "ok" : "no"}">${p.hasPdf ? "PDF importé" : "aucun PDF"}</span> · maximum ${MAXPDF} Mo.</p>
        <input type="file" id="pdffile" accept="application/pdf"> <button class="btn sm" type="button" data-act="pdf" data-slug="${esc(p.slug)}">Importer ce PDF</button>
        <p id="pdfprog" class="muted" aria-live="polite" style="margin:8px 0 0"></p></div>
      <div class="panel2"><h2 style="margin-top:0">Couverture</h2><p class="muted">PNG, JPEG ou WebP, 3 Mo maximum. Sans image, une couverture est générée.</p>
        <input type="file" id="coverfile" accept="image/png,image/jpeg,image/webp"> <button class="btn sm ghost" type="button" data-act="cover" data-slug="${esc(p.slug)}">Importer la couverture</button></div>`);
  }

  async function uploadPdf(slug) {
    const f = $("#pdffile").files[0], prog = $("#pdfprog"); if (!f) return toast("Choisis d'abord un fichier PDF.", true);
    if (f.size > MAXPDF * 1024 * 1024) return toast(`PDF trop lourd (maximum ${MAXPDF} Mo).`, true);
    const CH = 2.5 * 1024 * 1024, n = Math.ceil(f.size / CH);
    const id = Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, "0")).join("");
    for (let i = 1; i <= n; i++) {
      prog.textContent = `Envoi… ${i} / ${n}`;
      const r = await api("POST", `/api/admin/products/${slug}/pdf?upload=${id}&i=${i}`, undefined, f.slice((i - 1) * CH, i * CH));
      if (!r.ok) { prog.textContent = ""; return say(r, ""); }
    }
    prog.textContent = "Vérification du PDF…";
    const r = await api("POST", `/api/admin/products/${slug}/pdf-finish?upload=${id}&n=${n}`, {});
    prog.textContent = ""; say(r, "PDF importé.");
    if (r.ok) { const l = await api("GET", "/api/admin/products"); if (l.ok) window.__P = l.data.products; editor(slug); }
  }

  async function orders() {
    const r = await api("GET", "/api/admin/orders"); if (!r.ok) return main(`<div class="alert err">${esc(r.data && r.data.error)}</div>`);
    main(`<h1>Commandes</h1><p class="sub">Les plus récentes d'abord. « Payée » = confirmée par CinetPay (montant et devise vérifiés).</p>
      <div class="tblw"><table class="tbl"><thead><tr><th>Référence</th><th>Client</th><th>Livre</th><th class="num">Montant</th><th>Statut</th><th>Date (UTC)</th></tr></thead><tbody>
      ${r.data.orders.length ? r.data.orders.map((o) => `<tr class="clk" data-order="${esc(o.ref)}"><td><code class="k">${esc(o.ref)}</code></td><td>${esc(o.name)}<br><span class="muted" style="font-size:.78rem">${esc(o.email)}</span></td><td>${esc(o.title)}</td><td class="num">${fcfa(o.amount)}</td><td><span class="st ${esc(o.status)}">${ST[o.status]}</span></td><td>${when(o.createdAt)}</td></tr>`).join("") : `<tr><td colspan="6" class="muted">Aucune commande pour l'instant.</td></tr>`}</tbody></table></div><div id="odetail"></div>`);
  }
  async function orderDetail(ref) {
    const r = await api("GET", `/api/admin/orders/${encodeURIComponent(ref)}`); if (!r.ok) return say(r, "");
    const { order: o, paid, failed, mismatch, status } = r.data;
    $("#odetail").innerHTML = `<div class="panel2"><h2 style="margin-top:0">${esc(o.ref)} · <span class="st ${esc(status)}">${ST[status]}</span></h2>
      <p>${esc(o.name)} · ${esc(o.email)}${o.phone ? " · " + esc(o.phone) : ""}<br>${esc(o.title)} — ${fcfa(o.amount)} (prix normal ${fcfa(o.listPrice)})<br>Transaction CinetPay : <code class="k">${esc(o.transId)}</code></p>
      ${paid ? `<p>Paiement vérifié le ${when(paid.paidAt)} UTC · ${fcfa(paid.amount)} ${esc(paid.currency)} · ${esc(paid.paymentMethod || "")} · opérateur ${esc(paid.operatorId || "—")}</p>` : ""}
      ${mismatch ? `<div class="alert err">⚠ Montant ou devise différents de la commande (reçu ${esc(mismatch.amount)} ${esc(mismatch.currency)}). Rien n'a été livré.</div>` : ""}
      ${failed ? `<p class="muted">Paiement refusé ou impossible à démarrer (${esc(failed.reason)}).</p>` : ""}
      ${status !== "paid" ? `<button class="btn sm" data-act="recheck" data-ref="${esc(o.ref)}">Revérifier auprès de CinetPay</button>` : ""}</div>`;
  }

  async function settings() {
    const r = await api("GET", "/api/admin/settings"); if (!r.ok) return main(`<div class="alert err">${esc(r.data && r.data.error)}</div>`);
    const s = r.data;
    main(`<h1>Paramètres</h1><p class="sub">Les clés CinetPay se règlent dans Netlify (Site configuration → Environment variables), jamais ici.</p>
      <div class="panel2"><h2 style="margin-top:0">Ventes en ligne</h2><label><input type="checkbox" id="sales"${s.sales_enabled ? " checked" : ""}> Ventes activées</label>
      <p class="muted">Même activées, elles restent fermées tant que les clés CinetPay (${s.cinetpay ? "présentes" : "absentes"}) ne sont pas configurées.</p>
      <button class="btn sm" data-act="savesales">Enregistrer</button></div>
      <div class="panel2"><h2 style="margin-top:0">Adresses à donner à CinetPay</h2><p>URL de notification : <code class="k">${esc(s.notifyUrl)}</code><br>Adresse du site : <code class="k">${esc(s.baseUrl)}</code></p></div>`);
  }
  async function audit() {
    const r = await api("GET", "/api/admin/audit"); if (!r.ok) return main(`<div class="alert err">${esc(r.data && r.data.error)}</div>`);
    main(`<h1>Journal</h1><p class="sub">Actions sensibles de l'administration.</p><div class="tblw"><table class="tbl"><thead><tr><th>Date (UTC)</th><th>Action</th><th>Cible</th><th>Détail</th></tr></thead><tbody>
      ${r.data.entries.map((e) => `<tr><td>${when(e.at)}</td><td>${esc(e.action)}</td><td>${esc(e.target || "")}</td><td>${esc(e.detail ? JSON.stringify(e.detail) : "")}</td></tr>`).join("")}</tbody></table></div>`);
  }

  document.addEventListener("click", async (e) => {
    const t = e.target.closest("[data-view],[data-edit],[data-order],[data-act],[data-go],#lo"); if (!t) return;
    if (t.id === "lo") { await api("POST", "/api/admin/logout", {}); ME = null; return loginScreen(); }
    if (t.dataset.go) { location.href = t.dataset.go; return; }
    if (t.dataset.view) { view = t.dataset.view; editing = null; return render(); }
    if (t.dataset.edit) { editing = t.dataset.edit; return render(); }
    if (t.dataset.order) return orderDetail(t.dataset.order);
    const a = t.dataset.act;
    if (a === "back") { editing = null; return render(); }
    if (a === "pdf") return uploadPdf(t.dataset.slug);
    if (a === "cover") {
      const f = $("#coverfile").files[0]; if (!f) return toast("Choisis une image.", true);
      const r = await api("POST", `/api/admin/products/${t.dataset.slug}/cover`, undefined, f); say(r, "Couverture importée."); return;
    }
    if (a === "recheck") { const r = await api("POST", `/api/admin/orders/${t.dataset.ref}/recheck`, {}); say(r, "Statut vérifié : " + (r.data && r.data.status)); orders(); return; }
    if (a === "savesales") { const r = await api("PUT", "/api/admin/settings", { sales_enabled: $("#sales").checked }); say(r, "Enregistré."); return; }
  });
  document.addEventListener("submit", async (e) => {
    e.preventDefault();
    const f = e.target;
    if (f.id === "lf") {
      const r = await api("POST", "/api/admin/login", { email: f.email.value, password: f.password.value });
      if (!r.ok) return loginScreen((r.data && r.data.error) || "Erreur.");
      ME = r.data; return shell();
    }
    if (f.id === "newbook") {
      const r = await api("POST", "/api/admin/products", { title: f.title.value, category: f.category.value, price: Number(f.price.value) });
      say(r, "Brouillon créé."); if (r.ok) { editing = r.data.product.slug; render(); } return;
    }
    if (f.id === "bookform") {
      const slug = f.dataset.slug, p = (window.__P || []).find((x) => x.slug === slug);
      const body = { title: f.title.value, subtitle: f.subtitle.value, description: f.description.value, category: f.category.value, price: Number(f.price.value),
        promo: f.promo_price.value ? { price: Number(f.promo_price.value), start: f.promo_start.value, end: f.promo_end.value, active: f.promo_active.checked } : null };
      let r = await api("PUT", `/api/admin/products/${slug}`, body);
      if (r.ok && f.status.value !== p.status) r = await api("POST", `/api/admin/products/${slug}/status`, { status: f.status.value });
      say(r, "Livre enregistré."); if (r.ok) { const l = await api("GET", "/api/admin/products"); window.__P = l.data.products; editor(slug); }
    }
  });

  (async function init() {
    const r = await api("GET", "/api/admin/me");
    if (r.ok && r.data.admin) { ME = r.data; return shell(); }
    loginScreen(r.status === 503 && r.data ? r.data.error : "");
  })();
})();
