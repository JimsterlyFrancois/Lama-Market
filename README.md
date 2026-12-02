# Lama Market

Lama Market est le site marchand d’un **magasin unique**. Le magasin est le seul vendeur et gère son catalogue, ses prix, son inventaire, ses employés, les commandes et les livraisons. Il n’existe ni inscription de vendeurs tiers, ni boutiques indépendantes, ni commission de marketplace.

## Fonctionnement

- **Visiteurs :** consultation du catalogue, recherche, catégories, prix, disponibilité et fiches produits.
- **Clients :** création de compte avec vérification par code e-mail, profil, adresses enregistrées, panier, commande et suivi.
- **Magasin :** gestion des produits, images, catégories, promotions, coupons, stocks, clients, commandes, employés, livreurs et zones de livraison.
- **Équipe interne :** accès limité selon la responsabilité attribuée par l’administrateur.
- **Livreurs :** consultation des missions qui leur sont attribuées, progression de livraison, preuve de remise et déclaration d’incident.

Les montants sont exprimés en gourdes haïtiennes (HTG). Le paiement à la livraison est le moyen disponible par défaut. MonCash et NatCash ne doivent être activés qu’après obtention et configuration des accès marchands et API officielles.

## Architecture de production

- **Application :** React 19, TanStack Start et Vite.
- **Hébergement :** Vercel, domaine public `https://lama-market.vercel.app`.
- **Base de données :** Neon PostgreSQL.
- **Comptes et sessions :** Neon Auth avec vérification e-mail par code OTP.
- **Images publiques :** Neon Object Storage, bucket `product-images`.
- **Preuves privées :** Neon Object Storage, bucket `uploads`.
- **E-mails transactionnels :** Resend facultatif. Les codes de connexion et de vérification sont gérés séparément par Neon Auth.

Aucun secret ni mot de passe ne doit être ajouté au dépôt Git.

## Première mise en service

L’administration affiche les opérations commerciales encore nécessaires. Pour ouvrir réellement les commandes :

1. Se connecter avec le compte propriétaire prévu dans la configuration de production. L’accès principal est attribué côté serveur à partir de l’adresse configurée dans `LAMA_MARKET_ADMIN_EMAIL`.
2. Ouvrir `/espace`, puis accéder au tableau de bord administrateur.
3. Créer les produits réellement vendus avec leur prix HTG, leur stock physique, leur catégorie et leurs photos. Ne pas publier de produits fictifs.
4. Définir les zones de livraison réelles : ville, quartier, frais, seuil éventuel de livraison gratuite et délais. Aucun tarif n’est prérempli, car il doit refléter les conditions du magasin.
5. Ajouter les employés et livreurs après la création de leurs comptes clients.
6. Effectuer des commandes de test avec un compte client distinct, vérifier la réservation du stock, l’affectation d’un livreur, le paiement à la remise et l’historique client.

Tant qu’aucune zone tarifée ne correspond à l’adresse fournie, le serveur bloque volontairement la validation de la commande. Il ne faut pas contourner ce contrôle ni saisir un tarif approximatif.

## Variables d’environnement

Les valeurs sont gérées dans les environnements Vercel et ne doivent pas être copiées dans des fichiers versionnés.

- `DATABASE_URL` : connexion PostgreSQL Neon.
- `NEON_AUTH_BASE_URL`, `NEON_AUTH_JWKS_URL`, `VITE_NEON_AUTH_URL` : endpoints Neon Auth.
- `AWS_ENDPOINT_URL_S3`, `AWS_REGION`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` : accès Neon Object Storage compatible S3.
- `LAMA_MARKET_ADMIN_EMAIL` : adresse du compte propriétaire initial.
- `RESEND_API_KEY`, `LAMA_MARKET_FROM_EMAIL` : facultatifs, pour les e-mails de commandes et de livraison.
- Les identifiants marchands MonCash/NatCash ne sont pas configurés dans cette version.

## Développement et vérification

Node.js 26.x est requis.

```bash
npm install
npm test
npm run build
npm run dev
```

Le script `build` exécute les tests automatisés avant la compilation Vite. La publication de production est déclenchée par la branche `main` dans Vercel.

## Règles de sécurité métier

- Les totaux, remises, stocks et frais de livraison sont recalculés côté serveur.
- La validation d’une commande est transactionnelle et protégée contre les doubles soumissions.
- Les réservations de stock expirées sont libérées et journalisées.
- Les accès administrateur, employés et livreurs sont vérifiés côté serveur à partir de l’identité Neon et des rôles actifs.
- Les preuves de livraison et de remboursement sont conservées dans le stockage privé.
- Un paiement reçu ne peut pas être annulé comme une simple commande non réglée ; un remboursement doit être traité et documenté.
- Aucun webhook ou résultat de retour navigateur ne peut, à lui seul, confirmer un paiement mobile.


## Applications installables

- **Site web :** https://lama-market.vercel.app
- **Android :** APK Capacitor pour Android 7 (API 24) et versions ultérieures. Le suivi de position de l'APK utilise le fournisseur natif `LocationManager.GPS_PROVIDER` uniquement, sans repli Wi-Fi, réseau mobile, IP ou fournisseur fusionné. Si le GPS satellite est indisponible, l'application le signale.
- **Windows :** installateur NSIS `.exe` 64 bits fondé sur WebView2. La localisation utilise le fournisseur de Windows et n'est pas garantie satellite.

Les deux applications chargent le service sécurisé hébergé sur Vercel. Une connexion Internet reste nécessaire pour se connecter, consulter les produits à jour, envoyer des commandes, synchroniser les stocks et suivre les livraisons. L'installation ne crée pas de copie locale autonome de la base Neon. Le suivi GPS du livreur doit rester ouvert dans l'application au premier plan ; un service GPS permanent en arrière-plan n'est pas inclus dans cette première version.

Les builds sont publiés dans les artefacts GitHub Actions. L'APK initial est signé avec la clé Android de débogage du build ; une clé de signature de production permanente sera nécessaire avant une diffusion publique avec mises à jour installables par-dessus. L'installateur Windows ne sera pas signé par un certificat éditeur tant qu'un certificat de signature n'aura pas été fourni.
