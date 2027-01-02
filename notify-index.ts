// @ts-nocheck
// Généré automatiquement par build.py : ne pas modifier à la main.
import webpush from "npm:web-push@3.6.7";

/* ---------- Moteur de scoring ---------- */
const W = r => 19 - r;                               // poids d'un athlète selon son rang réel : 18 pour le 1er, 9 pour le 10e (le 1er vaut 2 fois le 10e)
const SNIPER = 40;                                   // maximum du Pifomètre : autant qu'un classement parfait à cote ×1 (4 pts × 10 athlètes)
const SMAX = 270;                                    // poids total des deux Top 10 (135 par classement)
const PREC = d => Math.max(0, 1 - 0.2 * d);         // précision d'un athlète : -20 % par rang d'écart, plancher à 0 % (à partir de 5 rangs)
const pts = d => d === 0 ? 4 : d === 1 ? 3 : d === 2 ? 2 : 1;      // score de placement : 4-3-2-1
const CHAMP = 4;                                     // bonus champion (x cote)
const norm = s => String(s || '').trim().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[´'’`]/g, "'").replace(/\s+/g, ' ');
// ×2 si un seul joueur l'a, ×1 si tous l'ont, proportionnel entre les deux, arrondi à une décimale
const cote = (k, N) => N <= 1 ? 1 : Math.round(10 * Math.min(2, Math.max(1, 2 - (k - 1) / (N - 1)))) / 10;
const malus = N => N <= 2 ? 0 : N === 3 ? 2 : N === 4 ? 3 : 5;
const looserOn = (N, k) => N <= 2 ? false : (N <= 4 ? k === N - 1 : k >= 0.8 * N);
const CLS = [['monde', 'Monde'], ['france', 'France']];
const keyOf = (st, s) => { const x = norm(s); if (st.distinct && st.distinct[x]) return 'raw:' + String(s || '').trim().toLowerCase().replace(/\s+/g, ' '); return (st.aliases && st.aliases[x]) || x; };

/* Meilleur cas réaliste sur les rangs encore à dévoiler (1..m), avec les seuls athlètes du joueur pas encore tombés (positions free) :
   on couvre d'abord le plus de poids possible, puis on maximise la justesse. Retourne le poids ajouté, la justesse ajoutée et le nombre d'athlètes trouvés. */
function bestFill(free, m) {
  const P = free.length, size = 1 << P;
  let dp = new Float64Array(size).fill(-1), dw = new Float64Array(size), dq = new Float64Array(size); dp[0] = 0;
  for (let r = 1; r <= m; r++) {
    const nd = dp.slice(), nw = dw.slice(), nq = dq.slice();
    for (let mask = 0; mask < size; mask++) {
      if (dp[mask] < 0) continue;
      for (let j = 0; j < P; j++) {
        if (mask & (1 << j)) continue;
        const q = PREC(Math.abs(free[j] - (r - 1))), v = dp[mask] + 100 * W(r) + q, nm = mask | (1 << j);
        if (v > nd[nm] + 1e-9) { nd[nm] = v; nw[nm] = dw[mask] + W(r); nq[nm] = dq[mask] + q; }
      }
    }
    dp = nd; dw = nw; dq = nq;
  }
  let best = 0, bk = 0; for (let k = 0; k < size; k++) if (dp[k] > dp[best] + 1e-9) best = k;
  for (let j = 0; j < P; j++) if (best & (1 << j)) bk++;
  return { W: dw[best], Q: dq[best], k: bk };
}
const nOf = (nn, c) => typeof nn === 'number' ? nn : (nn[c] || 0);
function compute(st, nn, lg) {
  const cn = s => keyOf(st, s);
  const ids = lg.members, N = ids.length, res = {}, kAll = {};
  ids.forEach(p => res[p] = { cl: {} });
  for (const [c] of CLS) {
    const n = nOf(nn, c);
    const k = {};
    ids.forEach(p => new Set(st.picks[p][c].map(cn).filter(Boolean)).forEach(a => { k[a] = (k[a] || 0) + 1; }));
    kAll[c] = k;
    const actualRaw = st.actual[c], actual = actualRaw.map(cn), rev = {};
    /* Ex aequo : le second athlète du rang t est stocké en case 10 + t. Les deux athlètes occupent les places t et t+1 : un joueur qui en a mis un à l'une de ces deux places a tout bon (écart 0). */
    const exOk = t => !(typeof nn === 'object' && nn.ex) || !!(nn.ex[c] && nn.ex[c][t]);
    const tieAt = t => t >= 1 && t <= 10 && t >= 11 - n && !!actual[9 + t] && exOk(t);
    const slots = []; for (let r = 10; r >= 11 - n && r >= 1; r--) { slots.push(r); if (tieAt(r)) slots.push(10 + r); }
    slots.forEach(sl => { if (actual[sl - 1]) rev[actual[sl - 1]] = sl; });
    ids.forEach(p => {
      const raw = st.picks[p][c], picks = raw.map(cn), first = {};
      picks.forEach((a, i) => { if (a && !(a in first)) first[a] = i; });
      let placement = 0, champion = 0, looser = 0, Wf = 0, Q = 0, nF = 0; const rows = [], misses = [];
      picks.forEach((a, i) => {
        const row = { i, name: raw[i] || '', status: 'pending' };
        if (!a) row.status = 'empty';
        else if (first[a] !== i) row.status = 'dup';
        else if (a in rev) {
          const sl = rev[a], r = sl > 10 ? sl - 10 : sl, tt = (sl > 10 || tieAt(sl)) ? r : 0, pp = i + 1;
          const d = tt ? Math.min(Math.abs(pp - tt), Math.abs(pp - Math.min(tt + 1, 10))) : Math.abs(i - (r - 1)), b = pts(d), cc = cote(k[a], N);
          Object.assign(row, { status: 'hit', rank: r, slot: sl, ex: sl > 10, d, base: b, cote: cc, pts: b * cc, k: k[a] });
          placement += b * cc; Wf += W(r); Q += PREC(d); nF += 1;
          if (r === 1 && i === 0) { champion += CHAMP * cc; row.champ = CHAMP * cc; }
        } else if (n === 10) row.status = 'out';
        rows.push(row);
      });
      slots.forEach(r => {
        const a = actual[r - 1];
        if (a && !(a in first) && looserOn(N, k[a] || 0)) { misses.push({ name: actualRaw[r - 1], rank: r, k: k[a] || 0 }); }
      });
      const hits = rows.filter(x => x.status === 'hit');
      const stats = { revealed: slots.filter(sl => actual[sl - 1]).length, found: hits.length, exact: hits.filter(x => x.d === 0).length, near: hits.filter(x => x.d === 1).length };
      const free = []; picks.forEach((a, i) => { if (a && first[a] === i && !(a in rev)) free.push(i); });
      const fill = bestFill(free, 10 - n);   // meilleur cas réaliste avec les athlètes que le joueur peut encore trouver
      res[p].cl[c] = { placement, champion, looser, Wf, Q, nF, fill, stats, rows, misses };
    });
  }
  ids.forEach(p => {
    const m = res[p].cl.monde, f = res[p].cl.france, Wf = m.Wf + f.Wf, Q = m.Q + f.Q, nF = m.nF + f.nF;
    // couverture : part pondérée des athlètes trouvés ; précision : placement moyen des athlètes trouvés (100 % = tous au bon rang)
    const Wpot = Wf + m.fill.W + f.fill.W, Qpot = Q + m.fill.Q + f.fill.Q, npot = nF + m.fill.k + f.fill.k;   // meilleur cas réaliste
    const cA = Math.min(1, Wf / SMAX), pA = nF > 0 ? Q / nF : 0, cP = Math.min(1, Wpot / SMAX), pP = npot > 0 ? Qpot / npot : 0;
    const sA = SNIPER * cA * cA * pA, sP = Math.max(sA, SNIPER * cP * cP * pP);   // Pifomètre = 40 × couverture² × précision
    const st = { revealed: m.stats.revealed + f.stats.revealed, found: m.stats.found + f.stats.found, exact: m.stats.exact + f.stats.exact, near: m.stats.near + f.stats.near };
    res[p].sniper = { acq: sA, pot: sP - sA, lost: SNIPER - sP, couv: { now: 100 * cA, max: 100 * cP }, prec: { now: 100 * pA, max: 100 * pP }, stats: st };
    res[p].monde = m.placement; res[p].france = f.placement;
    // looser : une seule fois, quel que soit le nombre d'athlètes manqués (imputé au premier athlète manqué)
    if (m.misses.length) { m.looser = -malus(N); m.misses[0].pays = true; } else if (f.misses.length) { f.looser = -malus(N); f.misses[0].pays = true; }
    res[p].champion = m.champion + f.champion; res[p].looser = m.looser + f.looser;
    res[p].total = m.placement + f.placement + res[p].champion + res[p].looser + res[p].sniper.acq;
  });
  return { res, N, k: kAll };
}

/* ---------- Notifications : banque de messages et construction des événements ----------
   Ce bloc est partagé entre la démo, la fonction serveur « notify » et les tests. Il ne touche ni au réseau ni à l'écran.
   Variables disponibles dans les messages : {athlete} {rang} {classement} {pts} {malus} {manque} {rival} {ligue} */
const NB = {
  j7: [
    "Plus que 7 jours pour boucler tes pronos : il te manque {manque}. Eurosport ne pronostique pas à ta place.",
    "7 jours avant la clôture, et ton Top 10 a des trous : {manque} à trouver. Le flair, ça se travaille.",
    "Clôture dans 7 jours. Il manque {manque} dans tes pronos. Ton nez a encore le temps de renifler."
  ],
  j3: [
    "Plus que 3 jours : il te manque encore {manque}. Les devins de ta ligue, eux, ont déjà fini.",
    "3 jours avant la clôture et {manque} manquant dans tes pronos. On ne gagne pas un Ballon d'or avec une feuille blanche.",
    "Clôture dans 3 jours, il manque {manque}. Le suspense est insoutenable. Surtout pour ta ligue."
  ],
  j1: [
    "Plus que 24 heures ! Il te manque {manque}. Après, plus de retour possible.",
    "Clôture dans 24 heures, et {manque} à compléter. Tic tac, tic tac.",
    "Dernier jour avant la clôture. Un Top 10 incomplet, c'est un nez bouché : complète tes {manque}."
  ],
  h3: [
    "Dans 3 heures, les jeux sont faits. Il te manque {manque}. C'est maintenant ou jamais.",
    "Plus que 3 heures. {manque} à trouver, et tu le sais très bien.",
    "Clôture dans 3 heures. Ceux qui hésitent encore finissent derniers : il te manque {manque}."
  ],
  valider: [
    "Tes athlètes sont saisis, mais tes pronos ne sont pas validés. Un petit clic et c'est réglé.",
    "Presque ! Il ne te reste qu'à valider tes pronos avant la clôture.",
    "Tout est rempli, rien n'est validé. Va appuyer sur le bouton, on t'attend."
  ],
  complet: [
    "Plus que 24 heures. Tes pronos sont complets : es-tu vraiment sûr de toi ? Il est encore temps d'ajuster.",
    "Top 10 complets, bravo. Mais es-tu vraiment sûr de toi ? Une dernière relecture avant la clôture ?",
    "Pronos bouclés. Tu as encore un peu de temps pour ajuster : es-tu vraiment sûr de toi ?"
  ],
  close: [
    "🎰 Les jeux sont faits, rien ne va plus ! Les pronos de ta ligue sont visibles.",
    "Clôture : les pronos sont verrouillés et visibles. Va voir ce que mijotent tes adversaires.",
    "Clôture : les dés sont jetés. Les pronos de ta ligue sont visibles. Que le meilleur gagne."
  ],
  exact: [
    "{athlete} est {rang} en {classement}, pile là où tu l'avais mis. +{pts} pts. Quel flair !",
    "{athlete} {rang} en {classement} : tu l'avais vu, en plein dans le mille. +{pts} pts. T'es un devin.",
    "Bingo ! {athlete} à la place {rang} en {classement}. +{pts} pts. Prolix n'aurait pas fait mieux."
  ],
  near: [
    "{athlete} est {rang} en {classement}. Tu l'avais à un rang près : +{pts} pts. Le nez est bon, la mire un peu moins.",
    "{classement} : {athlete} {rang}. Presque ! Un rang d'écart, +{pts} pts.",
    "{athlete} termine {rang} en {classement}. Pas loin : +{pts} pts et un petit regret."
  ],
  far: [
    "{athlete} est {rang} en {classement}. Tu l'avais, mais pour le placement on repassera : +{pts} pts, ton pifomètre va morfler.",
    "{classement} : {athlete} {rang}. Bien vu de l'avoir mis, moins bien de l'avoir mis là. +{pts} pts.",
    "{athlete} {rang} en {classement}. Dans ton Top 10, mais à l'autre bout de ta liste. +{pts} pts, ça sauve les meubles."
  ],
  seul: [
    "{athlete} est {rang} en {classement} et tu étais le seul à l'avoir mis ! Cote ×2 : +{pts} pts. Quel flair.",
    "{classement} : {athlete} {rang}, et personne d'autre dans ta ligue ne l'avait. +{pts} pts. Ta vision fait des jaloux.",
    "Seul contre tous, et tu avais raison : {athlete} est {rang} en {classement}. +{pts} pts avec la cote ×2."
  ],
  champion: [
    "🏆 {athlete} est n°1 en {classement} et tu l'avais mis en tête ! Bonus champion : +{pts} pts. Champion, mon frère !",
    "{classement} : le n°1 est {athlete}, et c'est ton champion. +{pts} pts. Devin, va.",
    "Cyrano ? Non, un vrai nez ! {athlete} n°1 en {classement}, tu l'avais vu. +{pts} pts avec le bonus champion."
  ],
  absent: [
    "{classement} : {athlete} est {rang}. Tu ne l'avais pas mis ? T'étais enrhumé ?",
    "{athlete} {rang} en {classement}, et toi tu l'avais oublié. Ton pifomètre prend un coup.",
    "Aïe : {athlete} est {rang} en {classement} et il n'était pas dans ton Top 10. Un peu de vision, que diable."
  ],
  malus: [
    "{athlete} {rang} en {classement}, et tu ne l'avais pas mis alors que presque toute ta ligue l'avait. Malus : {malus} pts. La loose.",
    "Looser ! {athlete} est {rang} en {classement}, tout le monde l'avait sauf toi. {malus} pts.",
    "{classement} : {athlete} {rang}. Oublié par toi, pas par ta ligue. Malus : {malus} pts. Un nez bouché, ça coûte cher."
  ],
  tete: [
    "Tu passes en tête de {ligue} ! Ça sent le Ballon d'or.",
    "Nouveau leader de {ligue} : toi. Profites-en, ça va jaser.",
    "Tu prends la tête de {ligue}. Les autres n'ont qu'à mieux viser."
  ],
  detrone: [
    "{rival} te détrône dans {ligue}. Le roi est mort, vive le roi.",
    "Fin de règne : {rival} prend la tête de {ligue}. Tu es {rang}.",
    "Tu perds la tête de {ligue} au profit de {rival}. Tu es {rang}. Ça pique."
  ],
  podiumUp: [
    "Tu montes sur le podium de {ligue} : {rang}. Le champagne attendra un peu.",
    "Podium en vue ! Tu es {rang} dans {ligue}.",
    "{rang} dans {ligue} : te voilà sur le podium. Ne regarde pas en bas."
  ],
  podiumDown: [
    "Tu sors du podium de {ligue} : {rang}. Il va falloir remonter.",
    "Le podium s'éloigne : tu es {rang} dans {ligue}.",
    "Plus de podium pour toi dans {ligue} : {rang}. Le sport est cruel."
  ],
  depasse: [
    "{rival} te passe devant dans {ligue}. Tu es {rang}. Ça pique.",
    "Chute au classement de {ligue} : {rang}. {rival} t'a doublé. Un peu de flair, que diable.",
    "Aïe, {rival} te dépasse dans {ligue}. Direction la {rang} place."
  ],
  champ: [
    "🏆 Ballon d'or ! Tu termines {rang} de {ligue} avec {pts} pts. Respect éternel de toute ta ligue, et ils t'invitent à dîner.",
    "Champion de {ligue} avec {pts} pts. Quel nez ! C'est un pic ! C'est un cap ! Que dis-je, un cap ? C'est une péninsule ! Fais-toi encadrer.",
    "Tu remportes {ligue} avec {pts} pts. Un nez pareil mérite un poème, au moins un dîner offert. Gloire absolue et éternelle."
  ],
  podium: [
    "{rang} de {ligue} avec {pts} pts. Sur le podium, c'est bien. À une marche du sommet, c'est cruel. Mais c'est le sport.",
    "Podium pour toi : {rang} avec {pts} pts. Trophée en chocolat, par défaut.",
    "{rang} place, {pts} pts. Il t'a manqué un cheveu. Ou un nez."
  ],
  milieu: [
    "{rang} de {ligue} avec {pts} pts. Le ventre mou du classement, c'est confortable.",
    "Tu termines {rang} de {ligue} ({pts} pts). Ni héros, ni zéro. Le sport, c'est aussi ça.",
    "{rang} place dans {ligue}, {pts} pts. Honorable, comme on dit quand on a perdu."
  ],
  dernier: [
    "Dernier de {ligue}. Pas grave, tu peux recommencer l'année prochaine. Lis un peu Eurosport : ça ne peut que t'aider.",
    "Lanterne rouge de {ligue} avec {pts} pts. Il faut bien que quelqu'un tienne cette place. Heureusement pour toi, il n'y a pas de relégation.",
    "Tu termines dernier. Ton nez est en convalescence, ton ego aussi. Revanche l'an prochain."
  ]
};
const nbHash = s => { let h = 2166136261; for (const ch of String(s)) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); } return h >>> 0; };
const nbFill = (t, v) => t.replace(/\{(\w+)\}/g, (_, k) => (v[k] == null ? '' : v[k]));
const nbMsg = (kind, seed, v) => nbFill(NB[kind][nbHash(seed) % NB[kind].length], v || {});
const nbNum = x => String(Math.round(x * 10) / 10).replace('.', ',');
const nbRank = r => r === 1 ? '1er' : r > 10 ? (r === 11 ? '1er' : (r - 10) + 'e') + ' ex aequo' : r + 'e';
const nbLg = lg => '«\u00a0' + lg.name + '\u00a0»';   // espace insécable avant/après les guillemets
const nbMiss = k => k + ' athlète' + (k > 1 ? 's' : '');
const NB_CLS = { monde: 'Monde', france: 'France' };
const NB_DAY = 864e5, NB_HOUR = 36e5;
const NB_STEPS = [['j7', 7 * NB_DAY], ['j3', 3 * NB_DAY], ['j1', NB_DAY], ['h3', 3 * NB_HOUR]];

