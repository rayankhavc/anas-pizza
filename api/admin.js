/* ==========================================================================
   /api/admin — l'espace de gestion du restaurant.
   --------------------------------------------------------------------------
   Deux profils, un seul code chacun :

   - le PROPRIÉTAIRE du site (ADMIN_CODE) peut tout ;
   - le GÉRANT du restaurant (ADMIN_CODE_GERANT) tient la boutique au
     quotidien : ouvrir, fermer, déclarer une rupture, voir la recette.

   Les deux profils peuvent tout, y compris les prix, la livraison et les
   photos. La bride qui existait sur le gérant a été levée : elle protégeait
   le prestataire, pas le restaurant, et le vrai levier n'a jamais été là —
   c'est le propriétaire qui détient les codes, qui peut les changer et qui
   peut fermer la boutique en un appui.

   Le garde-fou utile est ailleurs, et il tient tout seul : chaque
   modification est un commit signé dans le dépôt, avec son auteur, sa date
   et son avant/après. Un prix cassé se retrouve et se défait en regardant
   l'historique — ce qu'aucun panneau de contrôle classique ne donne.

   ADMIN_EDITION=0 remet la bride si le besoin revient : le gérant retombe
   alors sur l'exploitation seule — ouvrir, fermer, déclarer une rupture,
   lire le chiffre du jour.

   Aucun compte, aucun mot de passe stocké : deux codes partagés, comparés à
   durée constante. Pour un espace que deux personnes ouvrent, un système de
   comptes coûterait plus cher à maintenir qu'il ne protégerait.
   ========================================================================== */
'use strict';

const {
  lire, ecrire, ecritureDisponible, ecrireFichier,
  cleTaille, clePlat, cleSupp, prixPilote, enRupture, livraisonPilotee,
  coordonnees, normaliserTelephone, ORDRE_JOURS, HHMM,
  textes, TEXTES, LONGUEURS, texteNet
} = require('./_pilotage');
const { carte, euros, horaires: horairesEnCours } = require('./_panier');
const garde = require('./_garde');
const carteSource = require('./_carte-source');
const { commandesPayees, prestataire } = require('./_paiement');
const { debutService } = require('./cuisine');

const MAX_CORPS = 6 * 1024 * 1024;   // une photo redimensionnée tient dedans

function json(res, code, corps) {
  res.statusCode = code;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(corps));
}

