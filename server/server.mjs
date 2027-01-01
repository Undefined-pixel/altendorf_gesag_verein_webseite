// Server für die Vereinsseite: Termine, Kontaktformular und Admin-Bereich.
// Start: node server.mjs   (braucht Node 24 oder neuer, keine Zusatzpakete)
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

const HIER = import.meta.dirname;
const WEB = path.join(HIER, '..', 'website');
const DATEN = process.env.DATEN || path.join(HIER, 'daten');
const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '127.0.0.1';
const PROXY = process.env.PROXY === '1';   // hinter einem HTTPS-Proxy auf 1 setzen

/* ---------- Datenbank ---------- */
fs.mkdirSync(DATEN, { recursive: true, mode: 0o700 });
const dbDatei = path.join(DATEN, 'verein.db');
const db = new DatabaseSync(dbDatei);
fs.chmodSync(dbDatei, 0o600);
db.exec(`
  CREATE TABLE IF NOT EXISTS termine(id INTEGER PRIMARY KEY, datum TEXT NOT NULL, uhrzeit TEXT NOT NULL DEFAULT '',
    titel TEXT NOT NULL, ort TEXT NOT NULL DEFAULT '', hinweis TEXT NOT NULL DEFAULT '',
    auftritt INTEGER NOT NULL DEFAULT 0, sichtbar INTEGER NOT NULL DEFAULT 1);
  CREATE TABLE IF NOT EXISTS nachrichten(id INTEGER PRIMARY KEY, zeit TEXT NOT NULL, name TEXT NOT NULL,
    email TEXT NOT NULL, telefon TEXT NOT NULL, text TEXT NOT NULL, gelesen INTEGER NOT NULL DEFAULT 0);
  CREATE TABLE IF NOT EXISTS einstellungen(schluessel TEXT PRIMARY KEY, wert TEXT NOT NULL);
`);
const lies = (k) => db.prepare('SELECT wert FROM einstellungen WHERE schluessel=?').get(k)?.wert;
const setze = (k, v) => db.prepare('INSERT INTO einstellungen VALUES(?,?) ON CONFLICT(schluessel) DO UPDATE SET wert=excluded.wert').run(k, v);

if (!lies('startdaten')) {
  const neu = db.prepare('INSERT INTO termine(datum,uhrzeit,titel,ort,hinweis,auftritt) VALUES(?,?,?,?,?,?)');
  for (const t of JSON.parse(fs.readFileSync(path.join(HIER, 'starttermine.json'), 'utf8')))
    neu.run(t.datum, t.uhrzeit || '', t.titel, t.ort || '', t.hinweis || '', t.auftritt ? 1 : 0);
  setze('startdaten', '1');
}

/* ---------- Passwort und Anmeldung ---------- */
const scrypt = (pw, salz) => new Promise((ok, nein) => crypto.scrypt(pw, salz, 32, { N: 32768, r: 8, p: 1, maxmem: 64 << 20 }, (e, k) => (e ? nein(e) : ok(k))));
async function setzePasswort(pw) {
  const salz = crypto.randomBytes(16);
  setze('passwort', `${salz.toString('hex')}:${(await scrypt(pw, salz)).toString('hex')}`);
}
async function pruefePasswort(pw) {
  const [salz, hash] = lies('passwort').split(':').map((x) => Buffer.from(x, 'hex'));
  return crypto.timingSafeEqual(await scrypt(pw, salz), hash);
}
if (!lies('passwort')) {
  const pw = crypto.randomBytes(9).toString('base64url');
  await setzePasswort(pw);
  console.log(`\nErstes Admin-Passwort: ${pw}\nEs wird nur dieses eine Mal angezeigt. Ändere es nach dem Anmelden.\n`);
}
const sitzungen = new Map();
const DAUER = 8 * 3600e3;
const sitzung = (req) => {
  const token = /(?:^|;\s*)sitzung=([\w-]+)/.exec(req.headers.cookie || '')?.[1];
  const ende = token && sitzungen.get(token);
  if (!ende) return null;
  if (ende < Date.now()) { sitzungen.delete(token); return null; }
  return token;
};
const keks = (wert, alter) => `sitzung=${wert}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${alter}${PROXY ? '; Secure' : ''}`;

