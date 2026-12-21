# Predctr: what happens to your data

[Predctr](https://predctr.app) is a site made by a PES University student, for PES University students. You sign in with your PESU
Academy SRN and password, so you should be able to check what it does with them. This repo shows you.

**What's here:** exact copies of the parts of Predctr that touch your password, your PESU sign-in, what's read from
PESU Academy, what's stored and how it's encrypted, and what *Delete my account* removes.

**What isn't:** everything that makes Predctr what it is, like the screens, predictions, marks alerts and leaderboards.
Those are left out on purpose.

## My promise

This is the exact code that runs on predctr.app for everything listed below. Not a cleaned-up version or a sample:
it's copied word for word from Predctr's own code. These parts last changed at commit `50fafe9`.

It stays that way. Whenever any of these parts change, this repo is updated first, and only then does the change go
live. Predctr's own deploy refuses to go ahead until it is.

I take full responsibility for this. If you ever find a difference between this code and what Predctr does, write to
predctr.app@gmail.com and I'll fix it and explain it publicly.

— Karthik K R, who builds Predctr

## Each promise, and the code that keeps it

| Predctr says | Where to check |
|---|---|
| Your password is used to sign you in to PESU Academy, then forgotten. | [src/app.js](src/app.js#L43-L53), [src/users.js](src/users.js#L6-L71) |
| A password is kept only if you turn on class charts. It's sealed, used at most once every 12 hours, and deleted when you turn charts off or it stops working. | [src/app.js](src/app.js#L57-L76), [src/users.js](src/users.js#L75-L112) |
| Predctr only reads your profile, semesters, courses, attendance, ISA marks and results. | [src/mobile.js](src/mobile.js#L11), [src/pesu.js](src/pesu.js) |
| Predctr never changes anything on PESU Academy. Every request it makes either signs in or reads. | [src/mobile.js](src/mobile.js), [src/pesu.js](src/pesu.js) |
| Your SRN isn't stored, only a keyed fingerprint of it. | [src/crypto.js](src/crypto.js#L64), [src/users.js](src/users.js#L6-L71) |
| Your name, marks, attendance and PESU sign-in are stored sealed, and the key isn't in the database. | [src/vault.js](src/vault.js), [src/crypto.js](src/crypto.js#L23) |
| On your device, you stay signed in with a random token. Only its SHA-256 is stored. | [src/app.js](src/app.js#L6-L18) |
| *Delete my account* removes everything about you, at once. | [src/app.js](src/app.js#L80-L90), [src/app.js](src/app.js#L22-L39) |
| What's stored, column by column. | [SCHEMA.md](SCHEMA.md) |

## Files

- `src/crypto.js`, `src/vault.js`: encryption, and what may be stored readable. Whole files.
- `src/mobile.js`, `src/pesu.js`: how Predctr talks to PESU Academy's app and website. Whole files.
- `src/users.js`, `src/app.js`: only the marked parts. Each one says which lines of the real file it is.
- `SCHEMA.md`: every table and column in the database.

## Copyright

Copyright © 2026 Karthik K R. All rights reserved. Published so anyone can read and check how Predctr handles student
data. It isn't open source: see [LICENSE](LICENSE).
