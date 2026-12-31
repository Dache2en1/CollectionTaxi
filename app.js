"use strict";
/* Ma collection Taxi : lecture publique, modification réservée à qui possède la clé d'accès GitHub du dépôt. */

const TYPES = ["DVD", "Blu-ray", "K7 vidéo", "Cassette audio", "Vinyle", "CD", "Jeu vidéo", "Poster", "Miniature", "Goodies", "Livre", "Autre"];
const FILMS = ["Taxi", "Taxi 2", "Taxi 3", "Taxi 4", "Taxi 5", "Autre / général"];
const ETATS = ["Neuf sous blister", "Très bon", "Bon", "Usé", "Incomplet"];
const PRIOS = ["Haute", "Moyenne", "Basse"];
const PLACES = ["Vinted", "Leboncoin", "Amazon", "eBay", "Vide-grenier", "Brocante", "Fnac", "Cdiscount", "Cultura", "Cash Converters", "Rakuten", "Discogs"];
const DATA = "donnees/collection.json", KEY = "taxi-acces", API = "https://api.github.com";

let items = [], loaded = false, tab = "owned", film = "", acc = null, form = null, dirty = false, busy = false, installEvt = null;
const local = new Map(); // photos pas encore en ligne sur le site, lues depuis cet appareil

const $ = id => document.getElementById(id);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const has = v => v !== null && v !== undefined && v !== "";
const eur = n => has(n) ? Number(n).toLocaleString("fr-FR", { style: "currency", currency: "EUR" }) : "";
const signed = n => (n > 0 ? "+" : "") + eur(n);
const today = () => new Date().toLocaleDateString("fr-FR");
const rid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
const base = p => p.split("/").pop();
const opts = (a, sel, first) => (first !== undefined ? `<option value="">${esc(first)}</option>` : "") + a.map(x => `<option${x === sel ? " selected" : ""}>${esc(x)}</option>`).join("");
let tt;
function toast(m, keep) { const t = $("toast"); t.textContent = m; if (t.showPopover) { if (t.matches(":popover-open")) t.hidePopover(); t.showPopover(); } t.classList.add("on"); clearTimeout(tt); if (!keep) tt = setTimeout(() => { t.classList.remove("on"); if (t.hidePopover) t.hidePopover(); }, 4000); }

/* ---------- Accès GitHub ---------- */
try { acc = JSON.parse(localStorage.getItem(KEY)); } catch (e) { }

class Err extends Error { constructor(m, status) { super(m); this.status = status; } }
async function gh(path, { a = acc, method = "GET", body, raw } = {}) {
  let r;
  try {
    r = await fetch(API + path, {
      method, cache: "no-store", body: body ? JSON.stringify(body) : undefined,
      headers: { Authorization: "Bearer " + a.token, Accept: raw ? "application/vnd.github.raw+json" : "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28" }
    });
  } catch (e) { throw new Err("Pas de connexion à GitHub. Vérifie ta connexion internet et réessaie.", 0); }
  if (!r.ok) {
    const m = {
      401: "Ta clé d’accès n’est plus valable. Déconnecte-toi, puis crées-en une nouvelle depuis « Espace propriétaire ».",
      403: "GitHub refuse la modification : la clé n’a pas le droit « Contents : Read and write », ou il y a eu trop de demandes d’un coup.",
      404: "Dépôt introuvable avec cette clé : vérifie qu’elle est bien autorisée pour ce dépôt."
    }[r.status];
    throw new Err(m || "GitHub a répondu une erreur (" + r.status + "). Réessaie dans un instant.", r.status);
  }
  return raw === "blob" ? r.blob() : r.json();
}
const repo = a => `/repos/${a.owner}/${a.repo}`;
const file = (a, p, ref) => `${repo(a)}/contents/${encodeURI(a.prefix + p)}?ref=${encodeURIComponent(ref)}`;

// Déduit le dépôt depuis l'adresse du site (compte.github.io/depot/)
function guesses() {
  const h = location.hostname, seg = location.pathname.split("/").filter(s => s && !/\.html?$/.test(s));
  if (!h.endsWith(".github.io")) return [];
  const owner = h.split(".")[0], pre = s => s.length ? s.join("/") + "/" : "", out = [];
  if (seg.length) out.push({ owner, repo: seg[0], prefix: pre(seg.slice(1)) });
  out.push({ owner, repo: h, prefix: pre(seg) });
  return out;
}
async function login(token, full) {
  let list = guesses();
  if (full) { const [owner, name] = full.split("/"); list = [{ owner, repo: name, prefix: "" }]; }
  let last;
  for (const g of list) {
    const a = { ...g, token };
    try {
      a.branch = (await gh(repo(a), { a })).default_branch;
      const d = await gh(file(a, DATA, a.branch), { a, raw: true });
      // Vérifie le droit d'écriture sans rien changer dans la collection
      await gh(repo(a) + "/git/blobs", { a, method: "POST", body: { content: "test", encoding: "utf-8" } });
      acc = a; localStorage.setItem(KEY, JSON.stringify(a)); items = d.items; loaded = true;
      return;
    } catch (e) { last = e; if (e.status !== 404) break; }
  }
  if (last && last.status === 401) throw new Err("GitHub ne reconnaît pas cette clé. Copie-la en entier (elle commence par « github_pat_ »).");
  if (last && last.status === 403) throw new Err("Cette clé permet de lire mais pas de modifier. Recrée-la avec le droit « Contents : Read and write » sur ce dépôt.");
  throw last || new Err("Indique le compte et le dépôt GitHub.");
}

