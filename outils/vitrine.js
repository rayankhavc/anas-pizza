/* ==========================================================================
   La vitrine suit ce que le gérant règle.
   --------------------------------------------------------------------------
   L'espace de gestion enregistre les prix, les frais de livraison et les
   coordonnées dans assets/data/pilotage.json. La page de commande le relit
   à chaque visite : elle a toujours facturé juste. Mais la vitrine — la
   carte de l'accueil, la FAQ, l'encart livraison, les données lues par
   Google, le téléphone en bas de chaque page — est écrite en dur dans les
   fichiers, et personne ne la mettait à jour.

   Résultat, constaté en décembre 2026 : le gérant avait passé la Tomate
   large à 14,90 €, la commande la facturait 14,90 €, et l'accueil continuait
   d'annoncer 10,90 €. Un client qui choisit sur la carte et découvre un
   autre prix au panier pense qu'on le trompe. Et l'encart livraison
   affichait 1 € de frais, la FAQ 2,99 €, la commande 2,45 € : trois chiffres
   pour une seule réalité.

   Ce script réécrit la vitrine à chaque construction du site, à partir du
   pilotage. Les changements de prix, de livraison et de coordonnées
   déclenchent désormais cette construction (api/_pilotage.js) : une à deux
   minutes après le geste du gérant, tout le site dit la même chose.

   ── Ce qu'il ne fait pas en local ───────────────────────────────────────────
   Il ne tourne que sur l'hébergeur (VERCEL=1), ou quand on le force avec
   VITRINE=1. Ce n'est pas une précaution de confort :

   - index.html est la source des prix d'origine (outils/carte.js la lit).
     Si un prix piloté y était écrit puis commité, il deviendrait le prix
     d'origine, et le bouton « revenir au prix de la carte » de l'admin ne
     ramènerait plus nulle part ;
   - les coordonnées se remplacent en cherchant les valeurs d'origine dans
     les fichiers. Une fois remplacées et commitées, il n'y aurait plus rien
     à chercher au changement suivant, et il échouerait sans bruit.

   Les fichiers du dépôt gardent donc toujours les valeurs d'origine ; seule
   la copie déployée porte celles du jour.

   ── Sa place dans la chaîne ────────────────────────────────────────────────
   Après outils/carte.js, qui doit lire les prix d'origine dans index.html.
   Après outils/llms.js et les générateurs de pages, dont il corrige aussi
   les coordonnées. Avant outils/domaine.js et outils/versions.js : il
   modifie des scripts, leur empreinte doit être calculée après lui.
   ========================================================================== */
'use strict';

const fs = require('fs');
const path = require('path');

const {
  normaliser, cleTaille, clePlat, cleSupp, prixPilote, livraisonPilotee,
  coordonnees, COORDONNEES, telLisible, telInternational
} = require('../api/_pilotage');
const { plats: lirePlats } = require('./carte');

const euros = (c) => (c / 100).toFixed(2).replace('.', ',') + ' €';
const decimal = (c) => (c / 100).toFixed(2);

/* Comment la FAQ nomme chaque famille de pizzas. Une famille absente d'ici
   garde son nom de carte : rien ne casse, la phrase est juste moins jolie. */
const FAMILLES = {
  tomate: 'base tomate',
  creme: 'base crème fraîche',
  originale: 'sauce originale',
  signature: 'signature',
  tradition: 'traditionnelles',
  veggie: 'végétariennes'
};

/* Le texte qui précède les prix dans les rubriques lues par Google. Les prix
   eux-mêmes sont recalculés ; ce texte-là ne change pas. */
const INTROS_GOOGLE = {
  tomate: 'Pizzas sur base sauce tomate.',
  creme: 'Pizzas sur base crème fraîche.',
  originale: 'Sauces curry, barbecue, algérienne, chili thaï.',
  signature: 'Les créations de la maison.',
  tradition: 'Les classiques.',
  veggie: '',
  snacks: 'Mozzarella sticks, wings, nuggets, maxi tenders.',
  desserts: 'Gâteau amandes et Daim, tiramisu, brownie.',
  boissons: 'Sodas, Lipton Ice Tea, Tropico et eau.'
};
// Le nom des rubriques dans les données Google, quand il diffère de la carte.
const NOMS_GOOGLE = { snacks: 'Finger food', desserts: 'Desserts', boissons: 'Boissons' };

/* -------------------------------------------------------------------------- */
/* Les prix en vigueur                                                         */
/* -------------------------------------------------------------------------- */

/**
 * La carte telle qu'elle est facturée aujourd'hui : prix d'origine, remplacés
 * par ceux du pilotage quand le gérant en a posé un.
 */
