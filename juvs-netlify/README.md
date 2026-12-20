# JUV'S BOOKS — librairie numérique sur Netlify (code sur GitHub)

Boutique de livres PDF : paiement **CinetPay** vérifié, livraison par lien sécurisé, reçus PDF, administration.
Aucun serveur à louer : tout tourne sur **Netlify** (fonctions + stockage privé « Blobs »), le code vit sur **GitHub**.

## Ce que fait le site
- Boutique : accueil, catalogue + recherche, 10 catégories, fiches livre, promotions datées (pourcentage calculé, promo expirée jamais affichée), FAQ, contact, pages légales, « Mes commandes ».
- Paiement : le serveur calcule le prix. Une commande n'est « payée » **que si l'API de vérification de CinetPay confirme** (code 00, statut ACCEPTED, même montant, même devise). Revenir sur le site après paiement ne livre rien tout seul.
- Livraison : lien signé, 72 h, 3 à 5 téléchargements (réglable), renouvellement limité. Les PDF sont dans un stockage privé, jamais accessibles en direct.
- Reçu PDF généré seulement après paiement confirmé.
- Administration (`/admin`) : tableau de bord (chiffres = paiements vérifiés), livres (texte, prix, promotions, statut, import du PDF et de la couverture), commandes (revérification auprès de CinetPay), paramètres, journal d'audit.
- Les 8 livres du cahier des charges sont créés en « Bientôt disponible ». **Un livre ne peut être publié qu'avec son vrai PDF.**

## Mise en ligne (gratuite à démarrer)
1. **GitHub** : crée un dépôt **privé** `juvs-books`. Dans VS Code : ouvre ce dossier, onglet *Contrôle de code source* → *Initialiser le dépôt* → valider → *Publier la branche*.
2. **Netlify** : *Add new project* → *Import from Git* → choisis ton dépôt. (Ton site `juvs-books` existe déjà : *Site configuration → Build & deploy → Link repository*.) Les réglages viennent de `netlify.toml`, il n'y a rien d'autre à renseigner.
3. **Variables** (Netlify → *Site configuration → Environment variables*) : remplis celles de `.env.example` (`APP_SECRET`, `ADMIN_EMAIL`, `ADMIN_PASSWORD`, puis les 3 clés CinetPay quand ton compte marchand est validé). Après tout changement de variable : **Deploys → Trigger deploy**.
4. Ouvre `https://ton-site.netlify.app/admin`, connecte-toi, **importe le vrai PDF de chaque livre**, puis passe-le « En vente ».
5. Chez CinetPay, déclare l'URL de notification affichée dans *Administration → Paramètres* (`…/api/payments/cinetpay/notify`).
6. Fais **un paiement test réel que tu autorises toi-même**, vérifie le téléchargement et le reçu, puis active les ventes.

Tant que les clés CinetPay manquent, **les ventes restent fermées** (le site le dit clairement) ; les commandes peuvent continuer par WhatsApp.

## Tests
`npm install` puis `npm test` : 24 tests de bout en bout (vraies fonctions, stockage en mémoire, CinetPay simulé selon sa documentation).
`NODE_PATH=$(npm root -g) node tests/browser.mjs` : parcours complet dans Chromium (nécessite Playwright).

## Limites à connaître
- **L'intégration réelle avec CinetPay et avec Netlify Blobs n'a pas été testée** (pas de compte ni de clés côté développement). Les fonctions se compilent comme chez Netlify, mais il faut un paiement test réel avant d'ouvrir les ventes.
- PDF : **18 Mo maximum** (Netlify limite une réponse à 20 Mo).
- Pas de comptes clients ni d'e-mails automatiques : le client retrouve sa commande avec le lien de retour mémorisé sur son appareil (« Mes commandes »), et par WhatsApp avec sa référence.
- Pas encore de gestion des catégories, des clients, ni d'abonnements / assistant IA : le site ne les annonce pas.
- Les textes légaux (CGV, confidentialité, remboursement) sont des brouillons à faire relire.
- L'offre Netlify gratuite a des quotas d'utilisation (fonctions, stockage) : surveille-les quand les ventes augmentent.
