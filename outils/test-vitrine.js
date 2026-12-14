/* ==========================================================================
   La vitrine dit-elle la même chose que la caisse ?
   --------------------------------------------------------------------------
   outils/vitrine.js réécrit l'accueil et les coordonnées à partir du
   pilotage. Ce qui se joue ici, c'est la confiance du client : un prix lu
   sur la carte doit être le prix payé au panier, un numéro affiché doit
   sonner chez le restaurant.

   On travaille sur une copie du site, jamais sur le dépôt : la vitrine ne
   doit pas y être écrite (voir l'en-tête d'outils/vitrine.js).
   ========================================================================== */
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');

const RACINE = path.join(__dirname, '..');
const vitrine = require('./vitrine');
const { plats: lirePlats } = require('./carte');

let vert = 0;
const rouges = [];
function ok(nom, condition, detail) {
  if (condition) { vert++; console.log('  ok  ' + nom); }
  else { rouges.push(nom + (detail ? ' — ' + detail : '')); console.log('  KO  ' + nom + (detail ? ' — ' + detail : '')); }
}
function titre(t) { console.log('\n── ' + t + ' ' + '─'.repeat(Math.max(0, 42 - t.length))); }

const euros = (c) => (c / 100).toFixed(2).replace('.', ',') + ' €';
const lire = (racine, rel) => fs.readFileSync(path.join(racine, rel), 'utf8');

/** Une copie fraîche des fichiers suivis du dépôt. */
function copie() {
  const dest = fs.mkdtempSync(path.join(os.tmpdir(), 'vitrine-'));
  const suivis = execFileSync('git', ['ls-files', '-z'], { cwd: RACINE })
    .toString('utf8').split('\0').filter(Boolean);
  for (const f of suivis) {
    if (!/\.(html|js|json|txt|xml|css)$/.test(f)) continue;
    const src = path.join(RACINE, f);
    if (!fs.existsSync(src)) continue;
    fs.mkdirSync(path.dirname(path.join(dest, f)), { recursive: true });
    fs.copyFileSync(src, path.join(dest, f));
  }
  // l'accueil tel qu'il est sur le disque, marqueurs compris
  fs.copyFileSync(path.join(RACINE, 'index.html'), path.join(dest, 'index.html'));
  return dest;
}

/** Les prix affichés par la carte de l'accueil, lus comme outils/carte.js. */
function prixAffiches(html) {
  const out = new Map();
  const re = /<div class="menu-cat" data-cat="([a-z-]+)">([\s\S]*?)(?=<div class="menu-cat" data-cat=|<p class="menu-foot")/g;
  let c;
  while ((c = re.exec(html))) {
    const [, id, corps] = c;
    let t;
    const ret = /price-tag"><span>([^<]*)<\/span><b>([^<]*)<\/b>/g;
    while ((t = ret.exec(corps))) out.set(id + ':' + t[1].trim().toLowerCase(), t[2]);
    for (const p of lirePlats(corps)) {
      if (typeof p.prix !== 'number') continue;
      const affiche = (corps.match(new RegExp('item__name">' +
        p.nom.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/&/g, '&(?:amp;)?')
          .replace(/’/g, '[’\']') + '</span><span class="item__price">([^<]*)<')) || [])[1];
      out.set(id + ':' + p.id, affiche);
    }
  }
  return out;
}

/* Le pilotage d'Anas tel qu'il était en décembre 2026, plus des coordonnées. */
const PILOTAGE = {
  service: { ouvert: true, motif: '' },
  ruptures: [],
  prix: {
    'cat:tomate:large': 1490,
    'cat:creme:large': 1590,          // volontairement différent de la tomate
    'cat:tradition:large': 1290,
    'plat:maxi-tenders': 690,
    'plat:bouteille-d-eau': 150,
    'supp:supplement-viande': 245
  },
  livraison: { minimum: 1380, frais: 245 },
  etablissement: { telephone: '0612345678', email: 'contact@anaspizza.fr' }
};

