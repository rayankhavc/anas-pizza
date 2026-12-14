# Anas Pizza Original — site vitrine

Site vitrine de la pizzeria **Anas Pizza Original**, 10 allée Duguay Trouin, 44000 Nantes.

HTML / CSS / JavaScript natifs, **zéro dépendance externe** : pas de framework,
pas de CDN, pas de tracker. Le site se déploie tel quel sur n'importe quel
hébergement statique (GitHub Pages, Netlify, OVH, o2switch…).

## Structure

```
index.html                          page vitrine : carte, horaires, FAQ
commander.html                      commande en ligne (voir plus bas)
mentions-legales.html               obligatoire (LCEN)
politique-de-confidentialite.html   obligatoire (RGPD) + section cookies
404.html                            page d'erreur
robots.txt · sitemap.xml            référencement
site.webmanifest                    icône « ajouter à l'écran d'accueil »
assets/css/styles.css               feuille de style unique
assets/js/main.js                   script unique (animations, filtres, horaires)
assets/fonts/                       polices auto-hébergées (Anton, Barlow, Playfair)
assets/img/                         logo, favicon, image de partage, photos
```

## À faire avant la mise en ligne

1. **Nom de domaine** — remplacer `https://www.anaspizza-nantes.fr` partout :
   ```bash
   grep -rl "anaspizza-nantes.fr" . --include="*.html" --include="*.xml" --include="*.txt" \
     | xargs sed -i 's|https://www.anaspizza-nantes.fr|https://VOTRE-DOMAINE|g'
   ```
2. **Photos** — voir « Ajouter une photo » ci-dessous : il suffit de déposer
   un fichier au bon nom, tout le reste est automatique.
3. **Mentions légales** — compléter les coordonnées du médiateur de la consommation,
   et adapter l'hébergeur si le site n'est pas sur GitHub Pages.

## Ajouter une photo

**Une seule chose à faire : déposer le fichier au bon nom.** Le reste est
automatique à chaque déploiement — redimensionnement, conversion en WebP,
remplacement de l'illustration.

### Photo d'un plat

Le nom du fichier doit reprendre celui du plat, sans accent ni majuscule, les
espaces remplacés par des tirets. Le nom exact est celui du fichier `.svg`
déjà présent dans `assets/img/plats/` :

| Plat | Fichier à déposer |
|------|-------------------|
| Tikka | `assets/img/plats/tikka.jpg` |
| Chèvre Miel | `assets/img/plats/chevre-miel.jpg` |
| L'Originale | `assets/img/plats/l-originale.jpg` |

`.jpg`, `.jpeg`, `.png`, `.webp`, `.avif` et `.tiff` fonctionnent. Inutile de
redimensionner ou de compresser : une photo de téléphone de 4 Mo devient une
vignette de 1 à 2 Ko et une grande image de 5 à 15 Ko. L'orientation EXIF est
respectée, donc les photos prises à la verticale ne se retrouvent pas couchées.

Un plat sans photo garde son illustration : on peut donc remplacer les photos
une par une, au fil du temps, sans jamais casser la page. Les 49 illustrations
générées restent dans le dépôt et reprennent le relais dès qu'une photo est
retirée.

### Photos du restaurant

Même principe à la racine d'`assets/img/` : `devanture`, `salle`, `pizza`.
Tant qu'une de ces photos manque, la construction retire purement et simplement
la balise `<img>` correspondante : l'illustration de fond reste visible et
aucune requête inutile n'est envoyée au serveur.

### Photos qui ne sont pas celles du restaurant

Toute photo qui ne vient pas de la pizzeria doit être **libre de droits**, et
son auteur doit être cité. Les photos sous licence Creative Commons «&nbsp;BY&nbsp;»
imposent quatre mentions : titre, auteur, lien vers l'original, licence — c'est
la contrepartie de la gratuité, et son absence rend l'usage contrefaisant.

Ces mentions vivent dans la section **5. Crédits photographiques** de
`mentions-legales.html`, atteignable depuis le pied de page et depuis le bas de
la carte. Une photo ajoutée, une ligne ajoutée :

