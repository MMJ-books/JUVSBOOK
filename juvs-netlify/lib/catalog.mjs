// Catalogue : données de départ (les 8 livres du cahier des charges), prix et promotions.
// L'administrateur modifie ensuite le catalogue depuis /admin ; il est conservé dans le stockage privé.
import { store, getJSON, putJSON } from "./core.mjs";

export const CATEGORIES = [
  ["developpement-personnel", "Développement personnel"], ["finance-investissement", "Finance et investissement"],
  ["entrepreneuriat-business", "Entrepreneuriat et business"], ["elevage-agriculture", "Élevage et agriculture"],
  ["etudes-reussite", "Études et réussite scolaire"], ["technologie-ia", "Technologie et intelligence artificielle"],
  ["sante-beaute-bien-etre", "Santé, beauté et bien-être"], ["romance", "Romance"],
  ["frissons", "Frissons"], ["mystere", "Mystère"],
];

// Catalogue initial (prix du cahier des charges). Statut "soon" : visible mais non vendable tant qu'aucun PDF réel n'est importé.
const PRODUCTS = [
  ["glow-up-47-jours", "Comment énormément Glow Up en moins de 47 jours", "Transforme-toi. Dépasse-toi. Réussis.", "developpement-personnel", 3500, 2000,
    "Sport et santé, alimentation intelligente, sommeil optimisé, style et élégance, discipline et productivité, mental fort et confiance en soi : un plan en 47 jours pour changer de niveau."],
  ["djandjou-fantome", "Djandjou fantôme", "Celui que personne ne soupçonne", "mystere", 1500, 1000,
    "Le djandjou fantôme ne se laisse jamais prendre, et personne ne sait qu'il l'est. Un livre sur l'infidélité et ceux qui la cachent."],
  ["non-au-besto-de-nos-copines", "Non au besto de nos copines", "", "developpement-personnel", 1000, 500, ""],
  ["du-premier-poussin-au-premier-million", "Du premier poussin au premier million", "Le guide de l'éleveur au Burkina Faso", "elevage-agriculture", 5000, 3500,
    "Le guide pratique pour démarrer un élevage de volaille avec peu de moyens : l'investissement de départ, le suivi au quotidien, les coûts à maîtriser et la rentabilité sur une année. Édition 2026-2027."],
  ["pourquoi-je-dois-etre-orgueilleux", "Pourquoi je dois être orgueilleux ?", "", "developpement-personnel", 1500, 1000, ""],
  ["l-art-d-apprendre-comme-un-genie", "L'art d'apprendre comme un génie", "", "etudes-reussite", 2000, 1500, ""],
  ["la-methode-chinoise", "La méthode chinoise : exceller dans ses études", "", "etudes-reussite", 2500, 1750, ""],
  ["le-systeme-des-classes-sociales", "Le système des classes sociales", "", "finance-investissement", 3500, 2000, ""],
];
// Dates de promotion de départ : à modifier depuis l'administration.
export const PROMO_START = "2026-12-16", PROMO_END = "2027-01-31";

export const SHOP = {
  name: "JUV'S BOOKS", slogan: "Transforme ta vie.", founder: "MAÏGA MOHAMED JUVÉNAL",
  whatsapp: "+226 79 17 33 76", whatsappIntl: "22679173376", currency: "XOF",
};
export const categories = () => CATEGORIES.map(([slug, name]) => ({ slug, name }));

const seedProducts = () => PRODUCTS.map(([slug, title, subtitle, category, price, promo, description], i) => ({
  slug, title, subtitle, description, category, price, position: i,
  status: "soon", // « Bientôt disponible » tant qu'aucun vrai PDF n'est importé
  promo: { price: promo, start: PROMO_START, end: PROMO_END, active: true },
}));

export async function loadProducts() {
  const st = store("config");
  let list = await getJSON(st, "products");
  if (!list) {
    await putJSON(st, "products", seedProducts(), { onlyIfNew: true });
    list = await getJSON(st, "products");
  }
  return list;
}
export const saveProducts = (list) => putJSON(store("config"), "products", list);

export async function loadSettings() {
  const s = (await getJSON(store("config"), "settings")) || {};
  return { sales_enabled: s.sales_enabled !== "0" };
}
export const saveSettings = (s) => putJSON(store("config"), "settings", { sales_enabled: s.sales_enabled ? "1" : "0" });

export async function pdfSlugs() {
  const r = await store("pdf").list();
  return new Set(r.blobs.map((b) => b.key));
}

const dayOf = (d) => d.toISOString().slice(0, 10);

// Prix du jour, calculé ici (jamais fourni par le navigateur). Une promotion expirée ou pas encore commencée est ignorée.
export function priceFor(product, now = new Date()) {
  const day = dayOf(now), p = product.promo;
  if (!p || p.active === false || !(p.start <= day && p.end >= day) || !(p.price < product.price)) {
    return { amount: product.price, list: product.price, percent: 0, until: null };
  }
  return { amount: p.price, list: product.price, until: p.end, percent: Math.round(100 * (1 - p.price / product.price)) };
}

export function productView(p, hasPdf, now) {
  const price = priceFor(p, now);
  const cat = CATEGORIES.find((c) => c[0] === p.category);
  return {
    slug: p.slug, title: p.title, subtitle: p.subtitle, description: p.description,
    category: cat ? { slug: cat[0], name: cat[1] } : null,
    price: price.list,
    promo: price.percent ? { price: price.amount, percent: price.percent, until: price.until } : null,
    status: p.status, available: p.status === "published" && hasPdf,
    cover: p.cover ? `/cover/${p.slug}?v=${p.cover}` : null,
  };
}