const nbOrder = (res, lg) => lg.members.slice().sort((a, b) => res[b].total - res[a].total || lg.members.indexOf(a) - lg.members.indexOf(b));

/* Message pour un athlète qui vient d'être dévoilé (nb = nombre de dévoilés avant, na = après). Retourne null si rien à dire. */
function nbReveal(S, p, c, rank, nb, na, lg, cache) {
  const A = (cache && cache.before) || compute(S, nb, lg), B = (cache && cache.after) || compute(S, na, lg);
  const a = A.res[p], b = B.res[p], name = S.actual[c][rank - 1];
  if (!name || !b) return null;
  const row = b.cl[c].rows.find(x => x.status === 'hit' && (x.slot || x.rank) === rank);
  const seed = c + rank + p, v = { athlete: name, rang: nbRank(rank), classement: NB_CLS[c] };
  if (row) {
    v.pts = nbNum((b[c] - a[c]) + (b.champion - a.champion));
    const kind = row.champ ? 'champion' : row.k === 1 && B.N >= 2 ? 'seul' : row.d === 0 ? 'exact' : row.d === 1 ? 'near' : 'far';
    return { kind: 'reveal', body: nbMsg(kind, seed, v), sub: kind };
  }
  const dm = b.looser - a.looser;
  if (dm < 0) { v.malus = '−' + nbNum(-dm); return { kind: 'reveal', body: nbMsg('malus', seed, v), sub: 'malus' }; }
  return { kind: 'reveal', body: nbMsg('absent', seed, v), sub: 'absent' };
}