```html
<li><b>Nom du plat</b> — «&nbsp;Titre de la photo&nbsp;» par Auteur,
  <a href="URL-DE-L-ORIGINAL" target="_blank" rel="noopener">source</a>,
  <a href="https://creativecommons.org/licenses/by/2.0/" target="_blank" rel="noopener">CC BY 2.0</a>.</li>
```

Si la photo a été recadrée ou retouchée, l'indiquer (« recadrée ») : la licence
BY l'exige aussi.

Deux licences sont à **éviter** :

- **BY-SA** (partage dans les mêmes conditions) : sa clause contamine le site
  entier, qui devrait alors être republié sous la même licence ;
- **NC** (pas d'utilisation commerciale) : un site de restaurant est un usage
  commercial.

Enfin, une photo d'illustration ne doit jamais laisser croire qu'elle montre le
plat réellement servi — d'où la mention « photos non contractuelles » sous la
carte. Une photo qui ne correspond pas à la recette (viande absente de la carte,
plat qui n'est pas une pizza…) n'a rien à faire sur le site : l'illustration
vectorielle, tracée à partir des ingrédients réels, est alors plus honnête.

### La méthode la plus courte, sans git

Sur GitHub, ouvrir le dossier `assets/img/plats/` → **Add file** → **Upload
files** → glisser les photos → **Commit changes**. Vercel reconstruit tout seul,
les photos sont en ligne en une minute.

### Vérifier ce qui s'est passé

Le journal de construction Vercel indique, pour chaque photo, le fichier
source, les tailles produites et le poids obtenu. Si un nom ne correspond à
aucun plat, il le signale sans interrompre le déploiement.

## Commande en ligne

La boutique vit sur trois pages et deux fonctions serveur.

```
commander.html                page de commande, quatre étapes
commande-confirmee.html       retour de paiement
cuisine.html                  écran cuisine (interne, non indexé)
cgv.html                      conditions de vente + tableau des allergènes
assets/data/carte.json        catalogue généré — ne pas modifier à la main
api/_panier.js                calcul du prix, côté serveur
api/_paiement.js              ouverture de la page de paiement (SumUp ou Stripe)
api/commande.js               POST : recalcule, vérifie, ouvre le paiement
api/cuisine.js                GET  : les commandes payées du service en cours
outils/carte.js               index.html → carte.json
outils/cgv.js                 carte.json → tableau des allergènes dans cgv.html
outils/test-panier.js         contrôles du calcul (npm test)
```

### La règle qui tient tout

**Le navigateur n'envoie jamais un prix.** Il envoie des identifiants de plats,
des tailles, des quantités, des suppléments. Le serveur relit chaque prix dans
`carte.json` et recalcule le total avant d'ouvrir le paiement. Modifier un
montant dans les outils de développement ne change rien à ce qui est débité —
c'est vérifié par `npm test`.

### Une seule carte, partout

`index.html` reste la seule source. `outils/carte.js` en tire `carte.json`,
qui alimente la page de commande, le calcul serveur et le tableau des
allergènes. Après avoir modifié un plat&nbsp;:

```bash
npm run carte      # régénère le catalogue et le tableau des allergènes
npm test           # vérifie que les prix tombent juste
```

Le déploiement fait les deux tout seul (`npm run build`).

### Prestataire de paiement

Le restaurant encaisse déjà par **SumUp** au comptoir. Le site utilise le
même compte&nbsp;: pas de second compte marchand à ouvrir, et les recettes du
site tombent au même endroit que celles de la boutique — une seule
réconciliation bancaire.

`api/_paiement.js` sait parler aux deux prestataires et choisit selon les
variables présentes. Passer de l'un à l'autre ne demande aucune modification
de code, seulement un changement de variables.

| Variable | Rôle | Sans elle |
|---|---|---|
| `SUMUP_API_KEY` | clé API du compte SumUp du restaurant (`sup_sk_…`) | — |
| `SUMUP_MERCHANT_CODE` | code marchand SumUp | — |
| `STRIPE_SECRET_KEY` | solution de repli si le compte bascule sur Stripe | — |
| `CUISINE_CODE` | code d'accès de l'écran cuisine | `/cuisine` répond « non configuré » |
| `SUMUP_API_BASE` | adresse de l'API SumUp — **tests seulement** | la vraie adresse SumUp |

Les variables de l'espace de gestion (`ADMIN_CODE`, `GITHUB_TOKEN`…) sont
décrites plus bas, dans « Espace de gestion ».

### Le nom de domaine

`anaspizzaoriginal.fr`, acheté chez Hostinger le 13 août 2026. Il est écrit
une seule fois, dans `outils/domaine.js`, et `SITE_URL` le remplace sans
toucher au code. Canoniques, Open Graph, données structurées, plan du site,
`robots.txt` et `llms.txt` en découlent.

**Sans « www ».** Une seule forme fait autorité, la variante `www` redirige
vers elle côté hébergeur. Deux formes qui répondent toutes les deux, ce sont
deux sites aux yeux d'un moteur, et un seul des deux est classé.

`outils/domaine.js` passe **avant-dernier** dans `npm run build`, juste avant
l'empreinte des versions. Tout ce qui écrit une URL doit tourner avant lui —
`llms.txt` était généré après et gardait donc l'ancienne adresse pendant que
les huit autres fichiers étaient à jour.

#### DNS à poser chez Hostinger

| Type | Nom | Valeur |
|---|---|---|
| `A` | `@` | `76.76.21.21` |
| `CNAME` | `www` | `cname.vercel-dns.com` |

Puis, dans Vercel → le projet → **Settings → Domains**, ajouter
`anaspizzaoriginal.fr` **et** `www.anaspizzaoriginal.fr`. Compter de quelques
minutes à quelques heures de propagation ; le certificat HTTPS est émis tout
seul ensuite.

#### La redirection du « www » se fait dans le code

Ajouter les deux domaines ne suffit pas&nbsp;: par défaut Vercel **sert le
site sur les deux**, et `www` renvoie alors une copie complète de chaque page
avec un `200`. Search Console le signale sous le libellé *« Autre page avec
balise canonique correcte »* — la canonique fait bien son travail, rien n'est
perdu, mais Google explore le site deux fois et l'on dépend d'une balise là
où une redirection serait sans ambiguïté.

La redirection est donc posée dans `vercel.json`, et non dans le tableau de
bord&nbsp;: elle est ainsi versionnée, relue en revue, et elle suit le projet
si on le redéploie ailleurs.

**Il faut deux règles, pas une.** `/:chemin+` ne couvre pas la racine, et
`/:chemin*` ne la couvre pas non plus chez Vercel : `https://www.anaspizzaoriginal.fr/`
continuait de répondre `200` alors que toutes les autres pages redirigeaient
bien. C'est-à-dire que la page la plus importante du site était la seule à
passer à travers — et un contrôle sur `/commander` seul aurait conclu que
tout allait bien.

```json
"redirects": [
  {
    "source": "/",
    "has": [{ "type": "host", "value": "www.anaspizzaoriginal.fr" }],
    "destination": "https://anaspizzaoriginal.fr/",
    "permanent": true
  },
  {
    "source": "/:chemin+",
    "has": [{ "type": "host", "value": "www.anaspizzaoriginal.fr" }],
    "destination": "https://anaspizzaoriginal.fr/:chemin+",
    "permanent": true
  }
]
```

Vérification&nbsp;: `www` doit répondre **308 sur la racine comme sur une page
profonde**. Tester les deux.

### Search Console et mesure d'audience

| Variable | Effet | Conséquence |
|---|---|---|
| `GSC_TOKEN` | balise de vérification Search Console | aucune — balise inerte, zéro cookie |
| `GA4_ID` | Google Analytics (`G-XXXXXXXXXX`) | dépose des cookies, donc bandeau |

**Search Console** : poser `GSC_TOKEN`, redéployer, valider la propriété,
soumettre `sitemap.xml`. Rien d'autre à faire.

**Analytics** : poser `GA4_ID` suffit. `outils/mesure-audience.js` s'occupe
des trois conséquences plutôt que de les laisser à faire —

1. le mode consentement de Google est déclaré **« refusé »** avant même le
   chargement de la balise, donc rien n'est déposé tant que le visiteur n'a
   pas dit oui ;
2. le bandeau de consentement apparaît, avec « Refuser » **exactement aussi
   visible** qu'« Accepter » — mêmes dimensions, même poids, comme la CNIL
   l'exige. Le refus est mémorisé comme l'acceptation : redemander à
   quelqu'un qui a dit non, c'est le harceler jusqu'à ce qu'il cède, et
   c'est précisément ce qui se fait sanctionner ;
3. la section « Cookies et traceurs » de la politique de confidentialité est
   réécrite pour décrire Analytics.

Retirer `GA4_ID` défait les trois. La page légale dit donc toujours la vérité
sur la configuration réelle, sans que personne ait à y penser.

Le lien **Cookies** du pied de page rouvre le choix à tout moment.

#### Les quatre gestes comptés

Analytics compte seul les visites, les pages et la provenance. Il ne compte
pas ce qui, dans une pizzeria, décide de la journée. `assets/js/mesure.js`
ajoute quatre événements, et quatre seulement&nbsp;:

| Événement | La question à laquelle il répond |
|---|---|
| `clic_telephone` | combien d'appels le site déclenche — la vraie conversion |
| `clic_commander` | combien ont eu l'intention de commander |
| `commande_demarree` | combien sont entrés dans le tunnel (l'écart avec le précédent dit si la page rebute) |
| `clic_itineraire` | combien viennent sur place |

Chacun porte un paramètre `emplacement` — en-tête, barre du bas, pied de
page — parce que « 40 appels » sans savoir d'où ils partent ne dit pas quel
bouton garder.

Les commandes payées ne sont **pas** comptées ici&nbsp;: elles sont déjà chez
le prestataire de paiement, avec le montant exact. Les compter deux fois,
c'est se donner deux chiffres qui finiront par diverger.

Rien n'est envoyé tant que le visiteur n'a pas accepté la mesure.

### Mise en service, le jour où la clé arrive

1. Vercel → le projet → **Settings → Environment Variables** ;
2. ajouter `SUMUP_API_KEY`, `SUMUP_MERCHANT_CODE` et `CUISINE_CODE`, sur les
   trois environnements ;
3. **Redéployer** — Vercel ne relit pas les variables sans nouveau
   déploiement, et c'est l'oubli classique ;
4. commander une pizza à emporter et payer pour de vrai. Le montant part sur
   le compte du restaurant&nbsp;: rembourser depuis SumUp après coup ;
5. ouvrir `/cuisine`, saisir le code, vérifier que la commande s'affiche.

Si l'étape 4 échoue, le client voit un message qui le renvoie au téléphone et
le détail part dans les journaux Vercel — jamais une page blanche.

Sans aucune de ces clés, la page de commande fonctionne de bout en bout et le
bouton de paiement renvoie vers le téléphone. Rien ne casse&nbsp;: le site
reste vendeur par téléphone tant que le paiement n'est pas branché.

Le compte doit rester **celui d'ANAS PIZZA**. Un compte au nom de l'agence
ferait de l'agence le vendeur&nbsp;: elle encaisserait le chiffre d'affaires
du restaurant et répondrait des litiges clients.

### Le ticket de cuisine

SumUp n'offre pas de champ de métadonnées libre comme Stripe. Le ticket
voyage donc dans le champ `description` du paiement, sous une forme dense
relue par l'écran cuisine&nbsp;:

```
LIVRAISON | 2× Tikka — Large + Merguez ; 1× Coca-Cola | Dupont 0612345678 | 3 rue des Olivettes 44000 Nantes | NOTE : sans olives
```

Une commande courante tient en 130 caractères, le format est tronqué à 380 par
sécurité, et `npm test` vérifie qu'un ticket écrit est relu à l'identique.

### Offre du mardi

Déclarée dans la constante `OFFRES` en haut d'`outils/carte.js`, appliquée par
le serveur au moment du calcul — jamais par le navigateur.

```js
{ id: 'mardi', jour: 2, finService: 2, taille: 'medium', prix: 590 }
```

- `jour` : 0 = dimanche, 2 = mardi.
- `finService: 2` : le service court jusqu'à 2h du matin, donc une commande
  passée **le mercredi à 1h relève encore du mardi**.
- `taille: 'medium'` : la remise ne touche que la taille annoncée. Mettre
  `null` l'étend à toutes les tailles — **et il faut alors corriger le texte
  de la section « Offre du mardi »** sur l'accueil, sinon la page promet une
  chose et la caisse en facture une autre.
- Les suppléments ne sont jamais remisés, les boissons et desserts non plus.
- Le minimum de livraison se juge sur le prix **réellement payé** : trois
  pizzas à 5,90 € ne suffisent pas à atteindre 10 €.

Le bandeau rouge en tête de la carte, les prix barrés et la ligne
« X € économisés » du récapitulatif apparaissent tout seuls le jour dit.

### Zone de livraison, minimum, frais

Tout est dans la constante `LIVRAISON` en haut d'`outils/carte.js`&nbsp;:
codes postaux desservis, minimum de commande, frais, délai annoncé. Un code
postal absent de la liste est refusé par le serveur, pas seulement masqué dans
la page.

### Écran cuisine

`/cuisine` affiche les commandes payées depuis 11h (ou depuis la veille 11h
si l'on est entre minuit et 3h). Il se rafraîchit toutes les quinze secondes
et sonne à chaque nouvelle commande. Une commande marquée préparée passe en
bas de l'écran et le reste après rechargement.

Aucune base de données&nbsp;: les commandes sont relues directement chez
Stripe, qui les conserve déjà. Une base de plus serait une base à sauvegarder,
à sécuriser et à payer pour stocker ce qui existe ailleurs.

### Envoyer les commandes sur la caisse SumUp

Le restaurant a son propre écran de cuisine SumUp, fixé au mur. Deux écrans à
surveiller, c'est un écran de trop&nbsp;: les commandes du site peuvent être
versées dans la caisse, d'où elles partent seules sur cet écran-là.

Attention, ce sont deux API différentes. Celle qui encaisse (`api.sumup.com`)
ignore tout des commandes. Celle qui tient les ventes et l'écran de cuisine
est l'ancienne Goodtill, `api.thegoodtill.com`, et elle exige un en-tête
`Vendor-Id` que SumUp délivre à la demande&nbsp;: écrire à
`pos.support.uk.ie@sumup.com` en donnant le code marchand. Demander au passage
un compte de démonstration, pour ne jamais essayer sur la caisse du service.

| Variable | Rôle | Sans elle |
|---|---|---|
| `POS_SUBDOMAIN` | sous-domaine du magasin (celui de l'adresse du back-office) | — |
| `POS_USER` / `POS_PASSWORD` | compte **administrateur ou propriétaire**&nbsp;; un compte « opérateur » est refusé par l'API | — |
| `POS_VENDOR_ID` | l'en-tête délivré par SumUp | rien n'est tenté, le site encaisse comme avant |
| `POS_OUTLET_ID` | seulement si le magasin a plusieurs points de vente | l'unique point de vente |
| `POS_TVA` | taux appliqué aux lignes, en toutes lettres&nbsp;: `10` | `10` |
| `POS_RATTRAPAGE_CLE` | protège `/api/pos-rattrapage` | l'adresse répond « non configuré » |

Tant que les quatre premières manquent, tout ce chemin reste éteint&nbsp;: pas
un appel réseau, pas une ligne de journal, aucun risque pour la commande.

**Le versement passe par une tâche planifiée**, `/api/pos-rattrapage`, à
appeler chaque minute avec la clé (`?cle=…` ou un en-tête `Authorization`).
Elle compare les commandes payées du service à celles que la caisse dit déjà
avoir, et n'envoie que la différence&nbsp;: la relancer dix fois n'envoie rien
en double.

C'est volontairement une tâche, et non un envoi au moment du paiement. Le seul
instant où le serveur apprend qu'un paiement a abouti, c'est le retour du
client sur la page de confirmation&nbsp;; un client qui ferme l'onglet en
sortant de la page bancaire — ce qui arrive tous les jours — et la commande
n'arriverait jamais en cuisine.

Ce qui part en caisse&nbsp;: les articles en lignes lisibles à 0,00&nbsp;€,
puis une ligne qui porte la totalité de la somme. La règle de l'API veut que
les paiements égalent les lignes au centime, et notre ticket ne transporte pas
le prix de chaque article — seulement le total. La cuisine lit donc sa
commande article par article, la caisse encaisse le bon montant, et ce qu'on
y perd est la ventilation par plat dans les rapports.

## Espace de gestion — `/admin`

L'écran depuis lequel le restaurant tient sa boutique sans nous&nbsp;: fermer
les commandes, retirer un plat parti, changer un prix, remplacer une photo.

### Deux profils, deux codes

| Profil | Variable | Ce qu'il peut faire |
|---|---|---|
| Propriétaire du site | `ADMIN_CODE` | tout |
| Gérant du restaurant | `ADMIN_CODE_GERANT` | tout |

Les deux profils sont ouverts. La bride qui limitait le gérant à
l'exploitation a été levée&nbsp;: elle protégeait le prestataire, pas le
restaurant, et le vrai levier n'a jamais été là — c'est le propriétaire qui
détient les codes, qui peut les changer et qui peut suspendre la boutique en
un appui.

Le garde-fou utile est ailleurs, et il tient tout seul&nbsp;: chaque
modification est un commit signé dans le dépôt, avec son auteur, sa date et
son avant/après. Un prix cassé se retrouve et se défait en lisant
l'historique — ce qu'aucun panneau de contrôle classique ne donne.

`ADMIN_EDITION=0` remet la bride si le besoin revient&nbsp;: le gérant retombe
alors sur l'exploitation seule (ouvrir, fermer, ruptures, chiffre du jour).

Le contrôle est fait par le serveur, pas par l'écran&nbsp;: les blocs cachés
ne sont que du rangement, un appel direct à `/api/admin` est refusé de la
même façon (`outils/test-admin.js` le vérifie).

### Où sont rangées les décisions du soir

Dans un seul fichier, `assets/data/pilotage.json`, écrit par l'API de GitHub.
Le dépôt sert de base de données&nbsp;: versionné, sauvegardé partout, gratuit,
et une erreur de prix se défait en regardant l'historique.

| Variable | Rôle | Sans elle |
|---|---|---|
| `GITHUB_TOKEN` | jeton *fine-grained*, droit **Contents : read & write** sur ce dépôt seul | l'espace reste consultable, rien ne s'enregistre |
| `GITHUB_DEPOT` | `utilisateur/depot` | idem |
| `GITHUB_BRANCHE` | branche visée | `main` |
| `GITHUB_API_BASE` | adresse de l'API — **tests seulement** | la vraie adresse GitHub |

Deux sortes de changements, deux traitements&nbsp;:

- **Ruptures et fermeture des commandes** — relues par l'API toutes les
  quinze secondes, pas au déploiement&nbsp;: une rupture déclarée au comptoir
  vaut sur le site dans le quart de minute. Leurs commits portent
  `[skip ci]`&nbsp;; sans ça, six ruptures un samedi soir déclencheraient six
  déploiements inutiles.
- **Prix, livraison, téléphone, e-mail** — la page de commande les applique
  aussitôt, mais ils sont aussi écrits dans la vitrine&nbsp;: carte de
  l'accueil, FAQ, encart livraison, données lues par Google, pied de page de
  chaque page. Ceux-là déclenchent un déploiement, pendant lequel
  `outils/vitrine.js` réécrit la vitrine à partir du pilotage — horaires,
  textes, adresse et zone compris. Les phrases qu'il remplace sont listées
  dans le script&nbsp;; si quelqu'un reformule l'une d'elles dans une page,
  `outils/test-vitrine.js` échoue au lieu de laisser la phrase figée. Comptez une à
  deux minutes, l'écran le dit.

  Avant ça, l'accueil annonçait la Tomate large à 10,90 € des semaines après
  que le gérant l'eut passée à 14,90 € — la commande, elle, facturait juste.
  `outils/test-vitrine.js` vérifie que chaque prix affiché est celui facturé.

  Le dépôt garde toujours les valeurs d'origine&nbsp;: `outils/vitrine.js` ne
  tourne que sur l'hébergeur (ou avec `VITRINE=1`, sans jamais commiter le
  résultat). Sinon un prix piloté deviendrait le prix d'origine, et le bouton
  « revenir au prix de la carte » ne ramènerait plus nulle part.

Les **photos** passent aussi par le déploiement&nbsp;: elles sont écrites dans
`assets/img/plats/<plat>.jpg` et doivent être converties.

Si GitHub ne répond pas, le site continue de prendre les commandes avec la
carte telle qu'elle est déployée. Une panne d'outil de gestion ne ferme pas
le restaurant.

### Ce que le gérant voit

- **Le service** — un bouton pour suspendre les commandes en ligne à toute
  heure, avec un motif affiché au client, et le chiffre encaissé en ligne
  depuis l'ouverture du service.
- **Ce qui n'est plus disponible** — les 58 plats, un appui pour retirer,
  un second pour remettre. Le plat disparaît de la carte de commande, et une
  commande qui le contiendrait encore est refusée côté serveur.
- **Les prix** — un prix par famille de pizzas et par taille (modifier
  « Base sauce tomate — Large » modifie les douze pizzas de la famille), un
  prix par entrée, dessert et boisson, un par groupe de suppléments. Chaque
  prix modifié affiche un bouton qui le ramène à celui de la carte.
- **La carte** — ajouter un plat, le renommer, changer ses ingrédients ou
  son étiquette, le retirer. L'espace modifie `index.html` lui-même, via
  `api/_carte-source.js`, et fait relire le résultat par `outils/carte.js`
  avant de publier : une modification qui casserait la carte est refusée
  devant le gérant, pas une minute plus tard dans la construction. Chaque plat
  porte un `data-plat` fixe&nbsp;: renommé, il garde son prix piloté, ses
  ruptures et sa photo. Un plat ajouté sans photo affiche une illustration
  commune (`_pizza.svg`, `_plat.svg`) que sa photo remplace dès qu'elle est
  envoyée. Les allergènes se recalculent à partir des ingrédients.
- **La livraison** — minimum de commande, frais, et communes livrées (une
  par ligne). Le serveur refuse tout code postal absent de la liste&nbsp;; la
  commande à emporter, elle, ne dépend jamais de la zone.
- **Les horaires** — jour par jour (ouvert ou fermé, de quelle heure à
  quelle heure), et les créneaux de livraison et d'emporter. Une commande
  n'est acceptée que dans le créneau de son mode ET pendant l'ouverture de
  la salle&nbsp;; une nuit qui passe minuit appartient à la veille. Tant que
  les jours n'ont pas été réglés, seuls les créneaux comptent, comme avant.
- **Les textes** — l'accroche de l'accueil, « La maison », et une annonce
  du moment en haut de l'accueil, cachée quand elle est vide.
- **Les coordonnées** — téléphone, e-mail, adresse. Après un déménagement,
  les coordonnées GPS sont retirées des données Google plutôt que laissées
  fausses, et les phrases qui décrivent l'ancien quartier aussi.
- **Les photos** — les quatre du restaurant (accueil, devanture, salle,
  pizzas) et les 58 plats. La photo est réduite dans le navigateur avant
  l'envoi&nbsp;: une photo de téléphone brute pèse quatre mégaoctets pour un
  affichage sur 720&nbsp;pixels. Seul le JPEG est accepté, et ce n'est pas de
  la paresse&nbsp;: l'étape de construction retient le premier fichier trouvé
  pour un nom donné, donc un `tikka.png` déposé à côté d'un `tikka.jpg`
  existant ne remplacerait rien — le `.jpg` gagnerait au tri et la nouvelle
  photo serait ignorée sans un mot. Une seule extension, et le fichier est
  toujours écrasé.

## Modifier la carte

Chaque plat est un bloc autonome dans `index.html` :

```html
<article class="item">
  <p class="item__top">
    <span class="item__name">Nom de la pizza</span>
    <span class="badge badge--veg">Végé</span>   <!-- optionnel -->
  </p>
  <p class="item__desc">Liste des ingrédients.</p>
</article>
```

Badges disponibles : `badge--veg` (végétarien), `badge--hot` (piquant),
`badge--star` (best-seller / signature). La recherche et les filtres
fonctionnent automatiquement sur le texte des plats — aucune configuration.

### Essayer une commande hors des heures d'ouverture

`essaiJusqua`, dans le bloc `LIVRAISON` d'`outils/carte.js`, ouvre les deux
créneaux quelle que soit l'heure — le seul moyen d'essayer une livraison à
quatre heures du matin.

C'est une **date de fin**, pas un interrupteur, et c'est délibéré : un
interrupteur s'oublie, et une boutique laissée ouverte la nuit prend de
vraies commandes que personne ne prépare. Mettez la prochaine heure
d'ouverture normale — passé ce moment, l'essai ne donne plus rien que
l'horaire ne donnait déjà, et il n'y a aucun trou entre les deux.

`null` pour revenir au fonctionnement normal sans attendre.

## Modifier les horaires

Trois endroits à garder synchronisés :

- **l'affichage** : tableau `.hours` dans `index.html` ;
- **la prise de commande** : bloc `creneaux` d'`outils/carte.js`, seul juge
  de ce que le serveur accepte ;
- **les moteurs** : bloc `openingHoursSpecification` du JSON-LD dans `<head>`.

La pastille « Ouvert / Fermé » du bandeau d'accueil a été retirée&nbsp;: elle
accueillait par « Fermé » un visiteur venu regarder la carte à 3h du matin,
et le premier mot du site ne doit pas être celui-là. Les horaires restent
dans « Infos & horaires », là où on les cherche.

## Aperçu en local

```bash
python3 -m http.server 8000
# puis ouvrir http://localhost:8000
```

## Charte graphique

Les couleurs sont relevées sur la devanture et la salle du restaurant, et
déclarées une seule fois en haut de `assets/css/styles.css` :

| Jeton       | Valeur    | Origine                          |
|-------------|-----------|----------------------------------|
| `--navy-800`  | `#1C2B3E` | Bleu du panneau de l'enseigne          |
| `--orange`    | `#F4650F` | Orange des murs de la salle            |
| `--red`       | `#D0202A` | Rouge du logo rond                     |
| `--brand-gold`| `#EFAA3C` | Doré du « PIZZA » de l'enseigne        |
| `--gold`      | `#F5B325` | Jaune des titres de la carte           |
| `--cream`     | `#F6F1E7` | Blanc cassé du lettrage                |

Le logotype reprend la composition du panneau : « Anas » en serif crème,
« PIZZA » en doré, « — ORIGINAL — » en dessous entre deux filets.

Chaque section porte un thème (`t-cream`, `t-orange`, `t-red`) qui redéfinit
localement `--bg`, `--fg`, `--rule` et `--surface`. Pour changer l'ambiance
d'une section, il suffit de changer sa classe — aucun autre style à toucher.

## Accessibilité & performances

- Mobile-first, testé de 320 px à 1600 px de large.
- Barre d'action fixe (Appeler / Livraison / Itinéraire) sur mobile.
- Toutes les animations sont désactivées si le visiteur a activé
  « réduire les animations » (`prefers-reduced-motion`).
- Polices auto-hébergées : aucune requête vers Google Fonts, donc aucun
  transfert d'adresse IP vers un tiers — et aucun bandeau cookies nécessaire.
- Feuille de style d'impression : la carte reste lisible sur papier.