/* ---------- Bremse gegen Spam und Passwort-Raten ---------- */
const zaehler = new Map();
const ip = (req) => (PROXY && req.headers['x-forwarded-for']?.split(',').at(-1).trim()) || req.socket.remoteAddress;
function zuOft(art, req, max, ms) {
  const k = `${art}|${ip(req)}`, jetzt = Date.now();
  const l = (zaehler.get(k) || []).filter((t) => t > jetzt - ms);
  if (l.length >= max) return true;
  l.push(jetzt); zaehler.set(k, l);
  return false;
}
setInterval(() => {
  const jetzt = Date.now();
  for (const [k, l] of zaehler) if (l.at(-1) < jetzt - 3600e3) zaehler.delete(k);
  for (const [k, e] of sitzungen) if (e < jetzt) sitzungen.delete(k);
}, 600e3).unref();

/* ---------- Hilfen ---------- */
const h = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const vorlage = (datei) => fs.readFileSync(path.join(WEB, datei), 'utf8');
const ersetze = (html, marke, inhalt) => html.replace(new RegExp(`<!--${marke}-->[\\s\\S]*<!--/${marke}-->`), () => inhalt);
const heute = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin' }).format(new Date());
const tag = (d) => new Date(`${d}T12:00:00Z`);
const fmt = (d, o) => new Intl.DateTimeFormat('de-DE', { timeZone: 'UTC', ...o }).format(tag(d));
const echtesDatum = (d) => /^\d{4}-\d\d-\d\d$/.test(d) && !Number.isNaN(+tag(d)) && tag(d).toISOString().slice(0, 10) === d;

function sende(res, status, html, kopf = {}) {
  res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', ...kopf });
  res.end(html);
}
const weiter = (res, ziel, kopf = {}) => { res.writeHead(303, { Location: ziel, ...kopf }); res.end(); };
async function formular(req) {
  if (!/^application\/x-www-form-urlencoded/.test(req.headers['content-type'] || '')) throw Object.assign(new Error('Format'), { status: 415 });
  const teile = []; let n = 0;
  for await (const t of req) { n += t.length; if (n > 40000) throw Object.assign(new Error('Zu groß'), { status: 413 }); teile.push(t); }
  const p = new URLSearchParams(Buffer.concat(teile).toString('utf8'));
  return (k) => (p.get(k) || '').replace(/\r\n/g, '\n').trim();
}
function feld({ id, label, wert = '', fehler, typ = 'text', extra = '', hilfe = '', mehrzeilig }) {
  const b = [hilfe && `${id}-hilfe`, fehler && `${id}-fehler`].filter(Boolean).join(' ');
  const a = `id="${id}" name="${id}"${b ? ` aria-describedby="${b}"` : ''}${fehler ? ' aria-invalid="true"' : ''} ${extra}`;
  return `<div class="field"><label for="${id}">${label}</label>${hilfe ? `<p class="hint" id="${id}-hilfe">${hilfe}</p>` : ''}
${mehrzeilig ? `<textarea ${a} rows="7">\n${h(wert)}</textarea>` : `<input type="${typ}" value="${h(wert)}" ${a}>`}
${fehler ? `<p class="error" id="${id}-fehler">${fehler}</p>` : ''}</div>`;
}