const b64 = b => new Promise((ok, ko) => { const f = new FileReader(); f.onload = () => ok(f.result); f.onerror = ko; f.readAsDataURL(b); });
function unb64(u) { const s = atob(u.slice(u.indexOf(",") + 1)), a = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) a[i] = s.charCodeAt(i); return new Blob([a], { type: "image/jpeg" }); }
const refs = l => new Set(l.flatMap(i => [...(i.photos || []), i.thumb]).filter(Boolean));

/* Une modification = un seul envoi : photos et fiches ensemble. On repart toujours de la
   dernière version en ligne, pour ne rien écraser si deux appareils sont utilisés. */
async function commit(change, files, message) {
  const R = repo(acc), P = acc.prefix, up = [];
  let n = 0;
  for (const [path, blob] of files) {
    n++; if (files.size > 1) toast(`Envoi des photos ${n}/${files.size}…`, true);
    const r = await gh(R + "/git/blobs", { method: "POST", body: { content: (await b64(blob)).split(",")[1], encoding: "base64" } });
    up.push({ path: P + path, mode: "100644", type: "blob", sha: r.sha });
  }
  for (let t = 0; ; t++) {
    const head = (await gh(`${R}/git/ref/heads/${acc.branch}`)).object.sha;
    const tree = (await gh(`${R}/git/commits/${head}`)).tree.sha;
    const cur = (await gh(file(acc, DATA, head), { raw: true })).items;
    const next = change(cur.map(x => ({ ...x })));
    const keep = refs(next), gone = [...refs(cur)].filter(p => !keep.has(p));
    const entries = [...up, { path: P + DATA, mode: "100644", type: "blob", content: JSON.stringify({ version: 1, items: next }, null, 1) }];
    const mk = e => gh(R + "/git/trees", { method: "POST", body: { base_tree: tree, tree: e } });
    let nt;
    if (gone.length) { try { nt = await mk([...entries, ...gone.map(p => ({ path: P + p, mode: "100644", type: "blob", sha: null }))]); } catch (e) { if (e.status !== 422) throw e; } }
    if (!nt) nt = await mk(entries);
    const c = await gh(R + "/git/commits", { method: "POST", body: { message, tree: nt.sha, parents: [head] } });
    try { await gh(`${R}/git/refs/heads/${acc.branch}`, { method: "PATCH", body: { sha: c.sha } }); }
    catch (e) { if ((e.status === 422 || e.status === 409) && t < 4) { await new Promise(r => setTimeout(r, 600 * (t + 1))); continue; } throw e; }
    for (const [p, b] of files) local.set(p, URL.createObjectURL(b));
    items = next; render(); return;
  }
}

/* ---------- Photos ---------- */
const src = p => local.get(p) || p;
// Photo tout juste ajoutée depuis un autre appareil : le site n'est pas encore à jour, on la lit à la source.
document.addEventListener("error", async e => {
  const im = e.target; if (im.tagName !== "IMG" || !im.dataset.p || im.dataset.r) return;
  im.dataset.r = 1; const p = im.dataset.p;
  if (acc) { try { if (!local.has(p)) local.set(p, URL.createObjectURL(await gh(file(acc, p, acc.branch), { raw: "blob" }))); im.src = local.get(p); return; } catch (x) { } }
  im.alt = "Photo bientôt disponible";
}, true);
const img = (p, alt = "", lazy = true) => `<img src="${esc(src(p))}" data-p="${esc(p)}" alt="${esc(alt)}"${lazy ? ' loading="lazy"' : ""}>`;
function shrink(blob, max, q) {
  return new Promise((ok, ko) => {
    const im = new Image(), u = URL.createObjectURL(blob);
    im.onload = () => {
      const s = Math.min(1, max / Math.max(im.width, im.height)), c = document.createElement("canvas");
      c.width = Math.max(1, Math.round(im.width * s)); c.height = Math.max(1, Math.round(im.height * s));
      const x = c.getContext("2d"); x.fillStyle = "#fff"; x.fillRect(0, 0, c.width, c.height); x.drawImage(im, 0, 0, c.width, c.height);
      URL.revokeObjectURL(u); c.toBlob(b => b ? ok(b) : ko(new Err("Photo illisible.")), "image/jpeg", q);
    };
    im.onerror = () => { URL.revokeObjectURL(u); ko(new Err("Cette photo n’est pas lisible par le navigateur.")); };
    im.src = u;
  });
}
async function readPhoto(p) {
  try { const r = await fetch(src(p)); if (r.ok) return await r.blob(); } catch (e) { }
  if (acc) return gh(file(acc, p, acc.branch), { raw: "blob" });
  throw new Err("Photo introuvable.");
}