function carteEnVigueur(carte, pilotage) {
  const prix = (cle, origine) => prixPilote(pilotage, cle) || origine;
  return {
    categories: carte.categories.map((cat) => ({
      id: cat.id,
      nom: cat.nom,
      type: cat.type,
      tailles: (cat.tailles || []).map((t) => ({
        id: t.id, nom: t.nom, prix: prix(cleTaille(cat.id, t.id), t.prix)
      })),
      plats: cat.plats.map((p) => ({
        id: p.id, nom: p.nom,
        prix: cat.type === 'pizza' ? null : prix(clePlat(p.id), p.prix)
      }))
    })),
    supplements: carte.supplements.map((g) => ({
      id: g.id, nom: g.nom, prix: prix(cleSupp(g.id), g.prix)
    })),
    livraison: livraisonPilotee(pilotage, carte.livraison || {})
  };
}

/* -------------------------------------------------------------------------- */
/* Les phrases que la vitrine écrit                                            */
/* -------------------------------------------------------------------------- */

/** Le plus petit prix d'une taille donnée, toutes familles de pizzas. */
function minTaille(v, rang) {
  const prix = v.categories
    .filter((c) => c.type === 'pizza' && c.tailles[rang])
    .map((c) => c.tailles[rang].prix);
  return prix.length ? Math.min.apply(null, prix) : null;
}

/**
 * La réponse « combien coûte une pizza », rédigée à partir des prix.
 *
 * Elle regroupe les familles qui ont exactement les mêmes prix, et seulement
 * celles-là. L'ancienne phrase disait « tomate et crème fraîche sont à
 * 10,90 € » : vrai le jour où elle a été écrite, faux dès que le gérant
 * change l'une sans l'autre. Ici, un regroupement n'existe que s'il est vrai.
 */
function phrasePrix(v) {
  const groupes = [];
  for (const c of v.categories) {
    if (c.type !== 'pizza' || !c.tailles.length) continue;
    const signature = c.tailles.map((t) => t.prix).join('/');
    let g = groupes.find((x) => x.signature === signature);
    if (!g) { g = { signature, tailles: c.tailles, noms: [] }; groupes.push(g); }
    g.noms.push(FAMILLES[c.id] || c.nom.toLowerCase());
  }
  const liste = (noms) => noms.length === 1 ? noms[0]
    : noms.slice(0, -1).join(', ') + ' et ' + noms[noms.length - 1];
  return groupes.map((g) => {
    const prix = g.tailles.map((t) => euros(t.prix) + ' en ' + t.nom.toLowerCase());
    return 'Les pizzas ' + liste(g.noms) + ' sont à ' + liste(prix) + '.';
  }).join(' ');
}

/** « Fromage + 1,90 € · Viande + 2,45 € · Légumes & œuf + 1,50 € » */
function phraseSupplements(v) {
  return v.supplements.map((g) => {
    const nom = g.nom.replace(/^Supplément\s+/i, '');
    return nom.charAt(0).toUpperCase() + nom.slice(1) + ' + ' + euros(g.prix);
  }).join(' · ').replace(/&/g, '&amp;');
}

/** La valeur de chaque marqueur data-vitrine posé dans les pages. */
function marqueurs(v) {
  const depart = minTaille(v, 0);
  return {
    'prix-depart': depart ? euros(depart) : null,
    'livraison-minimum': euros(v.livraison.minimum),
    'livraison-frais': euros(v.livraison.frais),
    'faq-prix': phrasePrix(v),
    supplements: phraseSupplements(v)
  };
}

/* -------------------------------------------------------------------------- */
/* Réécriture d'index.html                                                     */
/* -------------------------------------------------------------------------- */

/**
 * Les prix de la carte de l'accueil.
 *
 * On parcourt les rubriques exactement comme outils/carte.js, avec sa propre
 * fonction de lecture des plats : un plat reçoit ici le prix du plat que
 * carte.js a lu au même rang. Deux lectures écrites séparément finiraient
 * par diverger, et un prix atterrirait sur le mauvais plat.
 */
