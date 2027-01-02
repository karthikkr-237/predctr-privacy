# Predctr: what happens to your data

[Predctr](https://predctr.app) is a site made by a PES University student, for PES University students. You sign in with your PESU
Academy SRN and password, so you should be able to check what it does with them. This repo shows you.

**What's here:** exact copies of the parts of Predctr that touch your password, your PESU sign-in, what's read from
PESU Academy, what's stored and how it's encrypted, and what *Delete my account* removes.

**What isn't:** everything that makes Predctr what it is, like the screens, predictions, marks alerts, leaderboards and how
Study finds your slides. Those are left out on purpose.

## My promise

This is the exact code that runs on predctr.app for everything listed below. Not a cleaned-up version or a sample:
it's copied word for word from Predctr's own code. These parts last changed at commit `7e0d964`.

It stays that way. Whenever any of these parts change, this repo is updated first, and only then does the change go
live. Predctr's own deploy refuses to go ahead until it is.

I take full responsibility for this. If you ever find a difference between this code and what Predctr does, write to
predctr.app@gmail.com and I'll fix it and explain it publicly.

— Karthik K R, who builds Predctr

## Each promise, and the code that keeps it

| Predctr says | Where to check |
|---|---|
| Your password is used to sign you in to PESU Academy, then forgotten. | [src/app.js](src/app.js#L43-L63), [src/users.js](src/users.js#L6-L142) |
| A password is kept only if you turn on class charts. It's sealed, used at most once every 12 hours for charts, to read your ESA results while PESU has them only on its website, and when you open Study, and deleted when you turn charts off or it stops working. | [src/app.js](src/app.js#L67-L87), [src/users.js](src/users.js#L198-L246), [src/users.js](src/users.js#L146-L194) |
| ESA results: a password you type to get your grades signs you in to PESU once and is never saved. | [src/app.js](src/app.js#L91-L112), [src/users.js](src/users.js#L146-L194) |
| Predctr only reads your profile, semesters, courses, attendance, ISA marks and results, if you link the widget, your timetable, and with Premium, your exam seats. Your course files are read only when you use Study. | [src/mobile.js](src/mobile.js#L11), [src/pesu.js](src/pesu.js) |
| Study: a password you type signs you in to PESU once and is never saved. | [src/app.js](src/app.js#L116-L139), [src/materials.js](src/materials.js#L22-L28) |
| Study: that sign-in stays in your browser, sealed so only Predctr's server can use it and only for you, and ends after 25 minutes without use. | [src/materials.js](src/materials.js#L6-L18) |
| Study: your files go straight from PESU to your phone. Predctr keeps no file. | [src/app.js](src/app.js#L143-L149), [src/materials.js](src/materials.js#L60-L82) |
| Study: PowerPoint and Word files are turned into PDF by Predctr's own converter. It isn't told whose they are, has no internet access, and deletes each one as soon as it's done. | [src/materials.js](src/materials.js#L32-L56), [converter/index.js](converter/index.js#L6-L19), [converter/server.py](converter/server.py#L6-L34), [converter/server.py](converter/server.py#L38-L39) |
| Predctr never changes anything on PESU Academy. Every request it makes either signs in or reads. | [src/mobile.js](src/mobile.js), [src/pesu.js](src/pesu.js) |
| Your Predctr PIN isn't stored, only a keyed fingerprint of it. | [src/door.js](src/door.js#L6-L13) |
| Your SRN isn't stored, only a keyed fingerprint of it. | [src/crypto.js](src/crypto.js#L64), [src/users.js](src/users.js#L6-L142) |
| Your name, marks, attendance and PESU sign-in are stored sealed, and the key isn't in the database. | [src/vault.js](src/vault.js), [src/crypto.js](src/crypto.js#L23) |
| On your device, you stay signed in with a random token. Only its SHA-256 is stored. | [src/app.js](src/app.js#L6-L18) |
| If you've supported Predctr, the owner can look for your account by your name or SRN, to give you Premium. Names are opened in memory to compare them; what comes back is only a department, semester and section. | [src/gifts.js](src/gifts.js#L6-L21) |
| *Delete my account* removes everything about you, at once. | [src/app.js](src/app.js#L153-L168), [src/app.js](src/app.js#L22-L39) |
| What's stored, column by column. | [SCHEMA.md](SCHEMA.md) |

## Files

- `src/crypto.js`, `src/vault.js`: encryption, and what may be stored readable. Whole files.
- `src/mobile.js`, `src/pesu.js`: how Predctr talks to PESU Academy's app and website. Whole files.
- `src/users.js`, `src/app.js`, `src/materials.js` (Study), `converter/` (PowerPoint and Word to PDF): only the parts that touch your
  password, your sign-in or your files.
- `SCHEMA.md`: every table and column in the database.

## Copyright

Copyright © 2026 Karthik K R. All rights reserved. Published so anyone can read and check how Predctr handles student
data. It isn't open source: see [LICENSE](LICENSE).