// Comparaison à durée constante : une comparaison naïve laisse deviner le
// code caractère par caractère en mesurant le temps de réponse.
function memeCode(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

/**
 * Qui est au bout du fil, et à quoi a-t-il droit.
 * @returns {{profil:string, droits:Object}|null}
 */
function identifier(code) {
  const proprio = process.env.ADMIN_CODE || '';
  const gerant = process.env.ADMIN_CODE_GERANT || '';
  // Ouvert par défaut. ADMIN_EDITION=0 — et rien d'autre — referme.
  const edition = String(process.env.ADMIN_EDITION || '1') !== '0';

  if (proprio && memeCode(code, proprio)) {
    return {
      profil: 'proprietaire',
      titre: 'Propriétaire du site',
      droits: {
        service: true, ruptures: true, prix: true, livraison: true, photos: true,
        coordonnees: true, carte: true, horaires: true, textes: true
      }
    };
  }
  if (gerant && memeCode(code, gerant)) {
    return {
      profil: 'gerant',
      titre: 'Gérant du restaurant',
      droits: {
        service: true, ruptures: true,
        prix: edition, livraison: edition, photos: edition, coordonnees: edition,
        carte: edition, horaires: edition, textes: edition
      }
    };
  }
  return null;
}

async function lireCorps(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  const morceaux = [];
  let taille = 0;
  for await (const c of req) {
    taille += c.length;
    if (taille > MAX_CORPS) throw new Error('corps trop volumineux');
    morceaux.push(c);
  }
  return JSON.parse(Buffer.concat(morceaux).toString('utf8') || '{}');
}

/* --------------------------------------------------------------------------
   La carte telle qu'elle est réellement facturée
   -------------------------------------------------------------------------- */

/**
 * La carte enrichie du pilotage : prix effectif, prix d'origine, ruptures.
 * L'espace admin affiche les deux pour que le gérant voie ce qu'il a changé
 * et puisse revenir en arrière — un prix modifié sans repère est un prix
 * qu'on n'ose plus retoucher.
 */
function carteAdmin(pilotage) {
  const c = carte();
  return {
    categories: c.categories.map((cat) => ({
      id: cat.id,
      nom: cat.nom,
      type: cat.type,
      tailles: (cat.tailles || []).map((t) => ({
        cle: cleTaille(cat.id, t.id),
        nom: t.nom,
        origine: t.prix,
        prix: prixPilote(pilotage, cleTaille(cat.id, t.id)) || t.prix
      })),
      plats: cat.plats.map((p) => ({
        id: p.id,
        nom: p.nom,
        description: p.description || '',
        badge: (p.badges && p.badges[0]) || null,
        photo: p.photo || null,
        rupture: enRupture(pilotage, p.id),
        cle: cat.type === 'pizza' ? null : clePlat(p.id),
        origine: cat.type === 'pizza' ? null : p.prix,
        prix: cat.type === 'pizza' ? null : (prixPilote(pilotage, clePlat(p.id)) || p.prix)
      }))
    })),
    supplements: c.supplements.map((g) => ({
      id: g.id,
      nom: g.nom,
      cle: cleSupp(g.id),
      origine: g.prix,
      prix: prixPilote(pilotage, cleSupp(g.id)) || g.prix
    })),
    livraison: Object.assign({}, c.livraison, livraisonPilotee(pilotage, c.livraison))
  };
}

/** Le chiffre du service en cours, lu chez le prestataire de paiement. */
async function recetteDuJour() {
  if (!prestataire()) return { disponible: false };
  const depuis = debutService();
  try {
    const cmds = (await commandesPayees(depuis)).filter((c) => c.horodatage >= depuis);
    const encaisse = cmds.reduce((s, c) => s + (c.montant || 0), 0);
    return {
      disponible: true,
      commandes: cmds.length,
      livraisons: cmds.filter((c) => c.mode === 'livraison').length,
      total: euros(encaisse),
      depuis: new Date(depuis * 1000).toISOString()
    };
  } catch (e) {
    console.warn('[admin] recette indisponible : ' + e.message);
    return { disponible: false, erreur: 'Prestataire de paiement injoignable.' };
  }
}

/* --------------------------------------------------------------------------
   Actions
   -------------------------------------------------------------------------- */

class Refus extends Error {
  constructor(message, code) { super(message); this.code = code || 422; }
}

function centimes(v) {
  const n = Number(v);
  if (!Number.isInteger(n) || n < 0 || n > 100000) {
    throw new Refus('Prix invalide (entre 0 et 1 000 €).');
  }
  return n;
}

/** Le plat existe-t-il vraiment ? Un identifiant inventé ne doit rien créer. */
function platConnu(id) {
  return carte().categories.some((cat) => cat.plats.some((p) => p.id === id));
}

/** Une clé de prix connue de la carte, et rien d'autre. */
function cleConnue(cle) {
  const c = carte();
  for (const cat of c.categories) {
    for (const t of cat.tailles || []) if (cleTaille(cat.id, t.id) === cle) return true;
    if (cat.type !== 'pizza') {
      for (const p of cat.plats) if (clePlat(p.id) === cle) return true;
    }
  }
  return c.supplements.some((g) => cleSupp(g.id) === cle);
}

const ACTIONS = {
  /** Ouvrir ou fermer les commandes en ligne, quelle que soit l'heure. */
  service(corps, qui) {
    const ouvert = corps.ouvert !== false;
    const motif = String(corps.motif || '').trim().slice(0, 160);
    return {
      droit: 'service',
      resume: ouvert ? 'commandes rouvertes' : 'commandes suspendues',
      muter: (p) => { p.service = { ouvert, motif: ouvert ? '' : motif }; return p; }
    };
  },

  /** Déclarer un plat en rupture, ou le remettre à la carte. */
  rupture(corps) {
    const plat = String(corps.plat || '');
    if (!platConnu(plat)) throw new Refus('Plat inconnu : ' + plat);
    const rupture = corps.rupture !== false;
    return {
      droit: 'ruptures',
      resume: (rupture ? 'rupture ' : 'retour ') + plat,
      muter: (p) => {
        const s = new Set(p.ruptures);
        if (rupture) s.add(plat); else s.delete(plat);
        p.ruptures = Array.from(s).sort();
        return p;
      }
    };
  },

  /** Changer un prix, ou revenir au prix de la carte (prix absent). */
  prix(corps) {
    const cle = String(corps.cle || '');
    if (!cleConnue(cle)) throw new Refus('Prix inconnu : ' + cle);
    const remise = corps.prix === null || corps.prix === '' || corps.prix === undefined;
    const valeur = remise ? null : centimes(corps.prix);
    return {
      droit: 'prix',
      deployer: true,    // la carte de l'accueil l'affiche : voir outils/vitrine.js
      resume: remise ? 'prix d’origine ' + cle : cle + ' à ' + euros(valeur),
      muter: (p) => {
        if (remise) delete p.prix[cle]; else p.prix[cle] = valeur;
        return p;
      }
    };
  },

  /** Minimum de commande et frais de livraison. */
  livraison(corps) {
    const minimum = centimes(corps.minimum);
    const frais = centimes(corps.frais);
    return {
      droit: 'livraison',
      deployer: true,    // écrits dans la FAQ et l'encart livraison de l'accueil
      resume: 'livraison ' + euros(minimum) + ' min, ' + euros(frais) + ' de frais',
      muter: (p) => { p.livraison = { minimum, frais }; return p; }
    };
  },

  /**
   * Les horaires de la salle, jour par jour, et ceux de la commande en ligne.
   *
   * Ils agissent tout de suite sur la commande (le serveur relit le pilotage)
   * et, après la mise à jour du site, sur tout ce qui les écrit en toutes
   * lettres : le tableau des horaires, la FAQ, les données lues par Google.
   */
  horaires(corps) {
    const entree = corps.jours || {};
    const jours = {};
    for (const j of ORDRE_JOURS) {
      const x = entree[j] || {};
      const ferme = x.ferme === true;
      const ouverture = String(x.ouverture || '');
      const fermeture = String(x.fermeture || '');
      if (!ferme) {
        if (!HHMM.test(ouverture) || !HHMM.test(fermeture)) {
          throw new Refus('Heure illisible le ' + j + ' : écrivez-la comme 11:30.');
        }
        if (ouverture === fermeture) {
          throw new Refus('Le ' + j + ', l’heure d’ouverture et de fermeture sont les mêmes.');
        }
      }
      jours[j] = {
        ferme,
        ouverture: HHMM.test(ouverture) ? ouverture : '11:30',
        fermeture: HHMM.test(fermeture) ? fermeture : '02:00'
      };
    }
    if (ORDRE_JOURS.every((j) => jours[j].ferme)) {
      throw new Refus('Au moins un jour doit rester ouvert.');
    }
    const creneau = (mode, nom) => {
      const x = corps[mode] || {};
      const debut = String(x.debut || '');
      const fin = String(x.fin || '');
      if (!HHMM.test(debut) || !HHMM.test(fin) || debut === fin) {
        throw new Refus('Heures de ' + nom + ' illisibles : écrivez-les comme 11:30.');
      }
      return { debut, fin };
    };
    const livraison = creneau('livraison', 'livraison');
    const emporter = creneau('emporter', 'commande à emporter');
    const fermes = ORDRE_JOURS.filter((j) => jours[j].ferme);
    return {
      droit: 'horaires',
      deployer: true,
      resume: 'horaires' + (fermes.length ? ', fermé le ' + fermes.join(' et ') : ', 7j/7'),
      muter: (p) => { p.horaires = { jours, livraison, emporter }; return p; }
    };
  },

  /**
   * Les textes de l'accueil et l'annonce du moment.
   *
   * Un texte laissé vide revient à celui d'origine ; une annonce laissée vide
   * disparaît. Texte brut seulement : le site l'échappe à la construction, un
   * « <b> » tapé s'affiche tel quel au lieu de casser la page.
   */
  textes(corps) {
    const neuf = {};
    const changes = [];
    for (const k of Object.keys(TEXTES)) {
      if (corps[k] === undefined) continue;
      const v = texteNet(corps[k], LONGUEURS[k]);
      if (String(corps[k]).replace(/\s+/g, ' ').trim().length > LONGUEURS[k]) {
        throw new Refus('Texte trop long (' + LONGUEURS[k] + ' caractères au plus).');
      }
      neuf[k] = v === TEXTES[k] ? '' : v;   // remettre le texte d'origine, c'est ne plus le modifier
      changes.push(k === 'annonce' ? (v ? 'annonce' : 'annonce retirée') : 'texte « ' + k + ' »');
    }
    if (!changes.length) throw new Refus('Aucun texte reçu.');
    return {
      droit: 'textes',
      deployer: true,
      resume: changes.join(', '),
      muter: (p) => {
        p.textes = Object.assign({}, p.textes, neuf);
        for (const k of Object.keys(p.textes)) if (!p.textes[k]) delete p.textes[k];
        return p;
      }
    };
  },

  /**
   * Le téléphone et l'adresse e-mail affichés sur le site.
   *
   * Ils sont écrits dans une quinzaine de pages — en-tête, pied de page,
   * FAQ, mentions légales, données lues par Google, messages d'erreur de la
   * commande. Les changer à la main, c'était en oublier un à coup sûr. Ici,
   * un seul geste, et la construction du site les remplace partout.
   */
  coordonnees(corps) {
    const telephone = normaliserTelephone(corps.telephone);
    if (!telephone) {
      throw new Refus('Numéro de téléphone invalide : 10 chiffres, comme 06 12 34 56 78.');
    }
    const email = String(corps.email || '').trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) || email.length > 120) {
      throw new Refus('Adresse e-mail invalide.');
    }

    // L'adresse est facultative dans la requête : un ancien écran qui ne
    // l'envoie pas ne doit pas l'effacer.
    let adresse;
    if (corps.rue !== undefined) {
      const rue = String(corps.rue || '').replace(/\s+/g, ' ').trim();
      const cp = String(corps.cp || '').trim();
      const ville = String(corps.ville || '').replace(/\s+/g, ' ').trim();
      if (rue.length < 5 || rue.length > 80) throw new Refus('Indiquez le numéro et la rue du restaurant.');
      if (!/^\d{5}$/.test(cp)) throw new Refus('Code postal invalide : 5 chiffres.');
      if (ville.length < 2 || ville.length > 50) throw new Refus('Indiquez la ville.');
      adresse = { rue, cp, ville };
    }
    return {
      droit: 'coordonnees',
      deployer: true,
      resume: 'coordonnées ' + telephone.replace(/(\d{2})(?=\d)/g, '$1 ') + ', ' + email +
        (adresse ? ', ' + adresse.rue + ' ' + adresse.cp + ' ' + adresse.ville : ''),
      muter: (p) => {
        const avant = (p.etablissement && p.etablissement.adresse) || undefined;
        p.etablissement = { telephone, email };
        const a = adresse || avant;
        if (a) p.etablissement.adresse = a;
        return p;
      }
    };
  },

  /**
   * Les communes livrées. Une ligne par commune : « 44000 Nantes ». Le
   * serveur refuse à la commande tout code postal absent de la liste.
   */
  zone(corps) {
    const lignes = String(corps.communes || '').split(/\n|;/).map((l) => l.trim()).filter(Boolean);
    const communes = [];
    for (const l of lignes) {
      const m = /^(\d{5})\s*[-–—,:]?\s*(.{2,50})$/.exec(l);
      if (!m) throw new Refus('Ligne illisible : « ' + l.slice(0, 40) + ' ». Écrivez « 44000 Nantes ».');
      const nom = m[2].replace(/\s+/g, ' ').trim();
      if (!communes.some((c) => c.cp === m[1] && c.nom === nom)) communes.push({ cp: m[1], nom });
    }
    if (!communes.length) throw new Refus('Indiquez au moins une commune livrée.');
    if (communes.length > 60) throw new Refus('Soixante communes au plus.');
    return {
      droit: 'livraison',
      deployer: true,
      resume: 'zone de livraison : ' + communes.length + ' commune(s)',
      muter: (p) => { p.zone = communes; return p; }
    };
  }
};