/* ---------- Affichage ---------- */
const DISC = '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="2.6"/>';
const TAPE = '<rect x="2.5" y="5.5" width="19" height="13" rx="1.5"/><circle cx="8" cy="11.5" r="2"/><circle cx="16" cy="11.5" r="2"/><path d="M7 18.5l1.5-2.5h7l1.5 2.5"/>';
const ICON = {
  "DVD": DISC, "Blu-ray": DISC, "CD": DISC, "Vinyle": DISC + '<circle cx="12" cy="12" r="6"/>', "K7 vidéo": TAPE, "Cassette audio": TAPE,
  "Jeu vidéo": '<path d="M7 7h10a5 5 0 0 1 5 5.500c0 5-3.500 5.500-5 2.500l-.5-1h-9l-.5 1c-1.500 3-5 2.500-5-2.500A5 5 0 0 1 7 7zM8 9.500v3M6.500 11h3M16 11h.01"/>',
  "Miniature": '<path d="M2.500 16.500v-3.200l3-1.300 2.800-4h7l3.400 4 3 1v3.500h-2.200M15.500 16.500h-7M4.500 16.500h-2M6 12h12.500M11.500 8v4"/><circle cx="6.500" cy="16.500" r="2"/><circle cx="17.500" cy="16.500" r="2"/>',
  "Poster": '<path d="M5 3h14v18H5zM8 16l3-4 2 2 2-3 1 2"/>', "Livre": '<path d="M5 4h12a2 2 0 0 1 2 2v14H7a2 2 0 0 1-2-2zM5 18a2 2 0 0 1 2-2h12"/>'
};
const BOX = '<path d="M12 3l8 4.200v9.600L12 21l-8-4.200V7.200zM4 7.200l8 4.300 8-4.300M12 11.500V21"/>';
const icon = t => `<svg viewBox="0 0 24 24" aria-hidden="true">${ICON[t] || BOX}</svg>`;

// Afficheur à segments du compteur
const SEG = { 0: "abcdef", 1: "bc", 2: "abged", 3: "abgcd", 4: "fgbc", 5: "afgcd", 6: "afgedc", 7: "abc", 8: "abcdefg", 9: "abcdfg", "-": "g" };
const PTS = { a: "2,1 12,1 10,3.500 4,3.500", b: "13,2 13,11.500 10.500,10 10.500,4.500", c: "13,12.500 13,22 10.500,19.500 10.500,14", d: "2,23 12,23 10,20.500 4,20.500", e: "1,12.500 1,22 3.500,19.500 3.500,14", f: "1,2 1,11.500 3.500,10 3.500,4.500", g: "2.500,12 4,10.750 10,10.750 11.500,12 10,13.250 4,13.250" };
function led(txt) {
  let x = 0, g = "";
  for (const ch of txt) {
    if (ch === ",") { g += `<rect class="on" x="${x}" y="20.500" width="2.600" height="2.600"/>`; x += 5; continue; }
    const on = SEG[ch] || "";
    g += `<g transform="translate(${x})">` + Object.keys(PTS).map(k => `<polygon class="${on.includes(k) ? "on" : "off"}" points="${PTS[k]}"/>`).join("") + "</g>"; x += 17;
  }
  return `<svg viewBox="0 0 ${x - 2} 24" aria-hidden="true">${g}</svg>`;
}

function sums() {
  const own = items.filter(i => i.status === "owned"), wish = items.filter(i => i.status === "wish"), paid = own.filter(i => !i.gift);
  const worth = l => l.reduce((s, i) => s + Number(i.value ?? i.buy ?? 0), 0), spent = paid.reduce((s, i) => s + (i.buy || 0), 0);
  return { own, wish, spent, value: worth(own), gain: worth(paid) - spent, gifts: own.length - paid.length, cost: wish.reduce((s, i) => s + (i.value || 0), 0), priced: wish.filter(i => has(i.value)).length };
}
const plus = i => has(i.value) && has(i.buy) && !i.gift ? i.value - i.buy : null;