/* Message de classement de ligue après un dévoilement : passage en tête, détrôné, podium, chute. */
function nbRanking(S, p, c, rank, nb, na, lg, cache) {
  const N = lg.members.length; if (N < 2) return null;
  const A = (cache && cache.before) || compute(S, nb, lg), B = (cache && cache.after) || compute(S, na, lg);
  const oa = nbOrder(A.res, lg), ob = nbOrder(B.res, lg), ra = oa.indexOf(p) + 1, rb = ob.indexOf(p) + 1;
  if (ra === rb) return null;
  const v = { ligue: nbLg(lg), rang: nbRank(rb), rival: '' }, seed = 'rk' + c + rank + p + lg.id;
  const nm = id => { const u = S.users.find(x => x.id === id); return u ? u.name : '?'; };
  let kind = null;
  if (rb === 1) kind = 'tete';
  else if (ra === 1) { kind = 'detrone'; v.rival = nm(ob[0]); }
  else if (N >= 4 && rb <= 3 && ra > 3) kind = 'podiumUp';
  else if (N >= 4 && ra <= 3 && rb > 3) kind = 'podiumDown';
  else if (rb > ra) { kind = 'depasse'; const q = ob.find(id => id !== p && oa.indexOf(id) > oa.indexOf(p) && ob.indexOf(id) < ob.indexOf(p)); v.rival = nm(q || ob[rb - 2]); }
  if (!kind) return null;
  return { kind: 'rank', body: nbMsg(kind, seed, v), sub: kind, ligue: lg.name };
}