/* --------------------------------------------------------------------------
   Photos — elles ne vivent pas dans le pilotage mais dans le dépôt
   -------------------------------------------------------------------------- */

/**
 * Remplacer la photo d'un plat.
 *
 * Le fichier part tel quel dans assets/img/plats/<plat>.jpg : c'est
 * exactement ce que fait un dépôt de photo à la main, et l'étape de
 * construction s'occupe du reste — redimensionnement, WebP, vignette. Rien
 * de neuf à maintenir. Le navigateur a déjà réduit l'image avant l'envoi :
 * une photo de téléphone brute pèse quatre mégaoctets et n'a aucune raison
 * de traverser le réseau à cette taille.
 *
 * Contrepartie assumée : la photo n'apparaît qu'après le redéploiement
 * déclenché par le commit, soit une à deux minutes. L'espace admin le dit.
 */
/* Les quatre photos du restaurant, celles qui ne sont pas des plats. Le nom
   du fichier fait tout le travail : build.js reconnaît ces quatre-là et les
   convertit à la bonne largeur. */
const SCENES = {
  hero: 'La photo du haut de la page d’accueil',
  devanture: 'La devanture, dans « La maison »',
  salle: 'La salle, dans « La maison »',
  pizza: 'Les pizzas, dans « La maison »'
};