function render() {
  $("b-add").hidden = !acc;
  if (!loaded) return;
  const s = sums();
  $("meter").innerHTML = [[String(s.own.length), "objets"], [s.value.toFixed(2).replace(".", ","), "valeur estimée en €"], [String(s.wish.length), "à trouver"]]
    .map(([n, l]) => `<div role="img" aria-label="${n} ${l}">${led(n)}<span aria-hidden="true">${l}</span></div>`).join("");
  document.querySelectorAll("[data-tab]").forEach(b => b.setAttribute("aria-selected", b.dataset.tab === tab));
  $("sum").innerHTML = tab === "owned"
    ? `<b>${eur(s.spent)}</b> dépensés hors cadeaux · plus-value <b>${signed(s.gain)}</b> · <b>${s.gifts}</b> offert${s.gifts > 1 ? "s" : ""}`
    : `<b>${eur(s.cost)}</b> pour les ${s.priced} objets dont la cote est connue, sur ${s.wish.length} recherchés`;
  $("films").innerHTML = ["", ...FILMS].map(f => {
    const l = items.filter(i => !f || i.film === f), o = l.filter(i => i.status === "owned").length;
    return `<button data-film="${esc(f)}" aria-pressed="${film === f}" aria-label="${esc(f || "Tous les films")} : ${o} possédés sur ${l.length}">${esc(f || "Tous")} <small>${o}/${l.length}</small></button>`;
  }).join("");
  const norm = t => t.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, ""), words = norm($("q").value).split(/\s+/).filter(Boolean), ty = $("ft").value, so = $("so").value;
  const l = items.filter(i => i.status === tab && (!film || i.film === film) && (!ty || i.type === ty) && words.every(w => norm([i.name, i.type, i.film, i.edition, i.place, i.notes].join(" ")).includes(w)));
  const nm = (a, b) => (a.name || "").localeCompare(b.name || "", "fr", { numeric: true }), pv = (i, d) => has(i.value) ? Number(i.value) : d;
  l.sort((a, b) => (so === "vd" ? pv(b, -1) - pv(a, -1) : so === "va" ? pv(a, 1e9) - pv(b, 1e9) : so === "photo" ? !!b.thumb - !!a.thumb : 0) || nm(a, b));
  const groups = so === "film" ? [...new Set([...FILMS, ...l.map(i => i.film)])].map(f => [f, l.filter(i => i.film === f)]).filter(g => g[1].length) : [["", l]];
  $("list").innerHTML = l.length ? groups.map(([g, x]) => (g ? `<h2 class="gh">${esc(g)}</h2>` : "") + `<div class="gr">${x.map(card).join("")}</div>`).join("")
    : `<p class="empty">${words.length || ty || film ? "Aucun objet ne correspond à cette recherche." : tab === "owned" ? "La collection est vide pour le moment." : "Rien à chercher pour le moment."}</p>`;
}
function card(i) {
  const d = plus(i), own = i.status === "owned";
  const sub = [i.type, i.edition !== i.type && i.edition, own && i.etat, own && i.gift && "🎁\u00a0Offert", !own && i.prio && "Priorité " + i.prio.toLowerCase()].filter(Boolean).join(" · ");
  const main = has(i.value) ? eur(i.value) : own && i.buy ? eur(i.buy) : "";
  const under = has(i.value) ? (d !== null ? `<small class="${d >= 0 ? "up" : "dn"}">${signed(d)}</small>` : "<small>cote</small>") : own && i.buy ? `<small>${i.gift ? "valeur" : "payé"}</small>` : "";
  return `<button class="it" data-id="${esc(i.id)}"><span class="pic">${i.thumb ? img(i.thumb) : icon(i.type)}</span><span><b>${esc(i.name)}</b><small>${esc(sub)}</small></span><span class="pr"><b>${main}</b>${under}</span></button>`;
}

/* ---------- Fenêtres (le bouton « retour » du téléphone les ferme) ---------- */
const home = () => location.pathname + location.search;
function go(v, id, hash) { history.pushState({ v, id, n: ((history.state && history.state.n) || 0) + 1 }, "", hash || home()); route(); }
function back() { if (history.state && history.state.n) history.back(); else { history.replaceState(null, "", home()); route(); } }
function backAll() { dirty = false; const n = history.state && history.state.n; if (n) history.go(-n); else { history.replaceState(null, "", home()); route(); } }
function show(d) { for (const x of ["sheet", "menu", "viewer"]) if (x !== d && $(x).open && !(d === "viewer" && x === "sheet")) $(x).close(); if (d && !$(d).open) $(d).showModal(); if (d && d !== "viewer") $(d).scrollTop = 0; }
function route() {
  const s = history.state || {}, m = /^#objet=(.+)$/.exec(location.hash);
  if (s.v !== "f") { form = null; dirty = false; }
  if (s.v === "m") { menu(s.id); return show("menu"); }
  if (s.v === "f") { if (!acc) return show(null); if (!form) openForm(s.id); return show("sheet"); }
  if (s.v === "p") { photos(s.id); return show("viewer"); }
  if (m) { const it = items.find(i => i.id === decodeURIComponent(m[1])); if (it) { detail(it); return show("sheet"); } if (loaded) toast("Cet objet n’est plus dans la collection."); }
  show(null);
}
window.addEventListener("popstate", () => {
  if (busy) { history.pushState(form.state, "", home()); return; }
  if (dirty && !confirm("Quitter sans enregistrer tes modifications ?")) { history.pushState(form.state, "", home()); return; }
  route();
});
for (const id of ["sheet", "menu", "viewer"]) {
  $(id).addEventListener("cancel", e => { if (e.target !== $(id)) return; e.preventDefault(); back(); });
  $(id).addEventListener("click", e => { if (e.target === $(id) && id !== "viewer") back(); });
}
const X = '<button class="ic" data-do="back" aria-label="Fermer"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg></button>';
const head = t => `<div class="sh"><h2>${esc(t)}</h2>${X}</div>`;

