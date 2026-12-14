/* ==========================================================================
   Modifier la carte elle-même : ajouter, renommer, retirer un plat.
   --------------------------------------------------------------------------
   La carte n'est écrite qu'à un seul endroit : index.html. Tout le reste en
   découle à la construction du site — le catalogue de la commande, le
   tableau des allergènes des CGV, les données lues par Google, llms.txt.
   L'espace de gestion modifie donc index.html lui-même, et rien d'autre.

   Pourquoi pas une liste de « modifications » à part, comme pour les prix ?
   Parce qu'un plat ajouté doit exister partout : au panier, en cuisine,
   dans les allergènes. Une deuxième source de vérité serait une deuxième
   chose à recoller partout, et un endroit de plus où les deux finiraient par
   se contredire. Ici, l'espace fait exactement ce que ferait quelqu'un qui
   édite le fichier à la main — en mieux, puisqu'il fait relire le résultat
   avant de publier.

   Ce qui ne passe PAS par ici :
   - les prix d'un plat existant : ils restent dans « Les prix », avec leur
     bouton de retour au prix d'origine. Deux endroits pour un même prix,
     c'est la certitude d'en modifier un en croyant modifier l'autre ;
   - les suppléments, dont la liste des choix sert au calcul des commandes ;
   - les rubriques elles-mêmes (en ajouter une, c'est une mise en page).

   Toutes les fonctions sont pures : un index.html entre, un index.html sort.
   L'écriture dans le dépôt se fait dans api/admin.js.
   ========================================================================== */
'use strict';

const { analyser, slug } = require('../outils/carte');

class RefusCarte extends Error {
  constructor(message) { super(message); this.refusCarte = true; }
}

/* Les étiquettes proposées. « garder » laisse celle du plat telle quelle —
   certaines ont un texte à elles (« Signature », « Relevée »). */
const BADGES = {
  aucun: null,
  veg: 'Végé',
  hot: 'Piquante',
  star: 'Best-seller',
  new: 'Nouveau'
};

const ILLUSTRATION = { pizza: 'assets/img/plats/_pizza.svg', unite: 'assets/img/plats/_plat.svg' };

