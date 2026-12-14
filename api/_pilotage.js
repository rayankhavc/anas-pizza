/* ==========================================================================
   Le pilotage du restaurant — ce que le gérant peut changer sans nous.
   --------------------------------------------------------------------------
   Un site statique n'a pas de base de données, et c'est voulu : une base de
   plus serait une base à sauvegarder, à sécuriser et à payer. Mais un
   restaurant a besoin de changer trois choses à toute heure — « je n'ai plus
   de saumon », « je ferme ce soir », « la large passe à 16,90 » — et ces
   trois choses ne peuvent pas attendre qu'on ouvre un éditeur de code.

   Le magasin retenu est le dépôt lui-même. Un seul fichier JSON,
   assets/data/pilotage.json, écrit par l'API de GitHub. Ce choix a trois
   qualités qu'aucune base ne donne gratuitement :
   - il est versionné : chaque changement de prix a un auteur et une date,
     et se défait en un clic si le gérant s'est trompé ;
   - il est déjà sauvegardé, sur toutes les machines qui ont cloné le dépôt ;
   - il ne coûte rien et ne tombe pas en panne séparément du site.

   La lecture ne passe pas par le fichier déployé mais par l'API de GitHub,
   avec un cache de quinze secondes. La différence est celle-ci : le fichier
   déployé n'existe qu'après un redéploiement, soit une bonne minute. Un plat
   en rupture doit disparaître de la carte en quelques secondes, pas à la fin
   d'un déploiement. Si GitHub ne répond pas, on retombe sur le fichier
   déployé, puis sur des valeurs neutres — le site prend les commandes dans
   tous les cas.
   ========================================================================== */
'use strict';

const CACHE_MS = 15000;

/* Le fichier embarqué au déploiement : filet de sécurité si GitHub est
   injoignable. require() plutôt que readFileSync pour qu'il soit tracé comme
   une dépendance et embarqué dans le paquet de la fonction. */
let EMBARQUE = null;
try {
  EMBARQUE = require('../assets/data/pilotage.json');
} catch (e) { /* pas encore de pilotage : les valeurs neutres suffisent */ }

const NEUTRE = {
  service: { ouvert: true, motif: '' },
  ruptures: [],
  prix: {},
  livraison: {},
  etablissement: {},
  horaires: {},
  textes: {},
  zone: null,
  maj: null,
  par: null
};

/** Un pilotage complet, quelles que soient les clés manquantes à la source. */
function normaliser(brut) {
  const p = (brut && typeof brut === 'object') ? brut : {};
  const s = (p.service && typeof p.service === 'object') ? p.service : {};
  return {
    service: {
      ouvert: s.ouvert !== false,
      motif: String(s.motif || '').slice(0, 160)
    },
    ruptures: Array.isArray(p.ruptures) ? p.ruptures.map(String) : [],
    prix: (p.prix && typeof p.prix === 'object') ? p.prix : {},
    livraison: (p.livraison && typeof p.livraison === 'object') ? p.livraison : {},
    etablissement: (p.etablissement && typeof p.etablissement === 'object') ? p.etablissement : {},
    horaires: (p.horaires && typeof p.horaires === 'object') ? p.horaires : {},
    textes: (p.textes && typeof p.textes === 'object') ? p.textes : {},
    zone: Array.isArray(p.zone) ? p.zone : null,
    maj: p.maj || null,
    par: p.par || null
  };
}

/* --------------------------------------------------------------------------
   Accès à GitHub
   -------------------------------------------------------------------------- */

// Lu à l'appel, jamais au chargement du module : une variable d'environnement
// lue à l'import fige la valeur d'avant, et l'ordre des require() décide alors
// du comportement. On s'est déjà fait prendre une fois.
function reglagesGit() {
  const jeton = process.env.GITHUB_TOKEN || '';
  const depot = process.env.GITHUB_DEPOT || '';
  if (!jeton || !/^[\w.-]+\/[\w.-]+$/.test(depot)) return null;
  return {
    jeton,
    depot,
    branche: process.env.GITHUB_BRANCHE || 'main',
    base: process.env.GITHUB_API_BASE || 'https://api.github.com'
  };
}