(function () {
  const carte = JSON.parse(lire(RACINE, 'assets/data/carte.json'));
  const attendu = vitrine.carteEnVigueur(carte, PILOTAGE);

  /* ------------------------------------------------------------------ */
  titre('le dépôt garde les valeurs d’origine');

  const avant = lire(RACINE, 'index.html');
  const r = spawnSync(process.execPath, [path.join(__dirname, 'vitrine.js')], {
    cwd: RACINE,
    env: Object.assign({}, process.env, { VERCEL: '', VITRINE: '' })
  });
  ok('en local, la construction ne touche pas à la vitrine',
    r.status === 0 && lire(RACINE, 'index.html') === avant, String(r.stdout));
  // Une vitrine commitée par erreur ferait de ses prix les prix d'origine :
  // le bouton « revenir au prix de la carte » ne ramènerait plus nulle part.
  ok('l’accueil du dépôt porte le numéro d’origine',
    /02 59 10 01 98/.test(avant) && /\+33259100198/.test(avant));
  ok('et les prix de la carte d’origine',
    /data-cat="tomate">[\s\S]*?<b>10,90 €<\/b>/.test(avant));

  /* ------------------------------------------------------------------ */
  const site = copie();
  const bilan = vitrine.appliquer({ racine: site, pilotage: PILOTAGE });
  const html = lire(site, 'index.html');

  titre('la carte de l’accueil');

  const affiches = prixAffiches(html);
  const ecarts = [];
  for (const cat of attendu.categories) {
    for (const t of cat.tailles) {
      const a = affiches.get(cat.id + ':' + t.nom.toLowerCase());
      if (a !== euros(t.prix)) ecarts.push(cat.id + ' ' + t.nom + ' : ' + a + ' ≠ ' + euros(t.prix));
    }
    if (cat.type !== 'pizza') {
      for (const p of cat.plats) {
        const a = affiches.get(cat.id + ':' + p.id);
        if (a !== euros(p.prix)) ecarts.push(p.id + ' : ' + a + ' ≠ ' + euros(p.prix));
      }
    }
  }
  ok('chaque prix affiché est celui que la commande facture',
    ecarts.length === 0 && affiches.size > 20, ecarts.slice(0, 4).join(' | '));
  ok('la Tomate large est bien à 14,90 €, pas à 10,90 €',
    affiches.get('tomate:large') === '14,90 €', affiches.get('tomate:large'));
  ok('un prix non modifié reste celui de la carte',
    affiches.get('tomate:medium') === '7,90 €');

  for (const g of attendu.supplements) {
    const re = new RegExp('item__price">\\+ ' + euros(g.prix).replace(',', ','));
    if (!re.test(html)) ecarts.push(g.id);
  }
  ok('les suppléments gardent leur « + »', /item__price">\+ 2,45 €/.test(html) &&
    /item__price">\+ 0,50 €/.test(html));

  titre('les phrases de l’accueil');

  const marque = (nom) => {
    const out = [];
    const re = new RegExp('data-vitrine="' + nom + '"[^>]*>([^<]*(?:<(?!/)[^<]*)*?)</', 'g');
    let m;
    while ((m = re.exec(html))) out.push(m[1]);
    return out;
  };
  ok('les frais de livraison sont les mêmes partout',
    marque('livraison-frais').length === 3 && marque('livraison-frais').every((x) => x === '2,45 €'),
    marque('livraison-frais').join(' / '));
  ok('le minimum de commande aussi',
    marque('livraison-minimum').length === 3 && marque('livraison-minimum').every((x) => x === '13,80 €'));
  ok('« la pizza à partir de » suit le plus petit prix',
    marque('prix-depart')[0] === '6,90 €', marque('prix-depart')[0]);
  ok('l’ancien « 1 € de frais » a disparu', !/<dd[^>]*>1 €<\/dd>/.test(html));

  const faq = vitrine.phrasePrix(attendu);
  ok('la FAQ des prix cite les nouveaux prix', /14,90 € en large/.test(faq) && /15,90 € en large/.test(faq), faq);
  ok('et ne regroupe plus deux familles qui n’ont plus le même prix',
    !/base tomate et base crème fraîche/.test(faq), faq);
  ok('mais regroupe celles qui l’ont encore',
    /traditionnelles et végétariennes|végétariennes et traditionnelles/.test(
      vitrine.phrasePrix(vitrine.carteEnVigueur(carte, { prix: {} }))));
  ok('les suppléments de la fiche plat suivent',
    /Viande \+ 2,45 €/.test(marque('supplements')[0] || ''), marque('supplements')[0]);

  titre('ce que Google lit');

  let d = null;
  try {
    d = JSON.parse(html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1]);
  } catch (e) { /* d reste nul */ }
  ok('les données structurées restent lisibles', d && Array.isArray(d['@graph']));
  const g = (d && d['@graph']) || [];
  const resto = g.find((n) => [].concat(n['@type']).indexOf('Restaurant') !== -1) || {};
  const ps = ((resto.potentialAction || [])[0] || {}).priceSpecification || {};
  ok('le numéro et l’e-mail sont les nouveaux',
    resto.telephone === '+33612345678' && resto.email === 'contact@anaspizza.fr');
  ok('les frais et le minimum de livraison aussi',
    ps.price === '2.45' && ps.eligibleTransactionVolume && ps.eligibleTransactionVolume.minPrice === '13.80',
    JSON.stringify(ps));
  const menu = g.find((n) => n['@type'] === 'Menu') || {};
  const tomate = (menu.hasMenuSection || []).find((s) => s.name === 'Base sauce tomate') || {};
  ok('la rubrique tomate annonce 14,90 €', /Large 14,90 €/.test(tomate.description || ''),
    tomate.description);
  const faqGoogle = g.find((n) => n['@type'] === 'FAQPage') || {};
  const visibles = [];
  const re = /<details class="faq__item">[\s\S]*?<div class="faq__body">([\s\S]*?)<\/div>\s*<\/details>/g;
  let m;
  while ((m = re.exec(html))) visibles.push(m[1].replace(/<[^>]+>/g, '').replace(/&nbsp;/g, '\u00a0').replace(/\s+/g, ' ').trim());
  ok('la FAQ lue par Google est mot pour mot celle du visiteur',
    (faqGoogle.mainEntity || []).length === visibles.length && visibles.length > 0 &&
    faqGoogle.mainEntity.every((q, i) => q.acceptedAnswer.text === visibles[i]));

  titre('le téléphone et l’e-mail, partout');

  const servis = [];
  for (const f of fs.readdirSync(site)) if (/\.(html|txt|xml)$/.test(f)) servis.push(f);
  for (const f of fs.readdirSync(path.join(site, 'assets/js'))) servis.push('assets/js/' + f);
  const restes = servis.filter((f) =>
    /02 59 10 01 98|0259100198|\+33259100198|anas\.pizza\.original@gmail\.com/.test(lire(site, f)));
  ok('plus aucune trace de l’ancien numéro ni de l’ancienne adresse', restes.length === 0,
    restes.join(', '));
  ok('les liens d’appel composent le nouveau numéro',
    /href="tel:\+33612345678"/.test(html) && /tel:\+33612345678/.test(lire(site, 'assets/js/commande.js')));
  ok('les pages légales ont la nouvelle adresse',
    /contact@anaspizza\.fr/.test(lire(site, 'mentions-legales.html')));
  ok('les e-mails envoyés par le serveur ne sont pas réécrits à la construction',
    /02 59 10 01 98/.test(lire(site, 'api/_pilotage.js')),
    'ils lisent le pilotage eux-mêmes (api/_courriel.js)');
  ok('il y en avait bien à remplacer', bilan.remplacements > 50, String(bilan.remplacements));

  /* ------------------------------------------------------------------ */
  titre('les phrases du site sont bien celles qu’on remplace');

  // Si quelqu'un reformule une phrase du site, elle ne suivrait plus les
  // réglages sans que personne ne s'en aperçoive. Ces contrôles le disent.
  const P = require('../api/_pilotage');
  const servisDepot = [];
  for (const f of fs.readdirSync(RACINE)) if (/\.(html|txt)$/.test(f)) servisDepot.push(lire(RACINE, f));
  for (const f of fs.readdirSync(path.join(RACINE, 'assets/js'))) servisDepot.push(lire(RACINE, 'assets/js/' + f));
  const tout = servisDepot.join('\n');
  const absentes = Object.keys(vitrine.PHRASES_HORAIRES)
    .filter((k) => tout.indexOf(vitrine.PHRASES_HORAIRES[k]) === -1);
  ok('chaque phrase d’horaires est présente dans les pages', absentes.length === 0, absentes.join(', '));
  const hOrigine = vitrine.textesHoraires(P.horairesEnVigueur({}, carte.livraison.creneaux));
  const differentes = Object.keys(vitrine.PHRASES_HORAIRES)
    .filter((k) => hOrigine.phrases[k] !== vitrine.PHRASES_HORAIRES[k]);
  ok('et se régénère mot pour mot avec les horaires d’origine', differentes.length === 0,
    differentes.map((k) => hOrigine.phrases[k]).join(' | '));
  ok('chaque description de la zone est présente',
    vitrine.PHRASES_ZONE.every((ph) => tout.indexOf(ph) !== -1),
    vitrine.PHRASES_ZONE.filter((ph) => tout.indexOf(ph) === -1).join(' | '));
  const demenage = P.coordonnees({ etablissement: { adresse: { rue: '3 rue Crébillon', cp: '44000', ville: 'Nantes' } } });
  const formes = P.remplacementsAdresse(demenage).map((x) => x[0]);
  ok('chaque forme de l’adresse est présente', formes.every((f) => tout.indexOf(f) !== -1),
    formes.filter((f) => tout.indexOf(f) === -1).join(' | '));
  const texteDe = (marqueur) => ((avant.match(new RegExp('data-vitrine="' + marqueur + '">([\\s\\S]*?)</p>')) || [])[1] || '')
    .replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
  ok('les textes d’origine de l’espace de gestion sont ceux du site',
    texteDe('texte-accueil') === P.TEXTES.accueil && texteDe('texte-maison') === P.TEXTES.maison,
    texteDe('texte-accueil').slice(0, 60));

  /* ------------------------------------------------------------------ */
  titre('un restaurant qui change tout');

  const TOUT = {
    prix: {},
    livraison: { minimum: 1500, frais: 300 },
    etablissement: { telephone: '0612345678', email: 'contact@anaspizza.fr',
      adresse: { rue: '3 rue Crébillon', cp: '44000', ville: 'Nantes' } },
    horaires: {
      jours: { lundi: { ferme: true, ouverture: '11:30', fermeture: '02:00' } },
      livraison: { debut: '18:00', fin: '23:30' }, emporter: { debut: '11:30', fin: '01:30' }
    },
    zone: [{ cp: '44000', nom: 'Nantes' }, { cp: '44400', nom: 'Rezé' }],
    textes: { annonce: 'Fermé le 25 <décembre>', accueil: 'La meilleure pizza de Nantes & environs.' }
  };
  const site2 = copie();
  vitrine.appliquer({ racine: site2, pilotage: TOUT });
  const h2 = lire(site2, 'index.html');
  const servis2 = [];
  for (const f of fs.readdirSync(site2)) if (/\.(html|txt|xml)$/.test(f)) servis2.push(f);
  for (const f of fs.readdirSync(path.join(site2, 'assets/js'))) servis2.push('assets/js/' + f);
  const tout2 = servis2.map((f) => lire(site2, f)).join('\n');

  ok('plus aucune trace de l’ancienne adresse', !/Duguay/.test(tout2),
    servis2.filter((f) => /Duguay/.test(lire(site2, f))).join(', '));
  ok('les liens d’itinéraire mènent à la nouvelle', /destination=3\+rue\+Cr%C3%A9billon\+44000\+Nantes/.test(h2));
  // les phrases qui ont changé ; celle de l'emporter, réglé à l'identique, reste
  const h2t = vitrine.textesHoraires(P.horairesEnVigueur(TOUT, carte.livraison.creneaux)).phrases;
  const restees = Object.keys(vitrine.PHRASES_HORAIRES)
    .filter((k) => h2t[k] !== vitrine.PHRASES_HORAIRES[k] && tout2.indexOf(vitrine.PHRASES_HORAIRES[k]) !== -1);
  ok('plus aucune phrase d’horaires d’origine qui aurait dû changer', restees.length === 0 &&
    Object.keys(vitrine.PHRASES_HORAIRES).filter((k) => h2t[k] !== vitrine.PHRASES_HORAIRES[k]).length >= 8,
    restees.join(', '));
  ok('le tableau dit lundi fermé', /data-vitrine="jour-lundi">Fermé</.test(h2));
  ok('le bandeau dit 6 jours sur 7', /data-count="6">6<\/span>j\/7/.test(h2) && /Fermé le lundi/.test(h2));
  ok('l’accroche dit « sauf le lundi »', /Ouvert dès 11h30, sauf le lundi/.test(h2));
  ok('la FAQ donne les nouvelles heures de livraison', /de 18h à 23h30/.test(h2));
  ok('la zone devient la liste des villes livrées', /Nantes et Rezé/.test(h2) &&
    !/communes limitrophes, jusqu’à Saint-Herblain/.test(h2));
  ok('l’annonce s’affiche, échappée', /<div class="annonce" id="annonce" role="status"><p class="container" data-vitrine="annonce">Fermé le 25 &lt;décembre&gt;<\/p>/.test(h2));
  ok('le texte d’accueil réécrit, échappé', /La meilleure pizza de Nantes &amp; environs\./.test(h2));

  let d2 = null;
  try { d2 = JSON.parse(h2.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1]); } catch (e) {}
  const r2 = d2 && d2['@graph'].find((n) => [].concat(n['@type']).indexOf('Restaurant') !== -1);
  ok('Google : nouvelle adresse, et plus de coordonnées GPS fausses', r2 &&
    r2.address.streetAddress === '3 rue Crébillon' && !r2.geo);
  ok('Google : le lundi n’est plus un jour d’ouverture', r2 &&
    r2.openingHoursSpecification.every((x) => x.dayOfWeek.indexOf('Monday') === -1) &&
    r2.openingHoursSpecification.some((x) => x.dayOfWeek.indexOf('Sunday') !== -1));
  ok('Google : la zone livrée', r2 && r2.areaServed.map((c) => c.name).join(',') === 'Nantes,Rezé');
  const fq = d2 && d2['@graph'].find((n) => n['@type'] === 'FAQPage');
  ok('Google : la FAQ suit la FAQ visible', fq && /sauf le lundi/.test(fq.mainEntity[0].acceptedAnswer.text),
    fq && fq.mainEntity[0].acceptedAnswer.text);
  fs.rmSync(site2, { recursive: true, force: true });

  /* ------------------------------------------------------------------ */
  titre('un plat ajouté depuis l’espace de gestion');

  const cs = require('../api/_carte-source');
  const site3 = copie();
  const ajoute = cs.ajouter(lire(site3, 'index.html'), {
    categorie: 'boissons', nom: 'Oasis Tropical', description: '33 cl', prix: 200, badge: 'new' });
  fs.writeFileSync(path.join(site3, 'index.html'), ajoute.html);
  const { analyser } = require('./carte');
  const carte3 = analyser(ajoute.html);
  fs.writeFileSync(path.join(site3, 'assets/data/carte.json'), JSON.stringify(carte3));
  vitrine.appliquer({ racine: site3, pilotage: { prix: { 'plat:oasis-tropical': 250 } } });
  ok('il est à la carte, à son prix piloté', /data-plat="oasis-tropical">[\s\S]*?item__price">2,50 €/.test(lire(site3, 'index.html')));
  ok('avec l’illustration commune en attendant sa photo',
    carte3.categories.find((c) => c.id === 'boissons').plats.find((p) => p.id === 'oasis-tropical').photo ===
    'assets/img/plats/_plat.svg' && fs.existsSync(path.join(RACINE, 'assets/img/plats/_plat.svg')) &&
    fs.existsSync(path.join(RACINE, 'assets/img/plats/_pizza.svg')));
  fs.rmSync(site3, { recursive: true, force: true });

  const brut = lire(RACINE, 'index.html');
  const piege = cs.ajouter(brut, { categorie: 'tomate', nom: '<img src=x onerror=alert(1)>',
    description: 'Tomate, "mozzarella" & co' });
  ok('un nom piégé est neutralisé', piege.html.indexOf('<img src=x') === -1 &&
    /&lt;img src=x onerror=alert\(1\)&gt;/.test(piege.html));
  ok('un nom déjà pris reçoit un identifiant à lui, sans voler la photo de l’autre',
    cs.ajouter(brut, { categorie: 'tomate', nom: 'Tikka', description: 'Une autre tikka' }).id === 'tikka-2');
  const desserts = analyser(brut).categories.find((c) => c.id === 'desserts').plats.map((p) => p.id);
  let vide = brut;
  let refusDernier = '';
  try { for (const id of desserts) vide = cs.retirer(vide, { id }).html; } catch (e) { refusDernier = e.message; }
  ok('une rubrique ne peut pas être vidée', /dernier plat/.test(refusDernier), refusDernier);

  titre('rejouable sans dégât');

  const instantane = servis.map((f) => lire(site, f)).join('\0');
  vitrine.appliquer({ racine: site, pilotage: PILOTAGE });
  ok('appliquer deux fois donne exactement le même site',
    servis.map((f) => lire(site, f)).join('\0') === instantane);

  const neutre = copie();
  const b0 = vitrine.appliquer({ racine: neutre, pilotage: {} });
  ok('sans réglage, aucune coordonnée n’est touchée', b0.remplacements === 0);
  ok('et l’accueil annonce la carte d’origine',
    prixAffiches(lire(neutre, 'index.html')).get('tomate:large') === '10,90 €');

  fs.rmSync(site, { recursive: true, force: true });
  fs.rmSync(neutre, { recursive: true, force: true });

  console.log('');
  if (rouges.length) {
    console.error('ÉCHEC — ' + rouges.length + ' contrôle(s) :');
    rouges.forEach((x) => console.error('  • ' + x));
    process.exit(1);
  }
  console.log('Tout est vert — ' + vert + ' contrôles sur la vitrine.');
})();