/* Résultat final d'une ligue (les 20 athlètes sont dévoilés). */
function nbFinal(S, p, lg) {
  const B = compute(S, { monde: 10, france: 10 }, lg), o = nbOrder(B.res, lg), r = o.indexOf(p) + 1, N = lg.members.length;
  const kind = r === 1 ? 'champ' : (r === N ? 'dernier' : r <= 3 ? 'podium' : 'milieu');
  return { kind: 'final', body: nbMsg(kind, 'fin' + lg.id + p, { ligue: nbLg(lg), rang: nbRank(r), pts: nbNum(B.res[p].total) }), sub: kind, ligue: lg.name };
}

const nbMissing = (S, p) => { let m = 0; CLS.forEach(([c]) => { const seen = new Set(); (S.picks[p] ? S.picks[p][c] : []).forEach(x => { const k = norm(x); if (k) seen.add(k); }); m += 10 - seen.size; }); return m; };
const nbLeaguesOf = (S, p) => { const l = S.leagues.filter(x => x.members.includes(p)); return l.length ? l : [{ id: 'solo-' + p, name: 'Sans ligue', members: [p] }]; };

/* Construit tous les messages dus à l'instant nowMs. Chaque message a une clé unique (par joueur) : le serveur ne l'envoie qu'une fois.
   S : { closesAt, users:[{id,name}], leagues:[{id,name,members}], picks, validated, actual, aliases, distinct, subscribed:Set|null, subSince:{id:ms} } */