/** Le pilotage peut-il être modifié ? Sinon l'espace admin reste en lecture. */
function ecritureDisponible() { return reglagesGit() !== null; }

function enTetes(g) {
  return {
    Authorization: 'Bearer ' + g.jeton,
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'anas-pizza'
  };
}

/**
 * Lit un fichier du dépôt.
 * @returns {{contenu: Buffer, sha: string}|null} null si le fichier n'existe pas
 */
async function lireFichier(chemin) {
  const g = reglagesGit();
  if (!g) throw new Error('GITHUB_TOKEN ou GITHUB_DEPOT absent');

  const url = g.base + '/repos/' + g.depot + '/contents/' + chemin +
    '?ref=' + encodeURIComponent(g.branche);
  const r = await fetch(url, { headers: enTetes(g) });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error('GitHub ' + r.status + ' à la lecture de ' + chemin);

  const d = await r.json();
  return { contenu: Buffer.from(d.content || '', 'base64'), sha: d.sha };
}

/**
 * Écrit un fichier dans le dépôt. Le sha attendu évite d'écraser une
 * modification faite entre-temps : GitHub refuse alors avec un 409, et
 * l'appelant relit avant de réessayer.
 */
async function ecrireFichier(chemin, contenu, message, sha) {
  const g = reglagesGit();
  if (!g) throw new Error('GITHUB_TOKEN ou GITHUB_DEPOT absent');

  const corps = {
    message,
    content: Buffer.from(contenu).toString('base64'),
    branch: g.branche
  };
  if (sha) corps.sha = sha;

  const r = await fetch(g.base + '/repos/' + g.depot + '/contents/' + chemin, {
    method: 'PUT',
    headers: Object.assign({ 'Content-Type': 'application/json' }, enTetes(g)),
    body: JSON.stringify(corps)
  });
  if (!r.ok) {
    const txt = await r.text().catch(() => '');
    // 409 : quelqu'un a écrit entre notre lecture et notre écriture. Ce n'est
    // pas une panne, c'est le garde-fou qui joue son rôle — et le gérant a
    // besoin d'un message qu'il peut suivre, pas d'un code HTTP.
    const e = new Error(r.status === 409
      ? 'Quelqu’un d’autre vient de modifier au même moment. Rien n’a été perdu : ' +
        'retouchez et réessayez.'
      : 'GitHub ' + r.status + ' à l’écriture de ' + chemin + ' — ' + txt.slice(0, 200));
    if (r.status === 409) e.conflit = true;
    throw e;
  }
  return r.json();
}

/* --------------------------------------------------------------------------
   Lecture du pilotage, avec cache
   -------------------------------------------------------------------------- */

const CHEMIN = 'assets/data/pilotage.json';
let cache = { valeur: null, sha: null, jusqua: 0 };

/**
 * L'état de pilotage courant.
 * @param {boolean} frais  ignorer le cache (après une écriture)
 */
async function lire(frais) {
  const maintenant = Date.now();
  if (!frais && cache.valeur && maintenant < cache.jusqua) return cache.valeur;

  if (ecritureDisponible()) {
    try {
      const f = await lireFichier(CHEMIN);
      const valeur = normaliser(f ? JSON.parse(f.contenu.toString('utf8')) : null);
      cache = { valeur, sha: f ? f.sha : null, jusqua: maintenant + CACHE_MS };
      return valeur;
    } catch (e) {
      // Une panne de GitHub ne doit pas fermer la boutique : on sert la
      // dernière valeur connue, sinon celle du déploiement.
      console.warn('[pilotage] lecture GitHub impossible : ' + e.message);
      if (cache.valeur) return cache.valeur;
    }
  }
  return normaliser(EMBARQUE || NEUTRE);
}

/**
 * L'état courant et son sha, lus d'un seul coup.
 *
 * Deux lectures séparées — le contenu d'un côté, le sha de l'autre — ouvrent
 * une fenêtre entre les deux : une écriture qui s'y glisse fait fusionner un
 * contenu périmé. Ici, le contenu et le sha viennent de la même réponse, donc
 * du même instant. Si quelqu'un écrit ensuite, le sha ne correspond plus et
 * GitHub refuse en 409 — ce qui est le bon échec.
 */