/* ---------- Öffentliche Seiten ---------- */
function terminListe(liste) {
  const monate = Map.groupBy(liste, (t) => t.datum.slice(0, 7));
  return [...monate].map(([, l]) => `<section class="month"><h3>${fmt(l[0].datum, { month: 'long', year: 'numeric' })}</h3><ul class="date-list">${l.map((t) => `
<li${t.auftritt ? ' class="gig"' : ''}><time datetime="${t.datum}${t.uhrzeit ? `T${t.uhrzeit}` : ''}"><b>${fmt(t.datum, { day: 'numeric' })}.</b> <span>${fmt(t.datum, { weekday: 'long' })}</span></time>
<div><p class="title">${h(t.titel)}</p>${t.ort ? `<p>${h(t.ort)}</p>` : ''}${t.hinweis ? `<p>${h(t.hinweis)}</p>` : ''}</div>
<p class="clock">${t.uhrzeit ? `${t.uhrzeit} Uhr` : ''}</p></li>`).join('')}</ul></section>`).join('');
}
function termineSeite() {
  const alle = db.prepare('SELECT * FROM termine WHERE sichtbar=1 ORDER BY datum,uhrzeit,id').all();
  const j = heute(), grenze = `${Number(j.slice(0, 4)) - 1}${j.slice(4)}`;
  const kommend = alle.filter((t) => t.datum >= j), alt = alle.filter((t) => t.datum < j && t.datum >= grenze);
  return ersetze(vorlage('termine.html'), 'TERMINE', `
<section class="section"><div class="wrap"><h2>Kommende Termine</h2>${kommend.length ? terminListe(kommend)
    : '<p class="lead empty">Zurzeit ist nichts eingetragen. Neue Termine erscheinen hier. Bei Fragen <a href="kontakt.html">schreib uns</a>.</p>'}</div></section>
${alt.length ? `<section class="section soft"><div class="wrap"><h2>Vergangene Termine</h2>${terminListe(alt)}</div></section>` : ''}`);
}
function kontaktSeite({ werte = {}, fehler = {}, gesendet, meldung } = {}) {
  const erster = Object.keys(fehler)[0];
  const f = (id, o) => feld({ id, wert: werte[id], fehler: fehler[id], ...o, extra: `${o.extra || ''}${erster === id ? ' autofocus' : ''}` });
  return ersetze(vorlage('kontakt.html'), 'FORMULAR', gesendet
    ? '<div class="notice" role="status"><h2>Nachricht gesendet</h2><p>Danke! Wir melden uns bei dir.</p><p><a href="kontakt.html">Weitere Nachricht schreiben</a></p></div>'
    : `${meldung ? `<p class="notice error" role="alert">${meldung}</p>` : ''}<form class="form" method="post" action="kontakt.html">
${f('name', { label: 'Name', extra: 'required maxlength="100" autocomplete="name"' })}
${f('email', { label: 'E-Mail', typ: 'email', extra: 'required maxlength="200" autocomplete="email"' })}
${f('telefon', { label: 'Telefonnummer (freiwillig)', typ: 'tel', extra: 'maxlength="40" autocomplete="tel"' })}
${f('nachricht', { label: 'Nachricht', mehrzeilig: true, extra: 'required maxlength="5000"' })}
<div class="trap" aria-hidden="true"><label for="webseite">Dieses Feld leer lassen</label><input id="webseite" name="webseite" tabindex="-1" autocomplete="off"></div>
<p class="hint">Wir nutzen deine Angaben nur, um dir zu antworten.</p>
<button class="btn btn-main" type="submit">Nachricht senden</button></form>`);
}
async function kontaktPost(req, res) {
  const p = await formular(req);
  const w = Object.fromEntries(['name', 'email', 'telefon', 'nachricht'].map((k) => [k, p(k)]));
  if (p('webseite')) return weiter(res, '/kontakt.html?gesendet=1');
  const fehler = {};
  if (!w.name || w.name.length > 100) fehler.name = 'Gib deinen Namen ein (höchstens 100 Zeichen).';
  if (!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(w.email) || w.email.length > 200) fehler.email = 'Gib eine E-Mail-Adresse wie name@beispiel.de ein.';
  if (w.telefon && !/^[\d\s+()/.-]{5,40}$/.test(w.telefon)) fehler.telefon = 'Gib die Nummer mit Ziffern ein, zum Beispiel 05531 12345.';
  if (!w.nachricht || w.nachricht.length > 5000) fehler.nachricht = 'Schreib eine Nachricht (höchstens 5000 Zeichen).';
  if (Object.keys(fehler).length) return sende(res, 422, kontaktSeite({ werte: w, fehler }));
  if (zuOft('kontakt', req, 5, 3600e3)) return sende(res, 429, kontaktSeite({ werte: w, meldung: 'Von diesem Anschluss kamen gerade viele Nachrichten. Versuche es in einer Stunde noch einmal.' }));
  db.prepare('INSERT INTO nachrichten(zeit,name,email,telefon,text) VALUES(?,?,?,?,?)').run(new Date().toISOString(), w.name, w.email, w.telefon, w.nachricht);
  weiter(res, '/kontakt.html?gesendet=1');
}

