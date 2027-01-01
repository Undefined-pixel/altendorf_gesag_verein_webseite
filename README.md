<div align="center">

<img src="website/favicon.svg" alt="" width="72">

# Gesangverein Altendorf/Einigkeit e.V.

**Website of a men's choir from Holzminden, Germany**

Chronicle, events, contact form and admin area, with no dependencies beyond Node.js.

[Getting started](#getting-started) · [Admin area](#admin-area) · [Structure](#structure) · [Backup](#backup) · [Before publishing](#before-publishing) · [Deployment](#running-on-a-web-server)

<img src="example.png" alt="Home page with the club name on a dark blue background next to a photo of the choir on stage" width="900">

</div>

The website is in German, so German interface labels are quoted here as they appear on screen.

## Getting started

You need [Node.js](https://nodejs.org) version 24 or later (tested with 26). No other packages are required.

```sh
cd altendorf_gesang_versein
node server/server.mjs
```

| | |
| --- | --- |
| **Website** | http://localhost:3000 |
| **Admin** | http://localhost:3000/admin |
| **Stop** | `Ctrl+C` |

> [!IMPORTANT]
> On the **first start**, the admin password is shown once in the terminal. Write it down and change it under "Passwort" after logging in.

> [!NOTE]
> Double-clicking the HTML files only shows the static content. Events and the contact form need the server.

## Admin area

| Section | What you can do |
| --- | --- |
| **Events** ("Termine") | Create, edit, delete or hide them. If "Auf der Webseite zeigen" (show on the website) is unchecked, only the admin sees the event. |
| **Messages** ("Nachrichten") | Read and delete submissions from the contact form. **No email** is sent, so check regularly. |
| **Password** ("Passwort") | Change it (at least 12 characters). |

Once their date has passed, events move automatically to "Vergangene Termine" (past events), and they disappear from the website after one year. They remain in the admin area.

<details>
<summary><strong>Forgotten password?</strong></summary>

Stop the server, then run this in the `altendorf_gesang_versein` folder:

```sh
node -e "new (require('node:sqlite').DatabaseSync)('server/daten/verein.db').exec(\"DELETE FROM einstellungen WHERE schluessel='passwort'\")"
```

A new password is shown on the next start. Events and messages are kept.

</details>

## Structure

```text
website/                   everything visitors see
├── index.html             home page
├── chronik.html           chronicle 1900 to 1918
├── verein.html            the club and its choir directors
├── termine.html           template for the events
├── mehr.html              merger and repertoire
├── kontakt.html           template for the form and admin area
├── styles.css             styling, colors at the very top under "Grundfarben"
├── script.js              menu, melody and voices
├── bilder/                images
├── dokumente/             documents
└── fonts/                 fonts
server/
├── server.mjs             server, form and admin area
├── starttermine.json      events for the very first start
└── daten/                 database, created on the first start
```

Text can be changed directly in the HTML files. The menu and footer are repeated in each one.

> [!WARNING]
> The comments `<!--TERMINE-->`, `<!--FORMULAR-->` and `<!--SEITE-->` and their end markers must stay in place, because that is where the server inserts content.

## Backup

All events and messages are stored in `server/daten/verein.db`. To back them up, stop the server and copy the file.

> [!CAUTION]
> The database contains personal data and does not belong in a public repository. The `.gitignore` in `server/` excludes it.

## Before publishing

- [ ] Replace the placeholders marked in yellow (search the HTML files for `class="todo"`): rehearsal, contact person, phone, email, year of the black-and-white photo
- [ ] Create a legal notice (Impressum) and privacy policy (Datenschutzerklärung) and link them in every footer
- [ ] Get consent from the people in the photos, including the screenshot in this README
- [ ] Get consent for birthdays and anniversaries, or hide those events
- [ ] Check the transcript of the 1915 minutes, especially the names
- [ ] Confirm the founding year 1885
- [ ] Change the admin password

## Running on a web server

You need hosting with Node.js and HTTPS. PHP-only web hosting is not enough. The server should run behind an HTTPS proxy such as Caddy or nginx:

```sh
PROXY=1 PORT=3000 node server/server.mjs
```

| Variable | Default | Meaning |
| --- | --- | --- |
| `PORT` | `3000` | Port of the server |
| `HOST` | `127.0.0.1` | Address the server listens on |
| `PROXY` | off | Set to `1` only behind an HTTPS proxy. Login then works only over HTTPS |
| `DATEN` | `server/daten` | Database folder |

The proxy must pass on the original `Host`, otherwise the server rejects forms. It must also append the visitor's address to `X-Forwarded-For` so that the protection against spam and password guessing works per visitor. Caddy does both by default. For nginx:

```nginx
proxy_set_header Host $host;
proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
```

## Fonts

Young Serif and Figtree are stored locally in `website/fonts/`, with their license texts alongside. The site loads nothing from third-party servers.

## Credits

This website was created with the help of [Claude](https://claude.com/claude-code), an AI assistant by Anthropic.
# altendorf_gesag_verein_webseite