async function changerPhoto(corps, qui) {
  const plat = String(corps.plat || '');
  const scene = Object.prototype.hasOwnProperty.call(SCENES, plat);
  if (!scene && !platConnu(plat)) throw new Refus('Photo inconnue : ' + plat);

  /* JPEG et rien d'autre, et ce n'est pas une paresse.
     L'étape de construction cherche « <nom>.<n'importe quelle extension> » et
     retient le premier trouvé. Déposer tikka.png à côté d'un tikka.jpg déjà
     là ne remplacerait donc rien : le .jpg gagnerait au tri, et la nouvelle
     photo serait ignorée sans un mot. En n'acceptant qu'une extension, le
     fichier est toujours écrasé, jamais doublé. Le navigateur réencode de
     toute façon en JPEG avant l'envoi. */
  const donnee = String(corps.image || '');
  const m = /^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/.exec(donnee);
  if (!m) throw new Refus('Image illisible (JPEG attendu).');

  const octets = Buffer.from(m[1], 'base64');
  if (octets.length > 3 * 1024 * 1024) throw new Refus('Photo trop lourde (3 Mo maximum).');
  if (octets.length < 1024) throw new Refus('Photo trop petite pour être valable.');

  // Les photos du restaurant vivent à la racine d'assets/img/, les plats dans
  // leur sous-dossier : c'est ce qui les distingue pour l'étape de
  // construction, qui ne les redimensionne pas à la même largeur.
  const chemin = scene
    ? 'assets/img/' + plat + '.jpg'
    : 'assets/img/plats/' + plat + '.jpg';

  // On écrase le fichier s'il existe : d'où la relecture de son sha. Sans
  // lui, GitHub refuse la mise à jour d'un fichier existant.
  const { lireFichier } = require('./_pilotage');
  let sha = null;
  try {
    const f = await lireFichier(chemin);
    sha = f ? f.sha : null;
  } catch (e) { /* le fichier n'existait pas : on le crée */ }

  await ecrireFichier(chemin, octets, 'Photo : ' + plat + ' (' + qui + ')', sha);
  return { chemin };
}