/* ---------- Admin ---------- */
function adminSeite(titel, inhalt, aktiv) {
  const offen = db.prepare('SELECT count(*) n FROM nachrichten WHERE gelesen=0').get().n;
  const l = (z, t) => `<a href="${z}"${aktiv === z ? ' aria-current="page"' : ''}>${t}</a>`;
  const leiste = aktiv ? `<nav class="admin-nav" aria-label="Admin">${l('/admin', 'Termine')}${l('/admin/nachrichten', offen ? `Nachrichten (${offen} neu)` : 'Nachrichten')}${l('/admin/passwort', 'Passwort')}<form method="post" action="/admin/abmelden"><button class="linkish">Abmelden</button></form></nav>` : '';
  return ersetze(vorlage('kontakt.html'), 'SEITE', `<section class="section admin"><div class="wrap">${leiste}<h1>${titel}</h1>${inhalt}</div></section>`)
    .replace(/<title>.*?<\/title>/, () => `<title>${titel} – Admin</title><meta name="robots" content="noindex">`)
    .replace(/(<li><a href="kontakt\.html") aria-current=page/, '$1')
    .replace('<head>', '<head><base href="/">').replace('href="#inhalt"', 'href="/admin#inhalt"');
}
const loginSeite = (fehler) => adminSeite('Anmelden', `<form class="form" method="post" action="/admin/anmelden">${feld({ id: 'passwort', label: 'Passwort', typ: 'password', fehler, extra: 'required autocomplete="current-password" autofocus' })}<button class="btn btn-main">Anmelden</button></form>`);
const haken = (id, text, an) => `<label class="check"><input type="checkbox" name="${id}" value="1"${an ? ' checked' : ''}> ${text}</label>`;
function terminFormular(t = {}, fehler = {}) {
  return `<form class="form" method="post" action="/admin/termin">${t.id ? `<input type="hidden" name="id" value="${Number(t.id)}">` : ''}
<div class="pair">${feld({ id: 'datum', label: 'Datum', typ: 'date', wert: t.datum, fehler: fehler.datum, extra: 'required' })}
${feld({ id: 'uhrzeit', label: 'Uhrzeit (freiwillig)', typ: 'time', wert: t.uhrzeit, fehler: fehler.uhrzeit })}</div>
${feld({ id: 'titel', label: 'Titel', wert: t.titel, fehler: fehler.titel, extra: 'required maxlength="150"' })}
${feld({ id: 'ort', label: 'Ort (freiwillig)', wert: t.ort, extra: 'maxlength="150"' })}
${feld({ id: 'hinweis', label: 'Hinweis (freiwillig)', wert: t.hinweis, extra: 'maxlength="300"' })}
${haken('auftritt', 'Als Auftritt hervorheben', t.auftritt)}
${haken('sichtbar', 'Auf der Webseite zeigen', t.sichtbar ?? 1)}
<div class="actions"><button class="btn btn-main">${t.id ? 'Änderungen speichern' : 'Termin anlegen'}</button>${t.id ? '<a class="btn btn-line" href="/admin">Abbrechen</a>' : ''}</div></form>`;
}
function adminTermine(t, fehler, info) {
  const j = heute();
  const alle = db.prepare('SELECT * FROM termine ORDER BY datum DESC,uhrzeit DESC,id DESC').all();
  const zeile = (x) => `<li><div><p class="title">${h(x.titel)}</p><p>${fmt(x.datum, { weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric' })}${x.uhrzeit ? `, ${x.uhrzeit} Uhr` : ''}${x.ort ? `, ${h(x.ort)}` : ''}${x.sichtbar ? '' : ' <b>(verborgen)</b>'}</p></div>
<div class="row-actions"><a href="/admin/termin/${x.id}" aria-label="Bearbeiten: ${h(x.titel)}">Bearbeiten</a><a href="/admin/termin/${x.id}/loeschen" aria-label="Löschen: ${h(x.titel)}">Löschen</a></div></li>`;
  const block = (titel, l) => (l.length ? `<h2>${titel}</h2><ul class="rows">${l.map(zeile).join('')}</ul>` : '');
  return adminSeite('Termine', `${info ? `<p class="notice" role="status">${info}</p>` : ''}<h2>Neuer Termin</h2>${terminFormular(t, fehler)}
${block('Kommende Termine', alle.filter((x) => x.datum >= j).reverse())}${block('Vergangene Termine', alle.filter((x) => x.datum < j))}`, '/admin');
}
function adminNachrichten() {
  const l = db.prepare('SELECT * FROM nachrichten ORDER BY id DESC').all();
  return adminSeite('Nachrichten', l.length ? `<ul class="mails">${l.map((n) => `<li${n.gelesen ? '' : ' class="new"'}><h2>${n.gelesen ? '' : '<span class="tag">Neu</span> '}${h(n.name)}</h2>
<p class="hint">${new Intl.DateTimeFormat('de-DE', { dateStyle: 'full', timeStyle: 'short', timeZone: 'Europe/Berlin' }).format(new Date(n.zeit))}</p>
<p><a href="mailto:${h(encodeURIComponent(n.email).replace('%40', '@'))}">${h(n.email)}</a>${n.telefon ? ` · <a href="tel:${h(n.telefon.replace(/[^\d+]/g, ''))}">${h(n.telefon)}</a>` : ''}</p>
<p class="text">${h(n.text)}</p>
<div class="row-actions">${n.gelesen ? '' : `<form method="post" action="/admin/nachricht/${n.id}/gelesen"><button class="linkish">Als gelesen markieren</button></form>`}<a href="/admin/nachricht/${n.id}/loeschen">Nachricht löschen</a></div></li>`).join('')}</ul>`
    : '<p class="lead">Noch keine Nachrichten. Was Besucher über das Kontaktformular senden, erscheint hier.</p>', '/admin/nachrichten');
}
const frage = (titel, text, ziel, knopf, zurueck, aktiv) => adminSeite(titel, `<p class="lead">${text}</p><form class="actions" method="post" action="${ziel}"><button class="btn btn-danger">${knopf}</button><a class="btn btn-line" href="${zurueck}">Abbrechen</a></form>`, aktiv);
const passwortSeite = (fehler = {}, info) => adminSeite('Passwort ändern', `${info ? `<p class="notice" role="status">${info}</p>` : ''}<form class="form" method="post" action="/admin/passwort">
${feld({ id: 'alt', label: 'Bisheriges Passwort', typ: 'password', fehler: fehler.alt, extra: 'required autocomplete="current-password"' })}
${feld({ id: 'neu', label: 'Neues Passwort', typ: 'password', fehler: fehler.neu, hilfe: 'Mindestens 12 Zeichen', extra: 'required minlength="12" maxlength="200" autocomplete="new-password"' })}
<button class="btn btn-main">Passwort ändern</button></form>`, '/admin/passwort');