function nbEvents(S, nowMs) {
  const out = [], want = id => !S.subscribed || S.subscribed.has(id);
  const push = (key, to, kind, title, body, extra) => out.push(Object.assign({ key, to, kind, title, body, tag: kind + ':' + key }, extra || {}));
  const closed = nowMs >= S.closesAt;
  /* Nouvelle saison : message aux membres d'une ligue créée ou reconduite depuis moins d'une semaine (pas d'envoi à la simple ouverture de la saison) */
  if (S.seasonId >= 2027 && !closed) {
    const w = new Date(S.closesAt), o = { timeZone: 'Europe/Paris' };
    const lbl = w.toLocaleDateString('fr-FR', { ...o, day: 'numeric', month: 'long' }) + ' à ' + w.toLocaleTimeString('fr-FR', { ...o, hour: '2-digit', minute: '2-digit' }).replace(':', ' h ');
    S.leagues.filter(l => l.created && nowMs - l.created < 7 * NB_DAY).forEach(l => l.members.forEach(p => {
      if (p === l.owner || !want(p)) return;
      push('season:' + S.seasonId + ':' + l.id + ':' + p, p, 'saison', '🏁 Saison ' + S.seasonId + ' : c\'est reparti !', `Ta ligue « ${l.name} » est de retour pour la saison ${S.seasonId}. Ouvre l'appli pour saisir tes pronos : tu as jusqu'au ${lbl} (heure de Paris).`, { ligue: l.name });
    }));
  }
  if (!closed) {
    let step = null; NB_STEPS.forEach(([k, d]) => { if (nowMs >= S.closesAt - d) step = [k, d]; });
    if (step) S.users.forEach(u => {
      if (!want(u.id)) return;
      const since = S.subSince && S.subSince[u.id]; if (since && since > S.closesAt - step[1]) return;   // abonné après ce palier : on ne lui rejoue pas l'historique
      const miss = nbMissing(S, u.id);
      let kind = null;
      if (miss > 0) kind = step[0];
      else if (!S.validated[u.id] && step[0] !== 'j7') kind = 'valider';
      else if (step[0] === 'j1') kind = 'complet';
      if (kind) push('rem:' + step[0] + ':' + u.id, u.id, 'rappel', '⏰ Clôture des pronos', nbMsg(kind, step[0] + u.id, { manque: nbMiss(miss) }));
    });
    return out;
  }
  if (nowMs < S.closesAt + NB_DAY) S.users.forEach(u => { if (want(u.id)) push('close:' + u.id, u.id, 'close', '🎰 Clôture', nbMsg('close', 'close' + u.id)); });
  /* dévoilements, dans l'ordre : le 10e d'abord, la France avant le Monde (Eurosport publie la France le matin, le Monde l'après-midi) */
  const cnt = { monde: 0, france: 0 };
  const nOf = c => { let k = 0; for (let r = 10; r >= 1; r--) { if (String(S.actual[c][r - 1] || '').trim() || (r >= 2 && String(S.actual[c][r + 8] || '').trim())) k++; else break; } return k; };
  const total = { monde: nOf('monde'), france: nOf('france') };
  const steps = []; for (let d = 0; d < 10; d++) ['france', 'monde'].forEach(c => { if (total[c] > d) { steps.push([c, 10 - d]); if (String(S.actual[c][19 - d] || '').trim()) steps.push([c, 20 - d]); } });
  const exSeen = { monde: {}, france: {} };
  const perLeague = {}; S.users.forEach(u => nbLeaguesOf(S, u.id).forEach(l => { perLeague[l.id] = l; }));
  const logged = S.logged || new Set();   // clés déjà traitées : on ne recalcule pas les étapes terminées
  let prevRes = {};
  steps.forEach(([c, rank]) => {
    const cp = () => ({ monde: { ...exSeen.monde }, france: { ...exSeen.france } });
    const nb = { monde: cnt.monde, france: cnt.france, ex: cp() };
    if (rank > 10) exSeen[c][rank - 10] = true; else cnt[c] = 11 - rank;
    const na = { monde: cnt.monde, france: cnt.france, ex: cp() };
    const mk = 'stp:' + c + ':' + rank;
    if (logged.has(mk)) { prevRes = {}; return; }
    out.push({ key: mk, to: null, marker: true });
    Object.values(perLeague).forEach(l => {
      const cache = { before: prevRes[l.id] || compute(S, nb, l), after: compute(S, na, l) }; prevRes[l.id] = cache.after;
      l.members.forEach(p => {
        if (!want(p)) return;
        const primary = nbLeaguesOf(S, p)[0].id === l.id;
        if (primary) { const m = nbReveal(S, p, c, rank, nb, na, l, cache); if (m) push('rev:' + c + ':' + rank + ':' + p, p, 'reveal', NB_CLS[c] + ' · ' + nbRank(rank) + ' : ' + S.actual[c][rank - 1], m.body, { sub: m.sub }); }
        const r = nbRanking(S, p, c, rank, nb, na, l, cache);
        if (r) push('rk:' + c + ':' + rank + ':' + p + ':' + l.id, p, 'rank', '📊 ' + l.name, r.body, { sub: r.sub });
      });
    });
  });
  if (total.monde === 10 && total.france === 10 && !logged.has('stp:fin')) { out.push({ key: 'stp:fin', to: null, marker: true }); Object.values(perLeague).forEach(l => l.members.forEach(p => {
    if (!want(p)) return; const f = nbFinal(S, p, l); push('fin:' + l.id + ':' + p, p, 'final', '🏁 Résultat final · ' + l.name, f.body, { sub: f.sub });
  })); }
  return out;
}