/* --------------------------------------------------------------------------
   La carte elle-même — voir api/_carte-source.js
   -------------------------------------------------------------------------- */

const OPERATIONS_CARTE = {
  ajouterPlat: 'ajouter',
  modifierPlat: 'modifier',
  retirerPlat: 'retirer'
};

/**
 * Modifie index.html dans le dépôt. Le commit déclenche la construction du
 * site, qui régénère tout ce qui découle de la carte : commande, allergènes,
 * données Google. Le sha relu juste avant protège d'une écriture croisée :
 * deux téléphones qui ajoutent un plat en même temps, GitHub refuse le
 * second en 409 au lieu d'effacer le premier.
 */
async function changerCarte(nom, corps, qui) {
  const { lireFichier } = require('./_pilotage');
  const f = await lireFichier('index.html');
  if (!f) throw new Error('index.html introuvable dans le dépôt');
  let r;
  try {
    r = carteSource[OPERATIONS_CARTE[nom]](f.contenu.toString('utf8'), corps);
  } catch (e) {
    if (e.refusCarte) throw new Refus(e.message);
    throw e;
  }
  await ecrireFichier('index.html', Buffer.from(r.html, 'utf8'),
    'Carte : ' + r.resume + ' (' + qui + ')', f.sha);
  return r;
}

/* --------------------------------------------------------------------------
   Point d'entrée
   -------------------------------------------------------------------------- */