function links(i) {
  const n = i.name.replace(/[«»"()]/g, " "), q = [/taxi/i.test(n) ? n : (/^Taxi/.test(i.film) ? i.film : "Taxi film") + " " + n, !["Autre", "Goodies"].includes(i.type) && !n.includes(i.type) ? i.type : ""].join(" ").replace(/\s+/g, " ").trim(), e = encodeURIComponent(q);
  const l = [["eBay, ventes conclues", "https://www.ebay.fr/sch/i.html?LH_Sold=1&LH_Complete=1&_nkw=" + e], ["eBay, en vente", "https://www.ebay.fr/sch/i.html?_nkw=" + e], ["Vinted", "https://www.vinted.fr/catalog?search_text=" + e], ["Leboncoin", "https://www.leboncoin.fr/recherche?text=" + e]];
  if (["CD", "Vinyle", "Cassette audio"].includes(i.type)) l.push(["Discogs", "https://www.discogs.com/search/?q=" + e]);
  return `<div class="lk">${l.map(([t, u]) => `<a href="${esc(u)}" target="_blank" rel="noopener noreferrer">${t}</a>`).join("")}</div>`;
}
function detail(i) {
  const w = i.status === "wish", d = plus(i), kv = (k, v) => v ? `<div><dt>${k}</dt><dd>${v}</dd></div>` : "";
  $("sheet").innerHTML = head(i.name) + `<div class="sb">
  ${(i.photos || []).length ? `<div class="car">${i.photos.map((p, k) => `<button data-photo="${k}" aria-label="Agrandir la photo ${k + 1}">${img(p, i.name + ", photo " + (k + 1), false)}</button>`).join("")}</div>` : ""}
  <dl>${kv("Type", esc(i.type))}${kv("Film", esc(i.film))}${kv("Édition", esc(i.edition))}${w ? kv("Priorité", esc(i.prio)) + kv("Budget max", eur(i.max)) : kv("État", esc(i.etat)) + kv("Provenance", esc(i.place))
    + (i.gift ? kv("Origine", "🎁 Offert") + kv("Valeur d’achat", eur(i.buy)) : kv("Prix payé", eur(i.buy)))}
  ${kv("Cote du marché", eur(i.value))}${has(i.value) ? kv("Cote relevée le", esc(i.valueDate)) : ""}${d !== null ? kv("Plus-value", `<span class="${d >= 0 ? "up" : "dn"}">${signed(d)}</span>`) : ""}</dl>
  ${i.notes ? `<p class="nt">${esc(i.notes)}</p>` : ""}
  ${w || acc ? `<p class="lb">${w ? "Où le chercher" : "Vérifier la cote"}</p>${links(i)}` : ""}
  ${acc ? `<div class="act"><button class="btn${w ? "" : " y"}" data-do="edit" data-id="${esc(i.id)}">Modifier</button>${w ? `<button class="btn y" data-do="got" data-id="${esc(i.id)}">Je l’ai trouvé !</button>` : ""}</div>` : ""}</div>`;
}
function photos(arg) {
  const [id, k] = arg, it = items.find(i => i.id === id); if (!it) return;
  $("viewer").innerHTML = X + `<div class="in">${it.photos.map((p, n) => img(p, it.name + ", photo " + (n + 1), false)).join("")}</div>`;
  requestAnimationFrame(() => { const b = $("viewer").querySelector(".in"); b.scrollLeft = k * b.clientWidth; });
}

/* ---------- Ajouter / modifier ---------- */
function openForm(arg) {
  const got = arg && arg.got, id = arg && arg.id, it = items.find(i => i.id === id);
  const o = it || { status: tab, type: "DVD", film: film || FILMS[0] }, st = got ? "owned" : o.status;
  form = { it, id: it ? it.id : "i" + rid(), ph: (it && it.photos || []).map(p => ({ p })), state: history.state }; dirty = false;
  const f = (l, h) => `<label class="fl"><span>${l}</span>${h}</label>`, inp = (n, v, x = "") => `<input name="${n}" value="${esc(v)}" autocomplete="off" ${x}>`, eu = 'inputmode="decimal"';
  $("sheet").innerHTML = head(got ? "Objet trouvé !" : it ? "Modifier l’objet" : "Ajouter un objet") + `<form class="sb" id="fo" novalidate>
  ${f("Nom", inp("name", o.name))}
  ${f("Statut", `<select name="status"><option value="owned"${st === "owned" ? " selected" : ""}>Je le possède</option><option value="wish"${st === "wish" ? " selected" : ""}>Je le cherche</option></select>`)}
  <span class="lb">Photos (la première sert de couverture)</span><div class="ths" id="ths"></div>
  <div class="two">${f("Type", `<select name="type">${opts([...new Set([...TYPES, o.type])], o.type)}</select>`)}${f("Film", `<select name="film">${opts([...new Set([...FILMS, o.film])], o.film)}</select>`)}</div>
  ${f("Édition, pays, référence", inp("edition", o.edition, 'placeholder="ex. Japon, collector, EAN…"'))}
  <div id="own"><label class="ck"><input type="checkbox" name="gift"${o.gift ? " checked" : ""}> 🎁 On me l’a offert</label>
  <div class="two">${f('<b id="lbuy"></b>', inp("buy", String(o.buy ?? "").replace(".", ","), eu))}${f("État", `<select name="etat">${opts(ETATS, o.etat, "Non précisé")}</select>`)}</div>
  ${f("Provenance", inp("place", o.place, 'list="pl" placeholder="Vinted, brocante…"'))}<datalist id="pl">${opts(PLACES)}</datalist></div>
  <div id="wsh" class="two">${f("Priorité", `<select name="prio">${opts(PRIOS, o.prio, "Non précisée")}</select>`)}${f("Budget max (€)", inp("max", String(o.max ?? "").replace(".", ","), eu))}</div>
  <div class="two">${f("Cote du marché (€)", inp("value", String(o.value ?? "").replace(".", ","), eu))}${f("Cote relevée le", inp("valueDate", o.valueDate, 'placeholder="jj/mm/aaaa"'))}</div>
  ${f("Notes", `<textarea name="notes" rows="3">${esc(o.notes)}</textarea>`)}
  <p class="err" id="ferr" role="alert"></p>
  <div class="act"><button class="btn y" id="fok">Enregistrer</button>${it && !got ? '<button type="button" class="btn r" data-do="del">Supprimer</button>' : ""}</div></form>`;
  const F = $("fo"), sw = () => { const w = F.status.value === "owned"; $("own").hidden = !w; $("wsh").hidden = w; $("lbuy").textContent = F.gift.checked ? "Valeur d’achat (€)" : "Prix payé (€)"; };
  sw(); thumbs();
  F.addEventListener("input", () => { dirty = true; sw(); });
  F.addEventListener("submit", e => { e.preventDefault(); save(F); });
}
function thumbs() {
  $("ths").innerHTML = form.ph.map((x, k) => `<div>${x.blob ? `<img src="${x.url}" alt="Photo ${k + 1}">` : img(x.p, "Photo " + (k + 1), false)}<button type="button" class="x" data-rm="${k}" aria-label="Retirer la photo ${k + 1}">×</button><button type="button" class="c" data-cov="${k}"${k ? "" : " disabled"}>${k ? "Mettre en 1er" : "Couverture"}</button></div>`).join("")
    + '<label class="addp">+ Photo<input type="file" accept="image/*" multiple id="fph" aria-label="Ajouter des photos"></label>';
  $("fph").onchange = async e => {
    const cur = form, fs = [...e.target.files]; dirty = true;
    for (const f of fs) {
      try { const blob = await shrink(f, 1400, .82); if (form !== cur) return; cur.ph.push({ p: `photos/${cur.id}-${rid()}.jpg`, blob, url: URL.createObjectURL(blob) }); }
      catch (x) { toast(x.message); }
    }
    if (form === cur) thumbs();
  };
}
function lock(on, label) { busy = on; const b = $("fok"); if (b) { b.disabled = on; b.textContent = on ? label : "Enregistrer"; } const d = document.querySelector('[data-do="del"]'); if (d) d.disabled = on; }
async function save(F) {
  if (busy) return;
  const er = (m, el) => { $("ferr").textContent = m; if (el) el.focus(); };
  const g = n => F.elements[n].value.trim(), v = {}; er("");
  if (!g("name")) return er("Donne un nom à l’objet.", F.elements.name);
  for (const n of ["buy", "max", "value"]) {
    const t = g(n).replace(/[\s€]/g, "").replace(",", "."); v[n] = t === "" ? null : Number(t);
    if (Number.isNaN(v[n]) || v[n] < 0) return er("Ce montant n’est pas un nombre valable.", F.elements[n]);
  }
  const old = form.it || {}, own = g("status") === "owned", files = new Map();
  let vd = g("valueDate"); if (v.value === null) vd = ""; else if (!vd || (v.value !== old.value && vd === (old.valueDate || ""))) vd = today();
  const rec = { ...old, id: form.id, name: g("name"), type: g("type"), film: g("film"), edition: g("edition"), status: g("status"), buy: v.buy, etat: g("etat"), place: g("place"), gift: own && F.gift.checked, prio: g("prio"), max: v.max, value: v.value, valueDate: vd, notes: g("notes"), photos: form.ph.map(x => x.p) };
  lock(true, "Enregistrement…");
  try {
    form.ph.forEach(x => x.blob && files.set(x.p, x.blob));
    const cover = form.ph[0], th = cover ? "vignettes/" + base(cover.p) : "";
    if (th && th !== old.thumb) files.set(th, await shrink(cover.blob || await readPhoto(cover.p), 360, .8));
    rec.thumb = th;
    await commit(l => { const k = l.findIndex(x => x.id === rec.id); if (k >= 0) l[k] = rec; else l.push(rec); return l; }, files, (form.it ? "Modification : " : "Ajout : ") + rec.name);
    lock(false); tab = rec.status; if (film && film !== rec.film) film = ""; render(); backAll(); toast("Enregistré. Visible par tous d’ici une à deux minutes.");
  } catch (e) { lock(false); er(e.message || "L’enregistrement a échoué. Réessaie."); }
}
async function del() {
  if (busy || !form || !confirm(`Supprimer définitivement « ${form.it.name} » et ses photos ?`)) return;
  const id = form.id; lock(true, "Suppression…");
  try { await commit(l => l.filter(x => x.id !== id), new Map(), "Suppression : " + form.it.name); lock(false); backAll(); toast("Objet supprimé."); }
  catch (e) { lock(false); $("ferr").textContent = e.message; }
}

/* ---------- Menu, connexion, sauvegarde ---------- */
function menu(page) {
  const M = $("menu"), b = (d, t) => `<button class="btn" data-do="${d}">${t}</button>`;
  if (page === "login") {
    const gs = guesses(), ow = gs[0] ? gs[0].owner : "", rp = gs[0] ? gs[0].repo : "";
    const url = "https://github.com/settings/personal-access-tokens/new?" + new URLSearchParams({ name: "Collection Taxi " + new Date().toISOString().slice(0, 16).replace("T", " "), description: "Modifier ma collection Taxi", expires_in: "365", contents: "write", ...(ow ? { target_name: ow } : {}) });
    M.innerHTML = head("Espace propriétaire") + `<div class="sb"><p>Réservé à la personne qui gère la collection. Pour modifier depuis cet appareil, il faut une clé d’accès GitHub, à coller une seule fois.</p>
    <ol class="steps"><li><a href="${esc(url)}" target="_blank" rel="noopener noreferrer">Ouvre la page de création de clé</a> (connecte-toi à ton compte GitHub).</li>
    <li>Sous « Repository access », choisis <b>Only select repositories</b> et coche <b>${esc(rp || "le dépôt de la collection")}</b>.</li>
    <li>Vérifie que « Contents » est sur <b>Read and write</b>, puis clique sur <b>Generate token</b> et copie la clé.</li></ol>
    <form id="lo"><input type="text" name="u" value="${esc(ow || "collection-taxi")}" autocomplete="username" hidden>${gs.length ? "" : '<label class="fl"><span>Compte et dépôt</span><input name="r" placeholder="compte/depot"></label>'}
    <label class="fl"><span>Clé d’accès</span><input type="password" name="t" autocomplete="current-password" placeholder="github_pat_…"></label><p class="err" id="lerr" role="alert"></p>
    <div class="act"><button class="btn y" id="lok">Me connecter</button></div></form></div>`;
    $("lo").onsubmit = async e => {
      e.preventDefault(); const t = e.target.t.value.trim(), r = e.target.r ? e.target.r.value.trim() : "";
      if (!t || (e.target.r && !/^[\w.-]+\/[\w.-]+$/.test(r))) { $("lerr").textContent = t ? "Écris le compte et le dépôt sous la forme compte/depot." : "Colle ta clé d’accès."; return; }
      $("lok").disabled = true; $("lok").textContent = "Vérification…";
      try { await login(t, r); render(); backAll(); toast("Connecté. Tu peux modifier ta collection."); }
      catch (x) { $("lerr").textContent = x.message; $("lok").disabled = false; $("lok").textContent = "Me connecter"; }
    };
    return;
  }
  if (page === "install") {
    M.innerHTML = head("Installer sur le téléphone") + `<div class="sb"><p><b>iPhone</b> : ouvre cette page dans Safari, touche Partager, puis « Sur l’écran d’accueil ».</p><br><p><b>Android</b> : ouvre cette page dans Chrome, touche le menu ⋮, puis « Ajouter à l’écran d’accueil » ou « Installer l’application ».</p></div>`; return;
  }
  M.innerHTML = head("Menu") + `<div class="sb menu">${b("share", "Partager la collection")}${matchMedia("(display-mode:standalone)").matches ? "" : b("install", "Installer sur le téléphone")}
  ${acc ? b("csv", "Exporter en tableau (CSV)") + b("backup", "Télécharger une sauvegarde complète") + '<label class="btn file">Importer une sauvegarde<input type="file" id="imp" accept=".json,application/json"></label>' + b("logout", "Me déconnecter de cet appareil") : b("login", "Espace propriétaire")}</div>`;
  if ($("imp")) $("imp").onchange = e => { const f = e.target.files[0]; if (f) importer(f); };
}
async function share() {
  const u = location.origin + location.pathname.replace(/index\.html$/, "");
  if (navigator.share && matchMedia("(pointer:coarse)").matches) { try { await navigator.share({ title: document.title, url: u }); } catch (e) { } return; }
  try { await navigator.clipboard.writeText(u); toast("Lien copié. Les personnes qui l’ouvrent peuvent regarder, pas modifier."); } catch (e) { prompt("Lien à partager :", u); }
}
async function give(name, type, data) {
  const blob = new Blob([data], { type });
  if (matchMedia("(pointer:coarse)").matches && navigator.canShare) {
    const f = new File([blob], name, { type });
    if (navigator.canShare({ files: [f] })) { try { await navigator.share({ files: [f] }); return; } catch (e) { if (e.name === "AbortError") return; } }
  }
  const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}
function csv() {
  const c = v => { let s = typeof v === "number" ? String(v).replace(".", ",") : String(v ?? ""); if (typeof v === "string" && /^[=+\-@\t]/.test(s)) s = "'" + s; return '"' + s.replace(/"/g, '""') + '"'; };
  const h = ["Nom", "Type", "Film", "Édition", "Statut", "Offert", "Prix d’achat", "État", "Provenance", "Cote", "Date de la cote", "Priorité", "Budget max", "Notes"];
  const r = items.map(i => [i.name, i.type, i.film, i.edition, i.status === "owned" ? "Possédé" : "À acquérir", i.gift ? "oui" : "", i.buy, i.etat, i.place, i.value, i.valueDate, i.prio, i.max, i.notes]);
  give("collection-taxi.csv", "text/csv", "\ufeff" + [h, ...r].map(l => l.map(c).join(";")).join("\r\n"));
}
async function backup() {
  toast("Préparation de la sauvegarde, photos comprises…", true);
  try {
    const out = [];
    for (const i of items) { const o = { ...i }; if ((i.photos || []).length) { o.photosData = []; for (const p of i.photos) o.photosData.push(await b64(await readPhoto(p))); } out.push(o); }
    await give("sauvegarde-taxi.json", "application/json", JSON.stringify(out)); toast("Sauvegarde prête.");
  } catch (e) { toast("Sauvegarde interrompue : une photo n’a pas pu être lue. Réessaie avec une bonne connexion."); }
}
async function importer(f) {
  let a; try { a = JSON.parse(await f.text()); if (!Array.isArray(a)) a = a.items; a = a.filter(i => i && i.name); if (!a.length) throw 0; } catch (e) { return toast("Ce fichier n’est pas une sauvegarde de la collection."); }
  if (!confirm(`Importer ${a.length} objets ? Ceux déjà présents seront remplacés par la version du fichier.`)) return;
  backAll(); toast("Import en cours…", true);
  try {
    const known = refs(items), files = new Map(), recs = [];
    for (const it of a) {
      const { photosData: pd = [], ...r } = it; r.id = String(r.id || "i" + rid()); const old = r.photos || []; r.photos = [];
      for (let k = 0; k < Math.max(pd.length, old.length); k++) {
        if (known.has(old[k])) { r.photos.push(old[k]); continue; }
        if (!pd[k]) continue;
        const p = `photos/${r.id.replace(/[^\w-]/g, "")}-${rid()}.jpg`; files.set(p, unb64(pd[k])); r.photos.push(p);
      }
      const c = r.photos[0], th = c ? "vignettes/" + base(c) : "";
      if (th && !known.has(th)) files.set(th, await shrink(files.get(c) || await readPhoto(c), 360, .8));
      r.thumb = th; if (r.film === "Taxi (1998)") r.film = "Taxi"; recs.push(r);
    }
    await commit(l => { const m = new Map(l.map(x => [x.id, x])); recs.forEach(r => m.set(r.id, r)); return [...m.values()]; }, files, `Import de ${recs.length} objets`);
    toast(recs.length + " objets importés.");
  } catch (e) { toast("Import interrompu, rien n’a été modifié. " + (e.message || "")); }
}

/* ---------- Clics ---------- */
const DO = {
  back, share, csv, del, backup: () => { backAll(); backup(); },
  login: () => go("m", "login"),
  install: async () => { if (installEvt) { const e = installEvt; installEvt = null; e.prompt(); } else go("m", "install"); },
  logout: () => { if (confirm("Te déconnecter ? Tu pourras te reconnecter avec ta clé d’accès.")) { acc = null; localStorage.removeItem(KEY); render(); backAll(); } },
  edit: b => go("f", { id: b.dataset.id }), got: b => go("f", { id: b.dataset.id, got: true })
};
document.addEventListener("click", e => {
  const b = e.target.closest("button"); if (!b) return; const d = b.dataset;
  if (d.do) { if (busy) return; DO[d.do](b); }
  else if (d.tab) { tab = d.tab; render(); }
  else if ("film" in d) { film = d.film; const x = $("films").scrollLeft; render(); $("films").scrollLeft = x; }
  else if (d.id) go("d", d.id, "#objet=" + encodeURIComponent(d.id));
  else if (d.photo) go("p", [decodeURIComponent(location.hash.slice(7)), +d.photo], location.hash);
  else if (d.rm) { form.ph.splice(+d.rm, 1); dirty = true; thumbs(); }
  else if (d.cov) { form.ph.unshift(...form.ph.splice(+d.cov, 1)); dirty = true; thumbs(); }
});
$("b-share").onclick = share; $("b-menu").onclick = () => go("m"); $("b-add").onclick = () => go("f");
$("ft").innerHTML = opts(TYPES, "", "Tous les types");
for (const i of ["q", "ft", "so"]) $(i).oninput = render;
window.addEventListener("beforeinstallprompt", e => { e.preventDefault(); installEvt = e; });
window.addEventListener("beforeunload", e => { if (dirty || busy) e.preventDefault(); });

/* ---------- Démarrage ---------- */
async function load(first) {
  if (!first && (busy || form)) return;
  let ok = false;
  if (first || !acc) { try { const r = await fetch(DATA, { cache: "no-cache" }); if (r.ok) { items = (await r.json()).items; loaded = ok = true; render(); if (first) route(); } } catch (e) { } }
  if (acc) {
    try { const d = await gh(file(acc, DATA, acc.branch), { raw: true }); if (busy) return; items = d.items; const was = loaded; loaded = ok = true; render(); if (!was) route(); }
    catch (e) { if (e.status) toast(e.message); }
  }
  if (!ok && !loaded) $("list").innerHTML = '<p class="empty">La collection n’a pas pu être chargée. Vérifie ta connexion, puis recharge la page.</p>';
}
render(); load(true);
let seen = Date.now();
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && Date.now() - seen > 60000) { seen = Date.now(); load(false); } });
if ("serviceWorker" in navigator && window.isSecureContext) navigator.serviceWorker.register("sw.js").catch(() => { });