async function lireAvecSha() {
  const f = await lireFichier(CHEMIN);
  return {
    valeur: normaliser(f ? JSON.parse(f.contenu.toString('utf8')) : null),
    sha: f ? f.sha : null
  };
}

/**
 * Applique une modification et la publie.
 * @param {Function} muter  reçoit le pilotage courant, renvoie le nouveau
 * @param {String} qui      « gérant » ou « propriétaire », pour l'historique
 * @param {String} quoi     résumé lisible, il devient le message de commit
 * @param {Object} [options]
 * @param {boolean} [options.deployer]  remettre le site à jour (voir plus bas)
 */
async function ecrire(muter, qui, quoi, options) {
  const deployer = !!(options && options.deployer);
  if (!ecritureDisponible()) {
    throw Object.assign(new Error(
      'Publication non configurée : il manque GITHUB_TOKEN et GITHUB_DEPOT.'),
      { configuration: true });
  }

  // On relit juste avant d'écrire : deux téléphones ouverts sur l'espace
  // admin, c'est le cas normal dans un restaurant, pas l'exception.
  const { valeur: courant, sha } = await lireAvecSha();
  const neuf = normaliser(muter(JSON.parse(JSON.stringify(courant))));
  neuf.maj = new Date().toISOString();
  neuf.par = qui;

  /* Deux sortes de changements, deux traitements.

     Une rupture ou une fermeture des commandes ne se voit que sur la page de
     commande, qui relit le pilotage par l'API toutes les quinze secondes. Pas
     besoin de remettre le site en ligne : « [skip ci] » l'évite. Sans lui,
     déclarer six ruptures un samedi soir déclencherait six déploiements, on
     brûlerait le quota de l'hébergeur et chaque geste prendrait une minute.

     Un prix, des frais de livraison, un numéro de téléphone, eux, sont écrits
     dans les pages de la vitrine — la carte de l'accueil, la FAQ, les données
     lues par Google. Ils ne s'y mettent à jour qu'à la construction du site
     (outils/vitrine.js). Ceux-là doivent déclencher le déploiement. C'est
     l'oubli de cette distinction qui laissait l'accueil afficher la Tomate
     large à 10,90 € des semaines après que le gérant l'eut passée à 14,90 €,
     pendant que la commande, elle, facturait le bon prix. */
  await ecrireFichier(CHEMIN, JSON.stringify(neuf, null, 2) + '\n',
    'Pilotage : ' + quoi + ' (' + qui + ')' + (deployer ? '' : ' [skip ci]'), sha);

  cache = { valeur: neuf, sha: null, jusqua: Date.now() + CACHE_MS };
  return neuf;
}

/* --------------------------------------------------------------------------
   Application du pilotage à la carte
   -------------------------------------------------------------------------- */

/* Les clés de prix suivent la carte, pas l'intuition. Une pizza n'a pas de
   prix à elle : toutes les pizzas d'une même famille valent le même prix,
   par taille — douze prix couvrent les quarante-deux pizzas. Les entrées,
   desserts et boissons, eux, ont chacun le leur, et les suppléments sont
   facturés par groupe. D'où trois familles de clés plutôt qu'une. */
const cleTaille = (categorieId, tailleId) => 'cat:' + categorieId + ':' + tailleId;
const clePlat = (platId) => 'plat:' + platId;
const cleSupp = (groupeId) => 'supp:' + groupeId;

/**
 * Le prix piloté correspondant à une clé.
 * @returns {number|null} null si aucune modification ne s'applique
 */
function prixPilote(pilotage, cle) {
  if (!pilotage || !pilotage.prix) return null;
  const v = pilotage.prix[cle];
  return Number.isInteger(v) && v > 0 ? v : null;
}

/** Ce plat est-il déclaré en rupture ? */
function enRupture(pilotage, platId) {
  return !!(pilotage && pilotage.ruptures && pilotage.ruptures.indexOf(platId) !== -1);
}