module.exports = async function handler(req, res) {
  if (!process.env.ADMIN_CODE && !process.env.ADMIN_CODE_GERANT) {
    return json(res, 503, {
      erreur: 'Espace de gestion non configuré (ADMIN_CODE absent).'
    });
  }

  garde.verifierForce('ADMIN_CODE', process.env.ADMIN_CODE);
  garde.verifierForce('ADMIN_CODE_GERANT', process.env.ADMIN_CODE_GERANT);

  const feu = garde.autorise(req);
  if (!feu.ok) {
    res.setHeader('Retry-After', String(feu.attente));
    return json(res, 429, {
      erreur: 'Trop de codes incorrects. Réessayez dans ' + feu.attente + ' secondes.'
    });
  }

  const code = String(req.headers['x-admin-code'] || '');
  const moi = identifier(code);
  if (!moi) {
    await garde.echec(req);
    return json(res, 401, { erreur: 'Code incorrect.' });
  }
  garde.succes(req);

  /* ── état complet ────────────────────────────────────────────────────── */
  if (req.method === 'GET') {
    const pilotage = await lire();
    const [recette] = await Promise.all([recetteDuJour()]);
    return json(res, 200, {
      profil: moi.profil,
      titre: moi.titre,
      droits: moi.droits,
      publication: ecritureDisponible(),
      pilotage,
      carte: carteAdmin(pilotage),
      coordonnees: coordonnees(pilotage),
      etiquettes: carteSource.BADGES,
      horaires: horairesEnCours(pilotage),
      textes: textes(pilotage),
      scenes: Object.keys(SCENES).map((id) => ({ id, nom: SCENES[id] })),
      recette
    });
  }

  /* ── modification ────────────────────────────────────────────────────── */
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'GET, POST');
    return json(res, 405, { erreur: 'Méthode non autorisée.' });
  }

  let corps;
  try {
    corps = await lireCorps(req);
  } catch (e) {
    return json(res, 400, { erreur: 'Requête illisible ou trop volumineuse.' });
  }

  const nom = String(corps.action || '');
  const qui = moi.profil === 'gerant' ? 'gérant' : 'propriétaire';

  try {
    if (nom === 'photo') {
      if (!moi.droits.photos) {
        return json(res, 403, { erreur: 'Les photos ne sont pas ouvertes à ce profil.' });
      }
      if (!ecritureDisponible()) {
        return json(res, 503, { erreur: 'Publication non configurée (GITHUB_TOKEN absent).' });
      }
      const r = await changerPhoto(corps, qui);
      return json(res, 200, {
        fait: true,
        differe: true,
        message: 'Photo envoyée. Elle apparaîtra en ligne dans une à deux minutes.',
        chemin: r.chemin
      });
    }

    if (OPERATIONS_CARTE[nom]) {
      if (!moi.droits.carte) {
        return json(res, 403, { erreur: 'La carte n’est pas ouverte à ce profil.' });
      }
      if (!ecritureDisponible()) {
        return json(res, 503, { erreur: 'Publication non configurée (GITHUB_TOKEN absent).' });
      }
      const r = await changerCarte(nom, corps, qui);
      return json(res, 200, {
        fait: true,
        differe: true,
        id: r.id,
        message: 'Enregistré. La carte du site se met à jour d’ici une à deux minutes.'
      });
    }

    const fabrique = ACTIONS[nom];
    if (!fabrique) return json(res, 400, { erreur: 'Action inconnue.' });

    const acte = fabrique(corps, qui);
    if (!moi.droits[acte.droit]) {
      return json(res, 403, {
        erreur: 'Cette partie n’est pas ouverte à ce profil.'
      });
    }

    const pilotage = await ecrire(acte.muter, qui, acte.resume, { deployer: acte.deployer });
    return json(res, 200, {
      fait: true,
      // Le gérant doit savoir que la vitrine suit avec un temps de retard,
      // sinon il recharge l'accueil, voit l'ancien prix et recommence.
      message: acte.deployer
        ? 'Enregistré. Le site se met à jour d’ici une à deux minutes.'
        : 'Enregistré.',
      differe: !!acte.deployer,
      pilotage,
      carte: carteAdmin(pilotage),
      coordonnees: coordonnees(pilotage),
      horaires: horairesEnCours(pilotage),
      textes: textes(pilotage)
    });
  } catch (e) {
    if (e instanceof Refus) return json(res, e.code, { erreur: e.message });
    if (e.configuration) return json(res, 503, { erreur: e.message });
    // Écriture concurrente : l'écran se redessine sur l'état réel, et le
    // gérant refait son geste. Rien à consigner, ce n'est pas une panne.
    if (e.conflit) return json(res, 409, { erreur: e.message });
    console.error('[admin] ' + nom + ' : ' + e.message);
    return json(res, 502, { erreur: 'Enregistrement impossible : ' + e.message });
  }
};

module.exports.identifier = identifier;
module.exports.carteAdmin = carteAdmin;