async function admin(req, res, url) {
  const post = req.method === 'POST', p = url.pathname.replace(/\/$/, '');
  if (post && p === '/admin/anmelden') {
    const f = await formular(req);
    if (zuOft('login', req, 8, 900e3)) return sende(res, 429, loginSeite('Zu viele Versuche. Warte 15 Minuten.'));
    if (!(await pruefePasswort(f('passwort').slice(0, 200)))) return sende(res, 401, loginSeite('Das Passwort stimmt nicht. Versuche es noch einmal.'));
    zaehler.delete(`login|${ip(req)}`);
    const token = crypto.randomBytes(32).toString('base64url');
    sitzungen.set(token, Date.now() + DAUER);
    return weiter(res, '/admin', { 'Set-Cookie': keks(token, DAUER / 1000) });
  }
  const token = sitzung(req);
  if (!token) return post ? weiter(res, '/admin') : sende(res, 200, loginSeite());
  if (post && p === '/admin/abmelden') { sitzungen.delete(token); return weiter(res, '/admin', { 'Set-Cookie': keks('', 0) }); }
  if (p === '/admin' && !post) return sende(res, 200, adminTermine({}, {}, { gespeichert: 'Termin gespeichert.', geloescht: 'Termin gelöscht.' }[url.searchParams.get('info')]));
  if (p === '/admin/termin' && post) {
    const f = await formular(req);
    const t = { id: Number(f('id')) || 0, datum: f('datum'), uhrzeit: f('uhrzeit').slice(0, 5), titel: f('titel').slice(0, 150), ort: f('ort').slice(0, 150), hinweis: f('hinweis').slice(0, 300), auftritt: f('auftritt') ? 1 : 0, sichtbar: f('sichtbar') ? 1 : 0 };
    const fehler = {};
    if (!echtesDatum(t.datum)) fehler.datum = 'Wähle ein gültiges Datum.';
    if (t.uhrzeit && !/^([01]\d|2[0-3]):[0-5]\d$/.test(t.uhrzeit)) fehler.uhrzeit = 'Gib die Uhrzeit wie 16:00 ein.';
    if (!t.titel) fehler.titel = 'Gib dem Termin einen Titel.';
    if (Object.keys(fehler).length) return sende(res, 422, t.id ? adminSeite('Termin bearbeiten', terminFormular(t, fehler), '/admin') : adminTermine(t, fehler));
    const w = [t.datum, t.uhrzeit, t.titel, t.ort, t.hinweis, t.auftritt, t.sichtbar];
    if (t.id) db.prepare('UPDATE termine SET datum=?,uhrzeit=?,titel=?,ort=?,hinweis=?,auftritt=?,sichtbar=? WHERE id=?').run(...w, t.id);
    else db.prepare('INSERT INTO termine(datum,uhrzeit,titel,ort,hinweis,auftritt,sichtbar) VALUES(?,?,?,?,?,?,?)').run(...w);
    return weiter(res, '/admin?info=gespeichert');
  }
  let m = /^\/admin\/termin\/(\d+)(\/loeschen)?$/.exec(p);
  if (m) {
    const t = db.prepare('SELECT * FROM termine WHERE id=?').get(Number(m[1]));
    if (!t) return nichtGefunden(res);
    if (m[2] && post) { db.prepare('DELETE FROM termine WHERE id=?').run(t.id); return weiter(res, '/admin?info=geloescht'); }
    if (m[2]) return sende(res, 200, frage('Termin löschen', `„${h(t.titel)}“ am ${fmt(t.datum, { dateStyle: 'long' })} wird endgültig gelöscht.`, p, 'Termin löschen', '/admin', '/admin'));
    if (!post) return sende(res, 200, adminSeite('Termin bearbeiten', terminFormular(t), '/admin'));
  }
  if (p === '/admin/nachrichten' && !post) return sende(res, 200, adminNachrichten());
  m = /^\/admin\/nachricht\/(\d+)\/(gelesen|loeschen)$/.exec(p);
  if (m) {
    const n = db.prepare('SELECT * FROM nachrichten WHERE id=?').get(Number(m[1]));
    if (!n) return nichtGefunden(res);
    if (post) {
      db.prepare(m[2] === 'gelesen' ? 'UPDATE nachrichten SET gelesen=1 WHERE id=?' : 'DELETE FROM nachrichten WHERE id=?').run(n.id);
      return weiter(res, '/admin/nachrichten');
    }
    if (m[2] === 'loeschen') return sende(res, 200, frage('Nachricht löschen', `Die Nachricht von ${h(n.name)} wird endgültig gelöscht.`, p, 'Nachricht löschen', '/admin/nachrichten', '/admin/nachrichten'));
  }
  if (p === '/admin/passwort') {
    if (!post) return sende(res, 200, passwortSeite());
    const f = await formular(req), fehler = {};
    if (zuOft('login', req, 8, 900e3)) return sende(res, 429, passwortSeite({ alt: 'Zu viele Versuche. Warte 15 Minuten.' }));
    if (!(await pruefePasswort(f('alt').slice(0, 200)))) fehler.alt = 'Das bisherige Passwort stimmt nicht.';
    if (f('neu').length < 12 || f('neu').length > 200) fehler.neu = 'Wähle ein Passwort mit mindestens 12 Zeichen.';
    if (Object.keys(fehler).length) return sende(res, 422, passwortSeite(fehler));
    await setzePasswort(f('neu'));
    for (const t of sitzungen.keys()) if (t !== token) sitzungen.delete(t);
    return sende(res, 200, passwortSeite({}, 'Passwort geändert.'));
  }
  nichtGefunden(res);
}