/** Les conditions de livraison, override compris. */
function livraisonPilotee(pilotage, base) {
  const l = (pilotage && pilotage.livraison) || {};
  return {
    minimum: Number.isInteger(l.minimum) && l.minimum >= 0 ? l.minimum : base.minimum,
    frais: Number.isInteger(l.frais) && l.frais >= 0 ? l.frais : base.frais,
    communes: zoneValide(pilotage && pilotage.zone) || base.communes || []
  };
}

/** La zone de livraison du pilotage, si elle est utilisable. */
function zoneValide(z) {
  if (!Array.isArray(z)) return null;
  const ok = z.filter((c) => c && /^\d{5}$/.test(c.cp) && typeof c.nom === 'string' && c.nom.trim());
  return ok.length ? ok.map((c) => ({ cp: c.cp, nom: c.nom.trim() })) : null;
}

/* --------------------------------------------------------------------------
   Coordonnées du restaurant
   -------------------------------------------------------------------------- */

/* Les coordonnées publiées à la livraison du site. Elles restent écrites
   telles quelles dans les fichiers du dépôt ; c'est la construction qui les
   remplace par celles du pilotage (outils/vitrine.js), et les fonctions
   serveur qui les lisent ici. Un seul endroit sait ce qu'elles valent. */
const COORDONNEES = {
  telephone: '0259100198',
  email: 'anas.pizza.original@gmail.com',
  rue: '10 allée Duguay Trouin',
  cp: '44000',
  ville: 'Nantes'
};

/** « 0259100198 » → « 02 59 10 01 98 ». */
const telLisible = (t) => t.replace(/(\d{2})(?=\d)/g, '$1 ');
/** « 0259100198 » → « +33259100198 », la forme des liens tel: et de Google. */
const telInternational = (t) => '+33' + t.slice(1);

/**
 * Un numéro français saisi n'importe comment, ramené à dix chiffres.
 * @returns {string|null} null s'il ne ressemble pas à un numéro français
 */
function normaliserTelephone(brut) {
  let t = String(brut || '').replace(/[\s.\-()]/g, '');
  if (/^\+33\d{9}$/.test(t)) t = '0' + t.slice(3);
  else if (/^0033\d{9}$/.test(t)) t = '0' + t.slice(4);
  return /^0[1-9]\d{8}$/.test(t) ? t : null;
}

/** Les coordonnées en vigueur, dans les trois formes où le site les écrit. */
function coordonnees(pilotage) {
  const e = (pilotage && pilotage.etablissement) || {};
  const telephone = normaliserTelephone(e.telephone) || COORDONNEES.telephone;
  const email = typeof e.email === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e.email)
    ? e.email.trim() : COORDONNEES.email;
  const a = e.adresse || {};
  const adresseValide = typeof a.rue === 'string' && a.rue.trim().length >= 5 &&
    /^\d{5}$/.test(a.cp) && typeof a.ville === 'string' && a.ville.trim().length >= 2;
  const rue = adresseValide ? a.rue.trim() : COORDONNEES.rue;
  const cp = adresseValide ? a.cp : COORDONNEES.cp;
  const ville = adresseValide ? a.ville.trim() : COORDONNEES.ville;
  return {
    telephone,
    lisible: telLisible(telephone),
    international: telInternational(telephone),
    email,
    rue, cp, ville,
    adresse: rue + ', ' + cp + ' ' + ville,
    demenage: rue !== COORDONNEES.rue || cp !== COORDONNEES.cp || ville !== COORDONNEES.ville
  };
}

/* Les formes sous lesquelles l'adresse d'origine est écrite dans les pages,
   et ce qu'elles deviennent. Les phrases qui décrivent le quartier — « entre
   le Cours des 50 Otages et le quartier Bouffay » — ne survivent pas à un
   déménagement : elles sont retirées plutôt que laissées fausses. */
const encoderCarte = (s) => encodeURIComponent(s).replace(/%20/g, '+');