const echapper = (s) => String(s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const euros = (c) => (c / 100).toFixed(2).replace('.', ',') + ' €';
const net = (s, max) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim().slice(0, max);

/** Le nom et les ingrédients d'un plat, contrôlés. */
function champs(entree) {
  const nom = net(entree.nom, 40);
  if (nom.length < 2) throw new RefusCarte('Indiquez le nom du plat.');
  let description = net(entree.description, 220);
  if (description.length < 3) {
    throw new RefusCarte('Indiquez les ingrédients : ils servent aussi à calculer les allergènes.');
  }
  if (!/[.!?]$/.test(description)) description += '.';
  return { nom, description };
}

function badgeHtml(type) {
  if (!type || type === 'aucun') return '';
  if (!Object.prototype.hasOwnProperty.call(BADGES, type)) throw new RefusCarte('Étiquette inconnue.');
  return '<span class="badge badge--' + type + '">' + BADGES[type] + '</span>';
}

/** Le balisage d'un plat, identique à celui des plats écrits à la main. */
function rendre(p) {
  return '<article class="item" data-plat="' + p.id + '">' +
    (p.img ? '<img class="item__img" src="' + p.img + '" alt="" loading="lazy" ' +
      'decoding="async" width="400" height="400">' : '') +
    '<div class="item__body"><p class="item__top"><span class="item__name">' +
    echapper(p.nom) + '</span>' + (p.badges || '') +
    (typeof p.prix === 'number' ? '<span class="item__price">' + euros(p.prix) + '</span>' : '') +
    '</p><p class="item__desc">' + echapper(p.description) + '</p></div>' +
    '<button class="item__more" type="button" aria-label="Voir le détail : ' +
    echapper(p.nom) + '"></button></article>';
}

/** Où commence et finit une rubrique dans le fichier. */
function rubrique(html, cat) {
  const re = /<div class="menu-cat" data-cat="([a-z-]+)">[\s\S]*?(?=<div class="menu-cat" data-cat=|<p class="menu-foot")/g;
  let m;
  while ((m = re.exec(html))) {
    if (m[1] === cat) return { debut: m.index, fin: m.index + m[0].length, texte: m[0] };
  }
  return null;
}

/** Le plat, sa rubrique et son balisage actuel. */
function trouver(html, carte, id) {
  const cat = carte.categories.find((c) => c.plats.some((p) => p.id === id));
  if (!cat) throw new RefusCarte('Plat introuvable sur la carte : ' + id);
  const m = html.match(new RegExp('<article class="item" data-plat="' + id + '">[\\s\\S]*?<\\/article>'));
  if (!m) throw new RefusCarte('Ce plat ne peut pas être modifié d’ici : ' + id);
  return { cat, plat: cat.plats.find((p) => p.id === id), article: m[0], position: m.index };
}

/**
 * Relit la carte modifiée avant de la rendre. Si outils/carte.js n'arrive
 * plus à la lire, la construction du site échouerait dans une minute ; on
 * préfère refuser maintenant, devant le gérant, avec la raison.
 */
function relire(html) {
  try {
    return analyser(html);
  } catch (e) {
    throw new RefusCarte('Modification refusée, elle casserait la carte : ' + e.message);
  }
}

/* -------------------------------------------------------------------------- */

/**
 * Ajoute un plat à la fin d'une rubrique.
 * @returns {{html:string, id:string, resume:string}}
 */
function ajouter(html, entree) {
  const carte = relire(html);
  const cat = carte.categories.find((c) => c.id === entree.categorie);
  if (!cat) throw new RefusCarte('Rubrique inconnue.');
  const { nom, description } = champs(entree);

  let prix;
  if (cat.type === 'unite') {
    prix = Number(entree.prix);
    if (!Number.isInteger(prix) || prix < 10 || prix > 100000) {
      throw new RefusCarte('Indiquez le prix du plat (entre 0,10 € et 1 000 €).');
    }
  }

  // Un identifiant neuf, tiré du nom, qui ne heurte aucun plat existant —
  // ni sa photo : « kebab » ne doit pas récupérer la photo d'un ancien Kebab.
  const pris = new Set();
  for (const c of carte.categories) for (const p of c.plats) pris.add(p.id);
  for (const s of carte.supplements) pris.add(s.id);
  const base = slug(nom) || 'plat';
  let id = base;
  for (let i = 2; pris.has(id) || /^_/.test(id); i++) id = base + '-' + i;

  const r = rubrique(html, cat.id);
  const fin = r.texte.lastIndexOf('</article>');
  if (fin === -1) throw new RefusCarte('Rubrique sans plat : ajout impossible d’ici.');
  const coupe = r.debut + fin + '</article>'.length;
  // même retrait que la ligne précédente, pour que le fichier reste lisible
  const ligne = html.slice(html.lastIndexOf('\n', coupe - 1) + 1, coupe);
  const retrait = (ligne.match(/^\s*/) || [''])[0];

  const article = rendre({
    id, nom, description, prix,
    img: ILLUSTRATION[cat.type], badges: badgeHtml(entree.badge)
  });
  const neuf = html.slice(0, coupe) + '\n' + retrait + article + html.slice(coupe);

  const relue = relire(neuf);
  const lu = relue.categories.find((c) => c.id === cat.id).plats.find((p) => p.id === id);
  if (!lu || lu.nom !== nom) throw new RefusCarte('Le plat ajouté ne se relit pas correctement.');
  return { html: neuf, id, resume: 'ajout de « ' + nom + ' » (' + cat.nom + ')' };
}

/**
 * Renomme un plat, change ses ingrédients ou son étiquette. Son identifiant,
 * sa photo et son prix ne bougent pas.
 */
function modifier(html, entree) {
  const carte = relire(html);
  const id = String(entree.id || '');
  const t = trouver(html, carte, id);
  const { nom, description } = champs(entree);

  const img = (t.article.match(/<img class="item__img" src="([^"]*)"/) || [])[1] || null;
  const badges = entree.badge === undefined || entree.badge === 'garder'
    ? (t.article.match(/(<span class="badge badge--[a-z]+">[^<]*<\/span>)+/) || [''])[0]
    : badgeHtml(entree.badge);

  const article = rendre({
    id, nom, description, img, badges,
    prix: t.cat.type === 'unite' ? t.plat.prix : undefined
  });
  const neuf = html.slice(0, t.position) + article + html.slice(t.position + t.article.length);

  const relue = relire(neuf);
  const lu = relue.categories.find((c) => c.id === t.cat.id).plats.find((p) => p.id === id);
  if (!lu || lu.nom !== nom) throw new RefusCarte('Le plat modifié ne se relit pas correctement.');
  return {
    html: neuf, id,
    resume: (t.plat.nom !== nom ? '« ' + t.plat.nom + ' » devient « ' + nom + ' »' : 'modification de « ' + nom + ' »')
  };
}

/** Retire un plat de la carte. Une rubrique ne peut pas être vidée. */
function retirer(html, entree) {
  const carte = relire(html);
  const id = String(entree.id || '');
  const t = trouver(html, carte, id);
  if (t.cat.plats.length <= 1) {
    throw new RefusCarte('C’est le dernier plat de « ' + t.cat.nom + ' » : une rubrique ne peut pas être vide.');
  }
  // la ligne entière part, retrait compris
  const debut = html.lastIndexOf('\n', t.position - 1);
  const neuf = html.slice(0, debut) + html.slice(t.position + t.article.length);

  const relue = relire(neuf);
  if (relue.categories.some((c) => c.plats.some((p) => p.id === id))) {
    throw new RefusCarte('Le plat est encore lu sur la carte après retrait.');
  }
  return { html: neuf, id, resume: 'retrait de « ' + t.plat.nom + ' »' };
}

module.exports = { ajouter, modifier, retirer, RefusCarte, BADGES, rendre, rubrique };