function reecrireCarte(html, v) {
  const parId = new Map(v.categories.map((c) => [c.id, c]));
  const suppParId = new Map(v.supplements.map((g) => [g.id, g]));

  return html.replace(
    /(<div class="menu-cat" data-cat="([a-z-]+)">)([\s\S]*?)(?=<div class="menu-cat" data-cat=|<p class="menu-foot")/g,
    (tout, ouverture, id, corps) => {
      const cat = parId.get(id);
      const estSupp = id === 'supplements';
      if (!cat && !estSupp) return tout;

      // prix par taille : « Medium 7,90 € »
      if (cat) {
        corps = corps.replace(/(price-tag"><span>([^<]*)<\/span><b>)([^<]*)(<\/b>)/g,
          (m, avant, nomTaille, ancien, apres) => {
            const t = cat.tailles.find((x) => x.nom === nomTaille.trim());
            return t ? avant + euros(t.prix) + apres : m;
          });
      }

      // prix à l'unité : plats et suppléments, dans l'ordre de lecture
      const lus = lirePlats(corps);
      let rang = 0;
      corps = corps.replace(/<article class="item">[\s\S]*?<\/article>/g, (article) => {
        if (!/class="item__name">/.test(article)) return article;
        const lu = lus[rang++];
        if (!lu || typeof lu.prix !== 'number') return article;
        const p = estSupp ? suppParId.get(lu.id)
          : (cat.plats.find((x) => x.id === lu.id) || {});
        if (!p || typeof p.prix !== 'number') return article;
        return article.replace(/(class="item__price">)(\+ )?[^<]*(<\/span>)/,
          (m, avant, plus, apres) => avant + (plus || '') + euros(p.prix) + apres);
      });

      return ouverture + corps;
    });
}

/** Les éléments marqués data-vitrine="…" reçoivent leur valeur du jour. */
function reecrireMarqueurs(html, valeurs) {
  return html.replace(
    /(<(\w+)\b[^>]*\bdata-vitrine="([a-z-]+)"[^>]*>)([\s\S]*?)(<\/\2>)/g,
    (tout, ouverture, balise, nom, ancien, fermeture) => {
      const v = valeurs[nom];
      return v == null ? tout : ouverture + v + fermeture;
    });
}

/** Texte lisible d'un fragment HTML, pour les réponses lues par Google. */
function texte(fragment) {
  return fragment.replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ').trim();
}

/**
 * Les données structurées lues par Google.
 *
 * Google exige que les réponses de FAQ balisées soient celles que le
 * visiteur lit. Plutôt que de tenir deux textes à jour, on recopie ici la
 * FAQ visible, une fois ses montants remplacés : elles ne peuvent plus
 * diverger.
 */
function reecrireDonneesGoogle(html, v, coord) {
  return html.replace(
    /(<script type="application\/ld\+json">)([\s\S]*?)(<\/script>)/,
    (tout, ouverture, json, fermeture) => {
      let d;
      try { d = JSON.parse(json); } catch (e) {
        console.warn('[vitrine] données structurées illisibles, laissées telles quelles');
        return tout;
      }
      const noeuds = Array.isArray(d['@graph']) ? d['@graph'] : [d];

      for (const n of noeuds) {
        const types = [].concat(n['@type'] || []);

        if (types.indexOf('Restaurant') !== -1) {
          n.telephone = coord.international;
          n.email = coord.email;
          for (const a of [].concat(n.potentialAction || [])) {
            const ps = a.priceSpecification;
            if (ps && ps['@type'] === 'DeliveryChargeSpecification') {
              ps.price = decimal(v.livraison.frais);
              if (ps.eligibleTransactionVolume) {
                ps.eligibleTransactionVolume.minPrice = decimal(v.livraison.minimum);
              }
            }
          }
        }

        if (types.indexOf('Menu') !== -1) {
          n.hasMenuSection = v.categories.map((c) => {
            let prix;
            if (c.type === 'pizza') {
              prix = c.tailles.map((t) => t.nom + ' ' + euros(t.prix)).join(' · ');
            } else {
              const tous = c.plats.map((p) => p.prix).filter((x) => x > 0);
              const min = Math.min.apply(null, tous);
              const max = Math.max.apply(null, tous);
              prix = min === max ? euros(min) : 'De ' + euros(min) + ' à ' + euros(max);
            }
            const intro = INTROS_GOOGLE[c.id] || '';
            return {
              '@type': 'MenuSection',
              name: NOMS_GOOGLE[c.id] || c.nom,
              description: (intro ? intro + ' ' : '') + prix
            };
          });
        }

        if (types.indexOf('FAQPage') !== -1 && Array.isArray(n.mainEntity)) {
          const reponses = [];
          const re = /<details class="faq__item">[\s\S]*?<div class="faq__body">([\s\S]*?)<\/div>\s*<\/details>/g;
          let m;
          while ((m = re.exec(html))) reponses.push(texte(m[1]));
          // Même nombre de questions des deux côtés, sinon on ne devine pas
          // laquelle va avec laquelle : on laisse en l'état.
          if (reponses.length === n.mainEntity.length) {
            n.mainEntity.forEach((q, i) => {
              if (q.acceptedAnswer) q.acceptedAnswer.text = reponses[i];
            });
          } else {
            console.warn('[vitrine] FAQ visible (' + reponses.length + ') et FAQ Google (' +
              n.mainEntity.length + ') ne se correspondent pas : FAQ Google inchangée');
          }
        }
      }
      return ouverture + '\n' + JSON.stringify(d, null, 2) + '\n' + fermeture;
    });
}

/* -------------------------------------------------------------------------- */
/* Les coordonnées, dans tous les fichiers servis                              */
/* -------------------------------------------------------------------------- */

/* Les trois formes du numéro qu'on trouve dans les pages, et l'adresse. Une
   forme qui manque à cette liste est une forme qui garderait l'ancien
   numéro : outils/test-vitrine.js vérifie qu'il n'en reste aucune. */
function remplacements(coord) {
  const d = COORDONNEES.telephone;
  const r = [];
  if (coord.telephone !== d) {
    r.push([telInternational(d), coord.international]);   // avant la forme courte
    r.push([telLisible(d), coord.lisible]);
    r.push([d, coord.telephone]);
  }
  if (coord.email !== COORDONNEES.email) r.push([COORDONNEES.email, coord.email]);
  return r;
}

/** Les fichiers que le visiteur reçoit et qui peuvent citer les coordonnées. */
function fichiersServis(racine) {
  const out = [];
  for (const f of fs.readdirSync(racine)) {
    if (/\.(html|txt|xml)$/.test(f)) out.push(path.join(racine, f));
  }
  const js = path.join(racine, 'assets/js');
  if (fs.existsSync(js)) {
    for (const f of fs.readdirSync(js)) if (/\.js$/.test(f)) out.push(path.join(js, f));
  }
  return out;
}

/* -------------------------------------------------------------------------- */

/**
 * Applique le pilotage à la vitrine.
 * @param {Object} [o]
 * @param {string} [o.racine]    dossier du site (le dépôt par défaut)
 * @param {Object} [o.pilotage]  sinon lu dans assets/data/pilotage.json
 * @returns {{fichiers:number, remplacements:number}}
 */
function appliquer(o) {
  const opts = o || {};
  const racine = opts.racine || path.join(__dirname, '..');
  const lireJson = (rel) => JSON.parse(fs.readFileSync(path.join(racine, rel), 'utf8'));

  let pilotage = opts.pilotage;
  if (!pilotage) {
    try { pilotage = lireJson('assets/data/pilotage.json'); } catch (e) { pilotage = {}; }
  }
  pilotage = normaliser(pilotage);

  const v = carteEnVigueur(lireJson('assets/data/carte.json'), pilotage);
  const coord = coordonnees(pilotage);

  // 1. l'accueil : carte, marqueurs, puis données Google (qui relisent la FAQ)
  const accueil = path.join(racine, 'index.html');
  let html = fs.readFileSync(accueil, 'utf8');
  html = reecrireCarte(html, v);
  html = reecrireMarqueurs(html, marqueurs(v));
  html = reecrireDonneesGoogle(html, v, coord);
  fs.writeFileSync(accueil, html);

  // 2. les coordonnées, partout
  const r = remplacements(coord);
  let fichiers = 0;
  let total = 0;
  if (r.length) {
    for (const f of fichiersServis(racine)) {
      let s = fs.readFileSync(f, 'utf8');
      let n = 0;
      for (const [ancien, neuf] of r) {
        const morceaux = s.split(ancien);
        n += morceaux.length - 1;
        s = morceaux.join(neuf);
      }
      if (n) { fs.writeFileSync(f, s); fichiers++; total += n; }
    }
  }
  return { fichiers, remplacements: total, coordonnees: coord, livraison: v.livraison };
}

if (require.main === module) {
  if (process.env.VERCEL !== '1' && process.env.VITRINE !== '1') {
    console.log('[vitrine] en local : vitrine laissée aux valeurs d’origine ' +
      '(VITRINE=1 pour forcer — sans jamais commiter le résultat).');
    process.exit(0);
  }
  try {
    const r = appliquer();
    console.log('[vitrine] prix et livraison (' + euros(r.livraison.minimum) + ' min, ' +
      euros(r.livraison.frais) + ' de frais) appliqués à l’accueil ; coordonnées ' +
      r.coordonnees.lisible + ' / ' + r.coordonnees.email +
      (r.remplacements ? ' — ' + r.remplacements + ' remplacement(s) dans ' + r.fichiers + ' fichier(s).' : ' — d’origine.'));
  } catch (e) {
    // Une vitrine en retard vaut mieux qu'un site qui ne se déploie plus : le
    // prix facturé, lui, reste juste dans tous les cas.
    console.error('[vitrine] ÉCHEC, vitrine laissée telle quelle : ' + e.message);
  }
}

module.exports = { appliquer, carteEnVigueur, phrasePrix, phraseSupplements, marqueurs,
  reecrireCarte, reecrireMarqueurs, reecrireDonneesGoogle, remplacements };