function remplacementsAdresse(c) {
  if (!c.demenage) return [];
  const o = COORDONNEES;
  const r = [
    ['Au ' + o.rue + ', ' + o.cp + ' ' + o.ville + ', en plein centre-ville, à quelques minutes à pied ' +
      'du Cours des 50 Otages et du quartier Bouffay.', 'Au ' + c.adresse + '.'],
    ['Au ' + o.rue + ', entre le Cours des 50 Otages et le quartier Bouffay,', 'Au ' + c.rue + ','],
    ['Notre devanture, allée Duguay Trouin', 'Notre devanture, ' + c.rue],
    [encoderCarte(o.rue + ' ' + o.cp + ' ' + o.ville), encoderCarte(c.rue + ' ' + c.cp + ' ' + c.ville)],
    [o.rue + ', ' + o.cp + ' ' + o.ville, c.adresse],
    [o.rue + ' — ' + o.cp + ' ' + o.ville, c.rue + ' — ' + c.cp + ' ' + c.ville],
    [o.rue + ' à ' + o.ville, c.rue + ' à ' + c.ville],
    [o.rue + ', ' + o.ville, c.rue + ', ' + c.ville],
    [o.rue, c.rue]
  ];
  return r.sort((a, b) => b[0].length - a[0].length);
}

/** Applique des paires [ancien, neuf] à un texte, les plus longues d'abord. */
function remplacer(texte, paires) {
  for (const [a, n] of paires) texte = texte.split(a).join(n);
  return texte;
}

/* --------------------------------------------------------------------------
   Horaires
   -------------------------------------------------------------------------- */

/* Deux horaires qui ne se confondent pas :

   - celui de la SALLE, jour par jour — ouvert, fermé, et de quelle heure à
     quelle heure. Une nuit qui passe minuit appartient au jour où elle a
     commencé : le samedi 1h du matin, c'est encore le service du vendredi ;
   - ceux de la COMMANDE EN LIGNE, un par mode : on livre jusqu'à minuit, on
     prend l'emporter jusqu'à 1h30, pour avoir le temps de préparer avant la
     fermeture à 2h.

   Une commande en ligne n'est acceptée que si les deux disent oui : dans le
   créneau de son mode ET pendant l'ouverture de la salle. Sinon, un lundi
   déclaré fermé prendrait quand même des livraisons — payées, et que
   personne ne prépare. */

const JOURS = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];
const ORDRE_JOURS = ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi', 'dimanche'];
const SALLE = { ouverture: '11:30', fermeture: '02:00' };
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

const minutesDe = (hhmm) => {
  const [h, m] = String(hhmm).split(':').map(Number);
  return h * 60 + m;
};

/**
 * Les horaires en vigueur, complets et sûrs, quoi que contienne le pilotage.
 * @param {Object} creneauxBase  les créneaux d'origine (carte.livraison.creneaux)
 */
function horairesEnVigueur(pilotage, creneauxBase) {
  const h = (pilotage && pilotage.horaires) || {};
  const source = h.jours || {};
  const jours = {};
  for (const j of ORDRE_JOURS) {
    const x = source[j] || {};
    const heuresValides = HHMM.test(x.ouverture) && HHMM.test(x.fermeture) &&
      x.ouverture !== x.fermeture;
    jours[j] = {
      ferme: x.ferme === true,
      ouverture: heuresValides ? x.ouverture : SALLE.ouverture,
      fermeture: heuresValides ? x.fermeture : SALLE.fermeture
    };
  }
  // Une semaine entièrement fermée ne peut être qu'une erreur de saisie : on
  // ne laisse pas une case cochée de trop fermer la boutique pour de bon.
  if (ORDRE_JOURS.every((j) => jours[j].ferme)) {
    for (const j of ORDRE_JOURS) jours[j] = { ferme: false, ouverture: SALLE.ouverture, fermeture: SALLE.fermeture };
  }

  const creneau = (mode) => {
    const x = h[mode] || {};
    if (HHMM.test(x.debut) && HHMM.test(x.fin) && x.debut !== x.fin) return { debut: x.debut, fin: x.fin };
    const b = (creneauxBase || {})[mode];
    return b && b.debut && b.fin ? { debut: b.debut, fin: b.fin } : null;
  };
  // Les jours n'agissent sur la commande que s'ils ont été réglés : les
  // créneaux d'origine tiennent déjà dans l'horaire d'origine, et une règle
  // de plus qui ne change rien ne ferait qu'ajouter une raison d'échouer.
  const joursPilotes = !!(h.jours && typeof h.jours === 'object' && Object.keys(h.jours).length);
  return { jours, joursPilotes, livraison: creneau('livraison'), emporter: creneau('emporter') };
}

