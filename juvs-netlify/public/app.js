/* JUV'S BOOKS : boutique. Tout vient de l'API ; aucune règle de prix ni de paiement n'est décidée ici. */
(function () {
  "use strict";
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const fcfa = (n) => Number(n).toLocaleString("fr-FR").replace(/[\u202f\u00a0]/g, " ") + " FCFA";
  const dateFr = (iso) => new Date(String(iso).length === 10 ? iso + "T12:00:00" : iso).toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric" });
  const ls = {
    get(k) { try { return localStorage.getItem(k); } catch (_) { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch (_) {} },
  };
  async function api(method, url, body) {
    const opt = { method, headers: { "x-requested-with": "juvsbooks" } };
    if (body !== undefined) { opt.headers["content-type"] = "application/json"; opt.body = JSON.stringify(body); }
    try {
      const res = await fetch(url, opt);
      let data = null;
      try { data = await res.json(); } catch (_) {}
      return { ok: res.ok, status: res.status, data };
    } catch (_) { return { ok: false, status: 0, data: { error: "Connexion impossible. Vérifie ton réseau." } }; }
  }

  let DATA = null, ME = null;
  const SHOP = () => DATA.shop;
  const wa = (msg) => `https://wa.me/${SHOP().whatsappIntl}?text=${encodeURIComponent(msg)}`;
  const catBySlug = (s) => DATA.categories.find((c) => c.slug === s);

  /* ---------- couvertures ---------- */
  const ICONS = {
    spark: '<path d="M32 4l6 20 20 8-20 8-6 20-6-20-20-8 20-8z"/><path d="M52 6l2 6 6 2-6 2-2 6-2-6-6-2 6-2z" fill-opacity=".7"/>',
    ghost: '<path d="M32 6c-12 0-20 9-20 22v28l7-6 6 6 7-6 7 6 6-6 7 6V28C52 15 44 6 32 6z"/><circle cx="24" cy="28" r="4" fill="#000" fill-opacity=".7"/><circle cx="40" cy="28" r="4" fill="#000" fill-opacity=".7"/>',
    rings: '<circle cx="24" cy="32" r="16"/><circle cx="40" cy="32" r="16" fill-opacity=".6"/>',
    chick: '<circle cx="30" cy="34" r="20"/><circle cx="40" cy="22" r="11"/><path d="M50 21l10 4-10 4z" fill-opacity=".75"/><circle cx="43" cy="20" r="2" fill="#000"/><path d="M26 54v6M36 54v6" stroke="currentColor" stroke-width="3" stroke-linecap="round"/>',
    crown: '<path d="M6 20l14 14 12-22 12 22 14-14-4 32H10z"/><rect x="10" y="54" width="44" height="5" rx="2"/>',
    bulb: '<circle cx="32" cy="26" r="16"/><rect x="25" y="44" width="14" height="6" rx="2"/><rect x="27" y="52" width="10" height="5" rx="2"/>',
    cap: '<path d="M32 10L4 24l28 14 28-14z"/><path d="M14 32v14c0 4 8 8 18 8s18-4 18-8V32L32 42z" fill-opacity=".75"/>',
    steps: '<path d="M6 56V44h14V32h14V20h14V8h10v48z"/>',
  };
  const PALETTES = [
    ["#5B2A8E", "#FF9A3D", "#FFF7EC", "spark"], ["#1B1F3B", "#6C74C9", "#E8EAFF", "ghost"], ["#8A1F4F", "#FF7AA8", "#FFF0F5", "rings"],
    ["#0F4D2C", "#C9E265", "#FBFFE8", "chick"], ["#0A0A0A", "#D9A92B", "#F4D985", "crown"], ["#0B4F6C", "#5FD0E6", "#EAFBFF", "bulb"],
    ["#7A1010", "#F2B83A", "#FFF4D6", "cap"], ["#1F2937", "#94A3B8", "#F1F5F9", "steps"],
  ];
  const hash = (s) => { let h = 0; for (const c of s) h = (h * 31 + c.charCodeAt(0)) >>> 0; return h; };
  function coverHTML(p, big) {
    if (p.cover) return `<div class="cover${big ? " big" : ""}"><img src="${esc(p.cover)}" alt="Couverture de ${esc(p.title)}" loading="lazy"></div>`;
    const [a, b, ink, icon] = PALETTES[hash(p.slug) % PALETTES.length];
    return `<div class="cover${big ? " big" : ""}" style="background:linear-gradient(155deg,${a},${a} 40%,${b});color:${ink}">
      <div class="ca">Maïga Mohamed</div>
      <svg viewBox="0 0 64 64" class="ic" fill="currentColor" aria-hidden="true">${ICONS[icon]}</svg>
      <div><div class="ct">${esc(p.title)}</div>${p.subtitle ? `<div class="cs">${esc(p.subtitle)}</div>` : ""}</div></div>`;
  }
  const nowPrice = (p) => (p.promo ? p.promo.price : p.price);
  const priceHTML = (p) => `<span class="now">${fcfa(nowPrice(p))}</span>${p.promo ? `<span class="old">${fcfa(p.price)}</span><span class="badge">−${p.promo.percent} %</span>` : ""}`;
  const cardHTML = (p) => `<li class="card">
    <a class="cv" href="#livre-${esc(p.slug)}" aria-label="Voir « ${esc(p.title)} »">${coverHTML(p)}</a>
    <div class="eyebrow">${esc(p.category ? p.category.name : "")}</div>
    <h3><a href="#livre-${esc(p.slug)}">${esc(p.title)}</a></h3>
    <div class="price">${priceHTML(p)}</div>
    ${p.available ? "" : `<div class="soon">Bientôt disponible</div>`}</li>`;
  const gridHTML = (list) => (list.length ? `<ul class="grid">${list.map(cardHTML).join("")}</ul>` : "");

  /* ---------- commandes mémorisées sur cet appareil ---------- */
  const rememberOrder = (ref, token) => {
    ls.set("jb_ot_" + ref, token);
    let list = []; try { list = JSON.parse(ls.get("jb_orders") || "[]"); } catch (_) {}
    if (!list.includes(ref)) { list.unshift(ref); ls.set("jb_orders", JSON.stringify(list.slice(0, 30))); }
  };
  const localOrders = () => { try { return JSON.parse(ls.get("jb_orders") || "[]"); } catch (_) { return []; } };
  const tokenQS = (ref) => { const t = ls.get("jb_ot_" + ref); return t ? `?t=${encodeURIComponent(t)}` : ""; };

  /* ---------- pages ---------- */
  const PAGES = {};

  PAGES.accueil = () => {
    const books = DATA.products;
    const promos = books.filter((b) => b.promo);
    const fan = [books[0], books[3], books[4]].filter(Boolean);
    return `
    <section class="hero">
      <div><div class="eyebrow">Librairie numérique</div><h1>${esc(SHOP().slogan)}</h1>
        <p>Des livres PDF pour progresser, apprendre et réussir. Choisis ton livre, paie depuis ton téléphone et télécharge-le tout de suite.</p>
        <div class="cta"><a class="btn" href="#catalogue">Découvrir le catalogue</a><a class="btn ghost" href="#promotions">Voir les promotions</a></div></div>
      <div class="fan" aria-hidden="true">${fan.map((b) => coverHTML(b)).join("")}</div>
    </section>
    <section class="block"><div class="head"><h2>Nouveautés</h2><a href="#catalogue">Tout le catalogue</a></div>${gridHTML(books.slice(0, 4))}</section>
    <section class="block"><div class="head"><h2>Les catégories</h2></div><ul class="cats">${DATA.categories.map((c) => {
      const n = books.filter((b) => b.category && b.category.slug === c.slug).length;
      return `<li><a href="#categorie-${esc(c.slug)}"><b>${esc(c.name)}</b><span>${n ? (n === 1 ? "1 livre" : n + " livres") : "Bientôt des livres"}</span></a></li>`;
    }).join("")}</ul></section>
    ${promos.length ? `<section class="block"><div class="head"><h2>Promotions en cours</h2><a href="#promotions">Toutes les promotions</a></div>${gridHTML(promos.slice(0, 4))}</section>` : ""}
    <section class="block"><div class="about"><div><div class="eyebrow">Qui sommes-nous</div><h2>Des livres écrits pour changer de niveau.</h2>
      <p>${esc(SHOP().name)} est une librairie numérique lancée au Burkina Faso par ${esc(SHOP().founder)}. Chaque livre est un PDF que tu lis sur ton téléphone, ta tablette ou ton ordinateur.</p>
      <a class="btn ghost" href="#a-propos">En savoir plus</a></div>
      <ul class="facts"><li><b>PDF</b><span>À lire hors connexion une fois téléchargé</span></li><li><b>FCFA</b><span>Des prix clairs, sans surprise</span></li><li><b>Mobile money</b><span>Paiement sécurisé depuis ton téléphone</span></li></ul></div></section>`;
  };

  let filter = { cat: "", q: "" };
  function catalogueGrid() {
    const q = filter.q.trim().toLowerCase();
    const list = DATA.products.filter((b) => (!filter.cat || (b.category && b.category.slug === filter.cat)) &&
      (!q || (b.title + " " + b.subtitle + " " + (b.category ? b.category.name : "") + " " + b.description).toLowerCase().includes(q)));
    $("#cnt").textContent = list.length === 1 ? "1 livre" : list.length + " livres";
    $("#res").innerHTML = list.length ? gridHTML(list) : `<p class="empty">Aucun livre ne correspond. Essaie un autre mot ou choisis « Tous ».</p>`;
  }
  const chipsHTML = () => [{ slug: "", name: "Tous" }, ...DATA.categories].map((c) =>
    `<button class="chip" type="button" data-cat="${esc(c.slug)}" aria-pressed="${c.slug === filter.cat}">${esc(c.name)}</button>`).join("");
  PAGES.catalogue = () => { filter = { cat: "", q: "" };
    return `<div class="page" style="max-width:none"><h1>Catalogue</h1><p class="lead">Tous les livres de ${esc(SHOP().name)}.</p></div>
    <div class="tools"><label class="search"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>
    <input id="q" type="search" placeholder="Chercher un livre" aria-label="Chercher un livre" autocomplete="off"></label></div>
    <div class="chips" id="chips">${chipsHTML()}</div><p class="count" id="cnt" aria-live="polite"></p><div id="res"></div>`; };
  PAGES.catalogue.after = catalogueGrid;

  function categoriePage(slug) {
    const c = catBySlug(slug); if (!c) return PAGES.introuvable();
    const list = DATA.products.filter((b) => b.category && b.category.slug === slug);
    return `<p class="crumbs"><a href="#accueil">Accueil</a> / <a href="#catalogue">Catalogue</a> / ${esc(c.name)}</p>
    <div class="page" style="max-width:none"><h1>${esc(c.name)}</h1><p class="lead">${list.length ? (list.length === 1 ? "1 livre" : list.length + " livres") : "Les premiers livres de cette catégorie arrivent bientôt."}</p></div>
    ${gridHTML(list)}${list.length ? "" : `<p><a class="btn ghost" href="#catalogue">Voir tout le catalogue</a></p>`}`;
  }

  function livrePage(slug) {
    const b = DATA.products.find((x) => x.slug === slug); if (!b) return PAGES.introuvable();
    const note = `Tu paies par mobile money. Dès que le paiement est confirmé, tu peux télécharger ton PDF (lien valable ${SHOP().downloadHours} h, ${SHOP().downloadMax} téléchargements).`;
    let buy;
    if (b.available && SHOP().salesOpen) {
      buy = `<a class="btn block" href="#paiement-${esc(b.slug)}">Acheter ce livre</a><p class="note">${esc(note)}</p>`;
    } else if (b.available) {
      buy = `<a class="btn block" href="${esc(wa(`Bonjour ${SHOP().name}, je veux commander le livre « ${b.title} » (${fcfa(nowPrice(b))}).`))}" target="_blank" rel="noopener">Commander sur WhatsApp</a>
      <p class="note">Le paiement en ligne ouvre bientôt. En attendant, commande par WhatsApp.</p>`;
    } else {
      buy = `<div class="soon">Bientôt disponible</div><a class="btn block" href="${esc(wa(`Bonjour ${SHOP().name}, prévenez-moi à la sortie du livre « ${b.title} ».`))}" target="_blank" rel="noopener">Me prévenir à la sortie</a>
      <p class="note">Tu recevras un message dès que le livre sera en vente.</p>`;
    }
    const related = DATA.products.filter((x) => x.category && b.category && x.category.slug === b.category.slug && x.slug !== b.slug).slice(0, 4);
    return `<p class="crumbs"><a href="#accueil">Accueil</a> / ${b.category ? `<a href="#categorie-${esc(b.category.slug)}">${esc(b.category.name)}</a> / ` : ""}${esc(b.title)}</p>
    <article class="book"><div class="stage">${coverHTML(b, true)}</div><div>
      <div class="eyebrow">${esc(b.category ? b.category.name : "")}</div><h1>${esc(b.title)}</h1>${b.subtitle ? `<p class="sub">${esc(b.subtitle)}</p>` : ""}
      <ul class="pills"><li>Livre numérique</li><li>Format PDF</li><li>Français</li></ul>
      <p class="desc">${b.description ? esc(b.description) : "<span class='muted'>La description de ce livre sera bientôt disponible.</span>"}</p>
      <div class="buybox"><div class="big">${priceHTML(b)}</div>${b.promo ? `<div class="until">Promotion jusqu'au ${dateFr(b.promo.until)}</div>` : ""}${buy}</div></div></article>
    ${related.length ? `<section class="block"><div class="head"><h2>Dans la même catégorie</h2></div>${gridHTML(related)}</section>` : ""}`;
  }

  PAGES.promotions = () => {
    const list = DATA.products.filter((b) => b.promo);
    const end = list.map((b) => b.promo.until).sort()[0];
    return `<div class="page" style="max-width:none"><h1>Promotions</h1><p class="lead">${list.length ? `Les prix réduits en ce moment, certains jusqu'au ${dateFr(end)}.` : "Il n'y a pas de promotion pour le moment. Reviens bientôt."}</p></div>
    ${gridHTML(list)}${list.length ? "" : `<p><a class="btn" href="#catalogue">Voir le catalogue</a></p>`}`;
  };

  /* ----- paiement ----- */
  function paiementPage(slug) {
    const b = DATA.products.find((x) => x.slug === slug);
    if (!b || !b.available) return PAGES.introuvable();
    if (!SHOP().salesOpen) return `<div class="page"><h1>Paiement</h1><div class="alert info">Le paiement en ligne n'est pas encore ouvert. Tu peux commander ce livre par WhatsApp.</div>
      <a class="btn" href="${esc(wa(`Bonjour ${SHOP().name}, je veux commander le livre « ${b.title} ».`))}" target="_blank" rel="noopener">Commander sur WhatsApp</a></div>`;
    return `<div class="page"><p class="crumbs"><a href="#livre-${esc(b.slug)}">← Retour au livre</a></p><h1>Paiement</h1>
      <div class="summary">${coverHTML(b)}<div><div style="font-weight:700">${esc(b.title)}</div><div class="price" style="display:flex;gap:8px;flex-wrap:wrap;align-items:baseline">${priceHTML(b)}</div></div></div>
      <form class="form" id="payform" novalidate>
        <div id="payerr" class="alert err" hidden role="alert"></div>
        <div class="field"><label for="f-name">Ton nom</label><input id="f-name" name="name" autocomplete="name" required maxlength="100" value="${esc(ME ? ME.name : "")}"></div>
        <div class="field"><label for="f-email">Ton adresse e-mail</label><input id="f-email" name="email" type="email" autocomplete="email" required maxlength="160" value="${esc(ME ? ME.email : "")}"><small>Elle sert à retrouver ta commande et ton reçu.</small></div>
        <div class="field"><label for="f-phone">Ton téléphone (facultatif)</label><input id="f-phone" name="phone" type="tel" autocomplete="tel" maxlength="20" placeholder="+226 70 00 00 00"></div>
        <button class="btn block" id="paybtn" type="submit">Payer ${fcfa(nowPrice(b))} par mobile money</button>
        <p class="muted" style="font-size:.86rem;margin-top:12px">Tu seras envoyé sur la page de paiement sécurisée de CinetPay. Le montant est calculé par la boutique, tu ne peux pas le modifier.</p>
      </form></div>`;
  }
  async function submitPay(form, slug) {
    const btn = $("#paybtn"), err = $("#payerr");
    err.hidden = true; btn.disabled = true; btn.textContent = "Création de ta commande…";
    const r = await api("POST", "/api/orders", { product: slug, name: form.name.value, email: form.email.value, phone: form.phone.value });
    if (!r.ok) { err.textContent = (r.data && r.data.error) || "Une erreur est survenue."; err.hidden = false; btn.disabled = false; btn.textContent = "Réessayer"; return; }
    rememberOrder(r.data.ref, r.data.accessToken);
    btn.textContent = "Redirection vers le paiement…";
    location.href = r.data.paymentUrl;
  }

  /* ----- confirmation / téléchargement ----- */
  PAGES.confirmation = (ref) => `<div class="page"><h1>Ta commande</h1><p class="muted">Référence : <strong>${esc(ref)}</strong></p><div id="conf" aria-live="polite"><span class="spin"></span>Vérification de ton paiement…</div></div>`;
  let pollTimer = null, polls = 0;
  async function loadConfirmation(ref, manual) {
    clearTimeout(pollTimer);
    const box = $("#conf"); if (!box) return;
    const r = await api("GET", `/api/orders/${encodeURIComponent(ref)}/status${tokenQS(ref)}`);
    if (!$("#conf")) return;
    if (!r.ok) { box.innerHTML = `<div class="alert err">${esc((r.data && r.data.error) || "Commande introuvable.")} Si tu as commandé depuis un autre appareil, écris-nous sur WhatsApp avec ta référence.</div><a class="btn ghost" href="#espace-client">Mes commandes</a>`; return; }
    const o = r.data, t = tokenQS(ref);
    if (o.status === "paid") {
      box.innerHTML = `<div class="alert ok"><strong>Paiement confirmé.</strong> Merci pour ton achat !</div>
        <div class="dlbox"><div style="font-family:var(--display);font-weight:700;font-size:1.15rem">${esc(o.title)}</div>
        ${o.download ? `<a class="btn block" href="${esc(o.download.url)}">Télécharger mon livre (PDF)</a>
          <p class="muted" style="margin:0;font-size:.88rem">Lien valable jusqu'au ${dateFr(o.download.expiresAt)} · ${o.download.remaining} téléchargement${o.download.remaining > 1 ? "s" : ""} restant${o.download.remaining > 1 ? "s" : ""}.</p>`
          : `<div class="alert info" style="margin:0">Ton lien de téléchargement a expiré ou a été utilisé.</div>${o.canRenew ? `<button class="btn" id="renew" type="button">Obtenir un nouveau lien</button>` : `<a class="btn" href="#contact">Nous contacter</a>`}`}
        <a class="btn ghost" href="/api/orders/${encodeURIComponent(ref)}/receipt${t}">Télécharger mon reçu (PDF)</a></div>
        <p class="muted" style="font-size:.88rem">Garde cette page : tu peux y revenir depuis « Mes commandes » pour retrouver ton livre et ton reçu.</p>`;
      const rn = $("#renew"); if (rn) rn.onclick = async () => { rn.disabled = true; const x = await api("POST", `/api/orders/${encodeURIComponent(ref)}/renew${t}`, {}); if (!x.ok) toast((x.data && x.data.error) || "Impossible"); loadConfirmation(ref); };
    } else if (o.status === "failed") {
      box.innerHTML = `<div class="alert err"><strong>Le paiement n'a pas abouti.</strong> Aucun montant n'a été validé pour cette commande.</div><a class="btn" href="#livre-${esc(o.slug)}">Réessayer</a>`;
    } else {
      box.innerHTML = `<div class="alert info"><span class="spin"></span>Nous attendons la confirmation de ton paiement. Cela peut prendre quelques instants. Ne ferme pas cette page.</div>
        <button class="btn ghost" id="again" type="button">Vérifier maintenant</button>`;
      $("#again").onclick = () => loadConfirmation(ref, true);
      if (++polls < 40 && location.hash === "#confirmation-" + ref) pollTimer = setTimeout(() => loadConfirmation(ref), 5000);
    }
  }

  /* ----- mes commandes (sans compte : retrouvées grâce au lien personnel mémorisé sur l'appareil) ----- */
  PAGES["espace-client"] = () => {
    const loc = localOrders();
    return `<div class="page" style="max-width:none"><h1>Mes commandes</h1><p class="lead">Retrouve ici les livres commandés depuis cet appareil.</p>
      <div id="myorders">${loc.length ? `<span class="spin"></span>Chargement…` : `<p class="muted">Aucune commande sur cet appareil. <a href="#catalogue"><strong>Découvrir le catalogue</strong></a></p>`}</div>
      <p class="muted" style="margin-top:22px;font-size:.9rem">Commande passée depuis un autre appareil ? Écris-nous sur WhatsApp avec ta référence de commande, nous t'aidons.</p></div>`;
  };
  PAGES["espace-client"].after = async () => {
    const box = $("#myorders"), loc = localOrders(); if (!box || !loc.length) return;
    const lab = { paid: "Payée", pending: "En attente", failed: "Échouée" };
    const rows = await Promise.all(loc.map(async (ref) => { const r = await api("GET", `/api/orders/${encodeURIComponent(ref)}/status${tokenQS(ref)}`); return r.ok ? r.data : null; }));
    const list = rows.filter(Boolean);
    box.innerHTML = list.length ? `<ul class="orders">${list.map((o) => `<li><div><strong>${esc(o.title)}</strong><br><span class="muted" style="font-size:.86rem">${esc(o.ref)} · ${fcfa(o.amount)} · ${dateFr(o.createdAt)}</span></div>
      <div class="row2" style="align-items:center"><span class="st ${esc(o.status)}">${lab[o.status] || esc(o.status)}</span><a class="btn ghost" href="#confirmation-${esc(o.ref)}">${o.status === "paid" ? "Télécharger" : "Voir"}</a></div></li>`).join("")}</ul>`
      : `<div class="alert err">Impossible de retrouver tes commandes sur cet appareil.</div>`;
  };

  /* ----- pages d'information ----- */
  const tel = () => esc(SHOP().whatsapp);
  PAGES["a-propos"] = () => `<div class="page"><h1>Présentation</h1><p class="lead">${esc(SHOP().name)}, la librairie numérique qui te dit : ${esc(SHOP().slogan.toLowerCase())}</p>
    <p>${esc(SHOP().name)} vend des livres numériques au format PDF. Elle a été fondée par <strong>${esc(SHOP().founder)}</strong> et se lance au Burkina Faso, avec l'envie de s'ouvrir ensuite à toute l'Afrique francophone.</p>
    <h2>Ce que tu trouves ici</h2><p>Des livres pratiques et directs : développement personnel, études, élevage, finance, et aussi des récits. Chaque livre se lit sur téléphone, tablette ou ordinateur.</p>
    <h2>Notre promesse</h2><p>Des prix affichés clairement en francs CFA, un paiement vérifié, ton livre téléchargeable dès la confirmation, et une réponse humaine sur WhatsApp si tu as un souci.</p>
    <p style="margin-top:24px"><a class="btn" href="#catalogue">Découvrir le catalogue</a></p></div>`;
  PAGES.faq = () => {
    const qa = [
      ["Comment acheter un livre ?", "Ouvre la fiche du livre, clique sur « Acheter ce livre », renseigne ton nom et ton e-mail, puis paie par mobile money sur la page sécurisée de CinetPay."],
      ["Quand puis-je télécharger mon livre ?", "Dès que ton paiement est confirmé par notre prestataire de paiement. Tu reviens automatiquement sur la boutique, où le bouton de téléchargement apparaît."],
      ["Mon paiement est passé mais je ne vois pas mon livre.", "Reste sur la page de confirmation : elle se met à jour toute seule. Si rien ne change après quelques minutes, écris-nous sur WhatsApp avec la référence de ta commande."],
      ["Combien de temps le lien de téléchargement est-il valable ?", `Le lien est valable ${DATA.shop.downloadHours} heures et permet ${DATA.shop.downloadMax} téléchargements. Tu peux demander un nouveau lien depuis ta commande.`],
      ["Où retrouver mon reçu ?", "Sur la page de confirmation de ta commande, ou dans « Mes commandes » sur l'appareil utilisé pour acheter."],
      ["Ai-je besoin d'un compte ?", "Non, aucun compte n'est nécessaire. Garde simplement la référence de ta commande : en cas de souci, écris-nous sur WhatsApp."],
      ["Quels moyens de paiement ?", "Le mobile money, via CinetPay."],
      ["Les prix promotionnels sont-ils permanents ?", "Non. Chaque promotion a une date de fin, indiquée sur la fiche du livre. Ensuite, le prix normal s'applique."],
    ];
    return `<div class="page"><h1>Questions fréquentes</h1><p class="lead">Tout ce qu'il faut savoir avant de commander.</p>${qa.map(([q, a]) => `<details><summary>${esc(q)}</summary><p>${esc(a)}</p></details>`).join("")}
      <p style="margin-top:22px">Une autre question ? <a href="#contact"><strong>Écris-nous</strong></a>.</p></div>`;
  };
  PAGES.contact = () => `<div class="page"><h1>Contact</h1><p class="lead">Une question sur un livre, une commande ou un paiement ? Écris-nous sur WhatsApp.</p>
    <div class="contact-card"><div class="eyebrow">WhatsApp</div><div class="num" id="num">${tel()}</div>
    <div class="row"><a class="btn" href="${esc(wa(`Bonjour ${SHOP().name}, j'ai une question.`))}" target="_blank" rel="noopener">Ouvrir WhatsApp</a><button class="btn ghost" type="button" id="copy">Copier le numéro</button></div>
    <p class="muted" style="margin:0;font-size:.9rem" id="copied" aria-live="polite"></p></div></div>`;
  PAGES.cgv = () => `<div class="page"><h1>Conditions générales de vente</h1><p class="lead">Les règles qui s'appliquent à chaque commande.</p>
    <h2>1. Vendeur</h2><p>${esc(SHOP().name)}, librairie numérique fondée par ${esc(SHOP().founder)}, Burkina Faso. Contact : WhatsApp ${tel()}.</p>
    <h2>2. Produits</h2><p>Livres numériques au format PDF. Aucun livre papier n'est expédié.</p>
    <h2>3. Prix</h2><p>Les prix sont en francs CFA (XOF). Le prix applicable est celui affiché sur la fiche du livre au moment de la commande ; il est calculé par la boutique. Une promotion est valable entre sa date de début et sa date de fin.</p>
    <h2>4. Commande et paiement</h2><p>La commande se fait sur le site. Le paiement se fait par mobile money via le prestataire CinetPay. La commande n'est considérée comme payée qu'après vérification du paiement auprès du prestataire (montant et devise).</p>
    <h2>5. Livraison</h2><p>Après confirmation du paiement, un lien de téléchargement personnel est affiché. Il est valable ${DATA.shop.downloadHours} heures et limité à ${DATA.shop.downloadMax} téléchargements ; un nouveau lien peut être demandé depuis la commande.</p>
    <h2>6. Utilisation du livre</h2><p>Le PDF est destiné à un usage personnel. Il est interdit de le copier, de le revendre ou de le diffuser sans l'accord de l'auteur.</p>
    <h2>7. Remboursement</h2><p>Voir la <a href="#remboursement">politique de remboursement</a>.</p>
    <h2>8. Droit applicable</h2><p>Les présentes conditions sont soumises au droit applicable au Burkina Faso. En cas de difficulté, le client contacte d'abord ${esc(SHOP().name)} pour trouver une solution à l'amiable.</p></div>`;
  PAGES.confidentialite = () => `<div class="page"><h1>Politique de confidentialité</h1><p class="lead">Ce que nous gardons de toi, et pourquoi.</p>
    <h2>Les données utilisées</h2><p>Ton nom, ton adresse e-mail, ton téléphone (facultatif), les livres commandés et les références de paiement.</p>
    <h2>À quoi elles servent</h2><p>À traiter ta commande, te livrer ton livre, t'émettre un reçu, répondre à tes questions et sécuriser la boutique.</p>
    <h2>Partage</h2><p>Les informations nécessaires au paiement sont traitées par CinetPay. Nous ne vendons pas tes données et ne les donnons pas à des fins publicitaires.</p>
    <h2>Ce site</h2><p>Ce site mémorise sur ton appareil le lien de tes commandes pour que tu retrouves ton livre, et n'utilise aucun outil de suivi publicitaire.</p>
    <h2>Tes droits</h2><p>Tu peux demander à consulter, corriger ou supprimer tes données en nous écrivant sur WhatsApp : ${tel()}.</p></div>`;
  PAGES.remboursement = () => `<div class="page"><h1>Politique de remboursement</h1><p class="lead">Un livre numérique ne se « retourne » pas, mais tu es protégé si quelque chose ne va pas.</p>
    <h2>Quand tu es remboursé ou que ta commande est corrigée</h2><ul><li>Tu as payé et tu n'as pas pu télécharger ton livre dans les 24 heures.</li><li>Le fichier est illisible ou abîmé et nous ne parvenons pas à t'en fournir un correct.</li><li>Le livre livré n'est pas celui que tu as commandé.</li></ul>
    <h2>Quand le remboursement n'est pas possible</h2><p>Une fois le PDF téléchargé et lisible, la vente est définitive, car le fichier ne peut pas être rendu.</p>
    <h2>Comment faire une demande</h2><p>Écris-nous sur WhatsApp au ${tel()} dans les 7 jours qui suivent ton paiement, avec la référence de ta commande.</p></div>`;
  PAGES.introuvable = () => `<div class="page"><h1>Page introuvable</h1><p class="lead">Ce livre ou cette page n'existe pas ou n'est plus disponible.</p><a class="btn" href="#catalogue">Voir le catalogue</a></div>`;

  /* ---------- navigation et routeur ---------- */
  const NAV = [["accueil", "Accueil"], ["catalogue", "Catalogue"], ["promotions", "Promotions"], ["a-propos", "Présentation"], ["faq", "FAQ"], ["contact", "Contact"]];
  function buildNav(key) {
    $("#nav").innerHTML = [...NAV, ["espace-client", "Mes commandes"]].map(([k, t]) => `<a href="#${k}"${k === key ? ' aria-current="page"' : ""}>${esc(t)}</a>`).join("");
  }
  function route() {
    clearTimeout(pollTimer);
    const h = (location.hash || "#accueil").slice(1);
    let html, key = h, after = null;
    if (h.startsWith("livre-")) html = livrePage(h.slice(6));
    else if (h.startsWith("categorie-")) { html = categoriePage(h.slice(10)); key = "catalogue"; }
    else if (h.startsWith("paiement-")) html = paiementPage(h.slice(9));
    else if (h.startsWith("confirmation-")) { const ref = h.slice(13); html = PAGES.confirmation(ref); key = "espace-client"; polls = 0; after = () => loadConfirmation(ref); }
    else if (PAGES[h]) { html = PAGES[h](); after = PAGES[h].after; }
    else html = PAGES.introuvable();
    const app = $("#app");
    app.innerHTML = html;
    app.style.animation = "none"; void app.offsetWidth; app.style.animation = "";
    buildNav(key);
    if (after) after();
    window.scrollTo(0, 0);
  }

  function toast(msg) {
    const t = document.createElement("div"); t.className = "toast"; t.textContent = msg; t.setAttribute("role", "status");
    document.body.appendChild(t); setTimeout(() => t.remove(), 3500);
  }

  document.addEventListener("click", (e) => {
    const chip = e.target.closest(".chip");
    if (chip) { filter.cat = chip.dataset.cat; $("#chips").innerHTML = chipsHTML(); catalogueGrid(); return; }
    if (e.target.id === "copy") {
      const done = () => { $("#copied").textContent = "Numéro copié."; };
      const fail = () => { const r = document.createRange(); r.selectNodeContents($("#num")); const s = getSelection(); s.removeAllRanges(); s.addRange(r); $("#copied").textContent = "Numéro sélectionné, copie-le avec ton téléphone."; };
      try { navigator.clipboard.writeText(SHOP().whatsapp).then(done, fail); } catch (_) { fail(); }
    }
  });
  document.addEventListener("input", (e) => { if (e.target.id === "q") { filter.q = e.target.value; catalogueGrid(); } });
  document.addEventListener("submit", (e) => {
    e.preventDefault();
    if (e.target.id === "payform") submitPay(e.target, location.hash.slice(10));
  });
  addEventListener("hashchange", route);

  /* ---------- démarrage ---------- */
  (async function init() {
    // Retour depuis la page de paiement : /commande/REF/JETON → on mémorise le jeton puis on nettoie l'adresse.
    const m = location.pathname.match(/^\/commande\/([^/]+)\/([^/]+)$/);
    if (m) { rememberOrder(decodeURIComponent(m[1]), decodeURIComponent(m[2])); history.replaceState(null, "", "/#confirmation-" + decodeURIComponent(m[1])); }
    const [cat, me] = await Promise.all([api("GET", "/api/catalog"), api("GET", "/api/me")]);
    if (!cat.ok) { $("#app").innerHTML = `<div class="page"><h1>Boutique indisponible</h1><p class="lead">Impossible de charger le catalogue. Réessaie dans un instant.</p></div>`; return; }
    DATA = cat.data; ME = me.ok ? me.data.user : null;
    $("#slogan").textContent = $("#fslogan").textContent = DATA.shop.slogan;
    route();
  })();
})();