/* ---------- Fonction serveur : envoi des notifications ---------- */
const SB_URL = Deno.env.get('SUPABASE_URL'), SB_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
const VAPID_PUBLIC = Deno.env.get('VAPID_PUBLIC_KEY'), VAPID_PRIVATE = Deno.env.get('VAPID_PRIVATE_KEY');
const VAPID_SUBJECT = Deno.env.get('VAPID_SUBJECT') || 'https://github.com';
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'content-type, apikey, authorization, x-client-info', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };
const reply = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

async function rpc(fn, args) {
  const res = await fetch(SB_URL + '/rest/v1/rpc/' + fn, { method: 'POST', headers: { 'Content-Type': 'application/json', apikey: SB_KEY, Authorization: 'Bearer ' + SB_KEY }, body: JSON.stringify(args || {}) });
  const text = await res.text();
  if (!res.ok) throw new Error(fn + ' : ' + res.status + ' ' + text.slice(0, 200));
  return text ? JSON.parse(text) : null;
}

/* Reconstitue l'état du jeu à partir de la lecture complète de la base */
function stateFrom(d) {
  const users = d.accounts.map(a => ({ id: a.id, name: a.pseudo })), picks = {}, validated = {};
  users.forEach(u => { picks[u.id] = { monde: Array(10).fill(''), france: Array(10).fill('') }; });
  d.picks.forEach(r => { if (picks[r.user_id]) picks[r.user_id][r.classement][r.pos - 1] = r.name; });
  d.status.forEach(r => { validated[r.user_id] = !!r.validated; });
  const actual = { monde: Array(20).fill(''), france: Array(20).fill('') };   // cases 11 à 20 = second athlète ex aequo
  d.reveals.forEach(r => { actual[r.classement][r.rank - 1] = r.name; });
  const aliases = {}, distinct = {};
  d.rules.forEach(r => { if (r.kind === 'alias') aliases[r.k] = r.v; else if (r.kind === 'distinct') distinct[r.k] = true; });
  const byId = {}; users.forEach(u => { byId[u.id] = true; });
  const leagues = d.leagues.map(l => ({ id: l.id, name: l.name, owner: l.owner_id, created: l.created_at ? Date.parse(l.created_at) : 0, members: d.members.filter(m => m.league_id === l.id).map(m => m.user_id).filter(id => byId[id]) }));
  const subSince = {}; d.subs.forEach(s => { const t = Date.parse(s.created_at); if (!(s.account_id in subSince) || t < subSince[s.account_id]) subSince[s.account_id] = t; });
  return { seasonId: d.season.id, seasonCreated: d.season.created_at ? Date.parse(d.season.created_at) : 0, closesAt: Date.parse(d.season.closes_at), users, leagues, picks, validated, actual, aliases, distinct, subscribed: null, subSince, logged: new Set(d.log) };
}