/** Une fenêtre « 11:30 → 01:30 » contient-elle cette minute de la journée ? */
function dansFenetre(debut, fin, minutes) {
  const d = minutesDe(debut);
  let f = minutesDe(fin);
  if (f <= d) f += 24 * 60;                  // la fenêtre passe minuit
  return (minutes >= d && minutes < f) || (minutes + 24 * 60 >= d && minutes + 24 * 60 < f);
}

/**
 * La salle est-elle ouverte ?
 * @param {number} jour     0 = dimanche … 6 = samedi, heure de Paris
 * @param {number} minutes  minutes écoulées depuis minuit, heure de Paris
 */
function salleOuverte(horaires, jour, minutes) {
  const auj = horaires.jours[JOURS[jour]];
  if (auj && !auj.ferme) {
    const o = minutesDe(auj.ouverture);
    const f = minutesDe(auj.fermeture);
    if (f > o ? (minutes >= o && minutes < f) : minutes >= o) return true;
  }
  // la fin de la nuit de la veille
  const veille = horaires.jours[JOURS[(jour + 6) % 7]];
  if (veille && !veille.ferme) {
    const o = minutesDe(veille.ouverture);
    const f = minutesDe(veille.fermeture);
    if (f <= o && minutes < f) return true;
  }
  return false;
}

/* --------------------------------------------------------------------------
   Textes de l'accueil
   -------------------------------------------------------------------------- */

/* Les textes tels qu'ils sont écrits dans index.html, sans balise.
   outils/test-vitrine.js vérifie qu'ils y sont toujours mot pour mot :
   l'espace de gestion les présente comme « le texte actuel », il ne faut pas
   qu'il en montre un autre que celui du site. */
const TEXTES = {
  accueil: 'Pâte préparée chaque jour, cuisson à la commande, plus de 40 recettes. ' +
    'Anas Pizza Original vous accueille en plein cœur de Nantes, au 10 allée Duguay Trouin — ' +
    'sur place, à emporter ou en livraison.',
  maison: 'Au 10 allée Duguay Trouin, entre le Cours des 50 Otages et le quartier Bouffay, ' +
    'Anas Pizza Original, c’est une salle chaleureuse, un comptoir et un four qui tourne du ' +
    'déjeuner jusque tard dans la nuit. On vient y chercher sa pizza, on s’y installe, ou on se ' +
    'la fait livrer. Dans tous les cas, elle est cuite pour vous.',
  annonce: ''
};
const LONGUEURS = { accueil: 400, maison: 700, annonce: 160 };

/** Un texte saisi, ramené à une ligne propre. */
const texteNet = (s, max) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim().slice(0, max);

/**
 * Les textes en vigueur.
 * @returns {{accueil:string, maison:string, annonce:string, modifies:Object}}
 */
function textes(pilotage) {
  const t = (pilotage && pilotage.textes) || {};
  const out = { modifies: {} };
  for (const k of Object.keys(TEXTES)) {
    const v = typeof t[k] === 'string' ? texteNet(t[k], LONGUEURS[k]) : null;
    // un texte vidé revient à celui d'origine — sauf l'annonce, dont le
    // texte d'origine est justement le vide
    out[k] = v ? v : remplacer(TEXTES[k], remplacementsAdresse(coordonnees(pilotage)));
    out.modifies[k] = !!v;
  }
  return out;
}

module.exports = {
  lire, ecrire, ecritureDisponible, normaliser,
  lireFichier, ecrireFichier, lireAvecSha,
  cleTaille, clePlat, cleSupp, prixPilote, enRupture, livraisonPilotee,
  COORDONNEES, coordonnees, normaliserTelephone, telLisible, telInternational,
  remplacementsAdresse, remplacer, zoneValide,
  JOURS, ORDRE_JOURS, SALLE, HHMM, horairesEnVigueur, dansFenetre, salleOuverte,
  TEXTES, LONGUEURS, texteNet, textes,
  CHEMIN
};