/* ---------- Dateien und Verteilung ---------- */
const TYP = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.woff2': 'font/woff2', '.pdf': 'application/pdf', '.txt': 'text/plain; charset=utf-8' };
const nichtGefunden = (res) => sende(res, 404, adminSeite('Seite nicht gefunden', '<p class="lead">Diese Adresse gibt es nicht. <a href="/">Zur Startseite</a></p>'));
function datei(req, res, pfad) {
  const ziel = path.normalize(path.join(WEB, pfad === '/' ? 'index.html' : pfad));
  const typ = TYP[path.extname(ziel)];
  if (!ziel.startsWith(WEB + path.sep) || !typ || !fs.statSync(ziel, { throwIfNoEntry: false })?.isFile()) return nichtGefunden(res);
  res.writeHead(200, { 'Content-Type': typ, 'Content-Length': fs.statSync(ziel).size, 'Cache-Control': 'no-cache' });
  if (req.method === 'HEAD') return res.end();
  fs.createReadStream(ziel).pipe(res);
}
const server = http.createServer(async (req, res) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('Content-Security-Policy', "default-src 'self'; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'");
  try {
    const url = new URL(req.url, 'http://x');
    const pfad = decodeURIComponent(url.pathname);
    if (!['GET', 'HEAD', 'POST'].includes(req.method)) { res.writeHead(405); return res.end(); }
    if (req.method === 'POST') {   // nur Formulare der eigenen Seite annehmen
      let quelle = ''; try { quelle = new URL(req.headers.origin).host; } catch { /* leer lassen */ }
      if (quelle !== req.headers.host) { res.writeHead(403); return res.end('Anfrage von fremder Seite abgelehnt'); }
    }
    if (pfad === '/admin' || pfad.startsWith('/admin/')) return await admin(req, res, url);
    if (pfad === '/termine.html') return sende(res, 200, termineSeite());
    if (pfad === '/kontakt.html') return req.method === 'POST' ? await kontaktPost(req, res) : sende(res, 200, kontaktSeite({ gesendet: url.searchParams.has('gesendet') }));
    if (req.method === 'POST') { res.writeHead(405); return res.end(); }
    datei(req, res, pfad);
  } catch (e) {
    const status = e.status || (e instanceof URIError ? 400 : 500);
    if (status === 500) console.error(e);
    if (!res.headersSent) res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8', Connection: 'close' });
    res.end(status === 500 ? 'Das hat nicht geklappt. Versuche es später noch einmal.' : 'Anfrage nicht möglich');
  }
});
server.listen(PORT, HOST, () => console.log(`Webseite: http://localhost:${server.address().port}\nAdmin:    http://localhost:${server.address().port}/admin\nBeenden mit Strg+C`));