/* Retourne le nombre d'envois réussis et d'échecs « temporaires » (réseau, service saturé) : ceux-là seront retentés au prochain passage */
async function sendTo(subs, payload, report) {
  const body = JSON.stringify(payload); let ok = 0, retry = 0;
  for (const s of subs) {
    try { await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, body, { TTL: 24 * 3600, urgency: 'high' }); report.sent++; ok++; }
    catch (e) {
      report.failed++;
      if (e && (e.statusCode === 404 || e.statusCode === 410)) { report.dropped++; try { await rpc('push_drop', { p_endpoint: s.endpoint }); } catch (_) { /* ignore */ } }
      else { retry++; report.errors.push(String((e && (e.body || e.message)) || e).slice(0, 160)); }
    }
  }
  return { ok, retry };
}

Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  const report = { events: 0, claimed: 0, sent: 0, failed: 0, dropped: 0, errors: [] };
  try {
    if (!VAPID_PUBLIC || !VAPID_PRIVATE) return reply({ ok: false, error: 'vapid_missing' }, 500);
    webpush.setVapidDetails(VAPID_SUBJECT, VAPID_PUBLIC, VAPID_PRIVATE);
    let body = {}; try { body = await req.json(); } catch (_) { /* corps vide */ }
    const dump = await rpc('push_dump'), subsOf = id => dump.subs.filter(s => s.account_id === id);
    /* Message de test : uniquement pour le joueur qui le demande (jeton valide) */
    if (body && body.test) {
      const id = await rpc('push_account', { p_token: body.token || '' });
      if (!id) return reply({ ok: false, error: 'not_authenticated' }, 401);
      const subs = subsOf(id);
      await sendTo(subs, { title: '🔔 Classement Eurosport', body: 'Test réussi : les notifications fonctionnent sur cet appareil.', tag: 'test', url: './' }, report);
      return reply({ ok: true, subs: subs.length, ...report });
    }
    const prefsOf = id => ((dump.accounts.find(x => x.id === id) || {}).prefs) || {};
    const NCAT = { rappel: 'rappels', close: 'rappels', reveal: 'reveal', rank: 'rank', final: 'final', saison: 'saison' };
    const hourParis = +new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', hour: '2-digit', hourCycle: 'h23' }).format(new Date(dump.now));
    const inQuiet = q => q && Number.isInteger(q.from) && Number.isInteger(q.to) && (q.from < q.to ? hourParis >= q.from && hourParis < q.to : hourParis >= q.from || hourParis < q.to);
    const S = stateFrom(dump), events = nbEvents(S, Date.parse(dump.now));
    const todo = events.filter(e => !S.logged.has(e.key));
    report.events = todo.length;
    if (todo.length) {
      /* On réserve d'un coup toutes les clés : un message n'est envoyé qu'une fois, même si deux appels se chevauchent */
      const won = new Set(await rpc('push_claim_many', { p_keys: todo.map(e => e.key) }));
      report.claimed = won.size; const retryKeys = [];
      for (const e of todo) {
        if (!won.has(e.key) || e.marker) continue;
        const pf = prefsOf(e.to), cat = NCAT[e.kind];
        if (cat && Array.isArray(pf.off) && pf.off.includes(cat)) continue;   // type désactivé par le joueur : réservé, jamais envoyé
        if (inQuiet(pf.quiet)) { retryKeys.push(e.key); continue; }           // heures calmes : remis en file, envoyé au réveil
        const subs = subsOf(e.to); if (!subs.length) continue;
        const r = await sendTo(subs, { title: e.title, body: e.body, tag: e.tag, url: './' }, report);
        if (r.retry > 0 && r.ok === 0) retryKeys.push(e.key);   // aucun appareil n'a reçu le message : on le remet en file
      }
      if (retryKeys.length) { report.retry = retryKeys.length; try { await rpc('push_unclaim', { p_keys: retryKeys }); } catch (_) { /* ignore */ } }
    }
    return reply({ ok: true, ...report });
  } catch (e) {
    return reply({ ok: false, error: String((e && e.message) || e).slice(0, 300), ...report }, 500);
  }
});
