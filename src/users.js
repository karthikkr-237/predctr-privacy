// Parts of Predctr's src/users.js, copied word for word by scripts/publish-privacy.mjs (commit 096a9b1).
// The rest of this file (marks alerts, rankings, scheduling, predictions and the screens' data) isn't published.

// ─── signin ───
// Sign-in: the password goes to PESU Academy once and is not saved; wrong-password limits
/* ---------- sign-in ---------- */
// Password-guessing limits (rows in login_attempts), stored only as keyed fingerprints (vault.js), never the SRN or the
// address. Every try is counted before PESU is asked, in one step the database can't do twice at once, so a script
// sending hundreds together gets no more tries than one sending them singly. A right password gives its try back.
//  - each SRN: SRN_MAX in 15 minutes, SRN_DAY in a day
//  - each network: IP_MAX in 15 minutes, IP_DAY in a day (campus Wi-Fi shares one address, so not lower), and ASKS_DAY
//    sign-ins a day that stop at "type your PIN". PEOPLE times as many while Cloudflare says a person is asking, not a script:
//    one campus has hundreds of students, and a PESU sign-in has to be made again every 30 days
//  - a browser already signed in to that account: only that account's own count, never the network's
//  - everyone together: ALL_MAX in 15 minutes. Past it new sign-ins pause, however many networks the tries come from.
//  - everyone outside India together: ABROAD_MAX, counted apart, so a script on foreign addresses can't pause it for India.
// A pause never stops a browser that's already signed in, or someone with the right PIN (door.js).
export const SRN_MAX = 5, SRN_DAY = 15, IP_MAX = 20, IP_DAY = 100, ALL_MAX = 60, ABROAD_MAX = 10, ASKS_DAY = 300, PEOPLE = 3;
const ALL_KEY = "ip2:all", ABROAD_KEY = "ip2:abroad", PAUSED = "Sign-ins are paused for a few minutes because someone is guessing passwords. Try again in 15 minutes. If you're already signed in, nothing changes.";
const takeTry = (env, key, max, win, now) => env.DB.prepare(`INSERT INTO login_attempts (srn, fails, window_start) VALUES (?1, 1, ?2)
  ON CONFLICT(srn) DO UPDATE SET fails = CASE WHEN window_start <= ?3 THEN 1 ELSE fails + 1 END, window_start = CASE WHEN window_start <= ?3 THEN ?2 ELSE window_start END
  WHERE fails < ?4 OR window_start <= ?3 RETURNING fails`).bind(key, now, now - win, max);
const giveBack = (env, key) => env.DB.prepare("UPDATE login_attempts SET fails = MAX(0, fails - 1) WHERE srn = ?").bind(key);
// Takes one try from every limit, or none and says which limit is full. { ok, right(), undo(), spare() }: right() after a
// correct password, undo() when PESU couldn't be asked, spare() gives the network its try back when nothing was checked.
// A wrong password or PIN simply stays counted.
export async function startTry(env, { fp, net = null, now, room = 1 }) {
  const limits = [[fp, SRN_MAX, 15 * MIN], [`${fp}|day`, SRN_DAY, DAY], ...(net ? [[net, IP_MAX * room, 15 * MIN], [`${net}|day`, IP_DAY * room, DAY]] : [])];
  const got = (await env.DB.batch(limits.map(([k, max, win]) => takeTry(env, k, max, win, now)))).map((r) => Boolean(r.results?.length));
  const taken = limits.filter((_, i) => got[i]).map(([k]) => k), undo = () => (taken.length ? env.DB.batch(taken.map((k) => giveBack(env, k))) : null);
  if (taken.length < limits.length) {
    await undo();
    return { ok: false, day: !got[1] || Boolean(net && !got[3]) };
  }
  return { ok: true, undo, spare: () => (net ? env.DB.batch([giveBack(env, net), giveBack(env, `${net}|day`)]) : null), right: () => env.DB.batch(limits.map(([k]) => (k.startsWith(fp) ? env.DB.prepare("DELETE FROM login_attempts WHERE srn = ?").bind(k) : giveBack(env, k)))) };
}
export const tryError = (t) => new AppError("rate", t.day ? "Too many tries today. Try again tomorrow." : "Too many tries. Wait 15 minutes and try again.", 429);
// An account the owner has blocked (meta "blocked:<fingerprint>"): it can't sign in again, whatever the network.
export const blockKey = (fp) => `blocked:${fp}`;

// The owner's phones hear about it when sign-ins pause (/api/news has the words). Never breaks a sign-in.
async function tellOwner(env, what, { fetchImpl, now, gap = 0 }) {
  try {
    const first = await one(env, "INSERT INTO meta (k, v) VALUES (?1, ?2) ON CONFLICT(k) DO UPDATE SET v = excluded.v WHERE CAST(v AS INTEGER) <= ?3 RETURNING k", what, String(now), now - gap);
    if (first) for (const id of String(env.ADMIN_IDS || "").split(",").map((s) => s.trim()).filter(Boolean)) await pushUser(env, id, { fetchImpl, now });
  } catch (e) { console.error("tell owner", String(e.message || e).slice(0, 120)); }
}

// `here`: who this browser is already signed in as, if anyone. `pin`, `wait`, `forgot`: the second lock (door.js).
export async function signIn(env, srn, password, { fetchImpl = globalThis.fetch, now = Date.now(), share = true, ip = null, invite = null, abroad = false, here = null, pin = null, wait = null, forgot = false, what = null, person = false } = {}) {
  srn = String(srn || "").trim().toUpperCase();
  if (!/^PES[0-9A-Z]{6,16}$/.test(srn) || !password || String(password).length > 200) throw new AppError("input", "Enter your SRN and password.");
  // The SRN is used as typed only to sign in to PESU; the database knows the account by its fingerprint.
  const fp = await srnKey(env, srn), net = await netKey(env, ip);
  const [flags, acc] = await Promise.all([env.DB.prepare("SELECT k FROM meta WHERE k IN (?, 'door_shut')").bind(blockKey(fp)).all().then((r) => (r.results || []).map((x) => x.k)),
    one(env, "SELECT id, pin, pin_at FROM users WHERE srn IN (?, ?)", fp, srn)]);
  if (flags.includes(blockKey(fp))) throw new AppError("blocked", "This account can't use Predctr. Think it's a mistake? Email predctr.app@gmail.com.", 403);
  // A browser already signed in to this account has its own count, so nobody else's tries can use it up.
  const known = Boolean(acc && here?.id === acc.id), tries = await startTry(env, { fp: known ? `${fp}|here` : fp, net: known ? null : net, now, room: person ? PEOPLE : 1 });
  if (!tries.ok) throw tryError(tries);

  // The second lock, before PESU is asked anything: a stranger's password is never even tried on an account with a PIN.
  let door;
  try { door = await doorFor(env, acc, { here, pin, wait, forgot, abroad, strict: isOwnerId(env, acc?.id), now }); }
  catch (e) {
    if (!(e instanceof Shut)) { await tries.undo(); throw e; }
    if (e.code !== "pin_wrong") { await tries.spare(); if (net && !(await takeTry(env, `${net}|asks`, ASKS_DAY, DAY, now).first())) throw tryError({ day: true }); }
    throw new AppError(e.code, e.message, e.status);
  }
  const everyone = door.sure ? null : abroad ? ABROAD_KEY : ALL_KEY;
  if (everyone) {
    // The owner's switch: nobody new for now. A signed-in browser and the right PIN still work.
    if (flags.includes("door_shut")) { await tries.undo(); throw new AppError("shut", "New sign-ins are paused for a while to keep accounts safe. If you're already signed in somewhere, nothing changes.", 503); }
    if (!(await takeTry(env, everyone, abroad ? ABROAD_MAX : ALL_MAX, 15 * MIN, now).first())) { await tries.undo(); await tellOwner(env, "signin_paused", { fetchImpl, now, gap: 15 * MIN }); throw new AppError("rate", PAUSED, 429); }
  }
  const allBack = () => (everyone ? giveBack(env, everyone).run() : null);

  const m = new PesuMobile({ fetchImpl, clock: () => now });
  let prof;
  try { prof = (await m.login(srn, password)).profile; }
  catch (e) {
    if (e.code === "auth") throw new AppError("auth", "PESU Academy didn't accept that SRN or password.", 401); // the try stays counted
    await tries.undo(); await allBack();
    throw new AppError(e.code || "pesu", e.message || "Couldn't reach PESU Academy.", 502);
  }
  await tries.right(); await allBack();
  if (door.how === "ask") { // nothing is opened or saved yet: this browser may come in a day from now
    try { return { userId: acc.id, wait: await askToWait(env, acc.id, what, now) }; } catch (e) { throw e instanceof Shut ? new AppError(e.code, e.message, e.status) : e; }
  }

  // An account from before SRNs were fingerprinted still has it plain: converted first (vault.js), then found as usual.
  let existing = await one(env, "SELECT * FROM users WHERE srn IN (?, ?)", fp, srn);
  if (existing && !existing.sealed) {
    await env.DB.batch(await secureUserWrites(env, existing, await one(env, "SELECT json, updated FROM user_data WHERE user_id = ?", existing.id)));
    existing = await one(env, "SELECT * FROM users WHERE id = ?", existing.id);
  }
  const branch = String(prof.branch || "").replace(/^Branch:/, "") || null;
  // Not open to them yet: nothing is saved (no account, no marks). Their current semester is the newest in PESU's list.
  // An invite link lets them in anyway; it takes one of the link's places, and only when it's needed.
  let listed = null, came = null; // PESU's semester list, asked for once
  if (!isOwnerId(env, existing?.id) && !existing?.early) {
    let semNo = null;
    try { listed = await m.dispatch(18, 1, { menuId: MENU.semesters }); semNo = semOf(rowsOf(listed).filter((s) => s.batchClassId != null).sort((a, b) => (b.batchClassOrder || 0) - (a.batchClassOrder || 0))[0]?.className); }
    catch (e) { /* unknown: decided at their first check */ }
    const open = eligible(branch, semNo);
    if (invite && (!open || semNo == null)) came = await claimInvite(env, invite, now);
    // How many of which department were turned away (no one's name or SRN): PESU may call a B.Tech department something we don't know.
    if (!open && !came) await run(env, "INSERT INTO meta (k, v) VALUES (?, '1') ON CONFLICT(k) DO UPDATE SET v = CAST(v AS INTEGER) + 1", `refused:${semNo || "?"}:${String(branch || "?").slice(0, 40)}`);
    if (!open && !came) throw new AppError("closed", invite ? INVITE_OVER : NOT_YET, 403);
  }
  const id = existing ? existing.id : randomToken(12);
  const sess = m.session();
  const sessionExp = jwtExpiry(sess.refreshToken) || now + 30 * DAY;
  // Held (sync_lock) while their first check runs right here, so the background checker doesn't read them a second time.
  await run(env, `INSERT INTO users (id, srn, campus, name, branch, section, created, last_seen, session_enc, session_exp, share, status, next_check, reminded, sealed, sync_lock, early)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ok', 0, 0, 1, ?, ?)
    ON CONFLICT(srn) DO UPDATE SET campus = excluded.campus, name = excluded.name, branch = excluded.branch, section = excluded.section, last_seen = excluded.last_seen,
      session_enc = excluded.session_enc, session_exp = excluded.session_exp, share = excluded.share, status = 'ok', reminded = 0, last_error = NULL, sync_lock = excluded.sync_lock, early = COALESCE(excluded.early, users.early)`,
    id, fp, campusDigit(srn), await lock(env, prof.name || null, AAD.name(id)), branch, prof.sectionName || null, now, now, await seal(env.MASTER_KEY, sess, id), sessionExp, share ? 1 : 0, now + 2 * MIN, came);

  const user = await one(env, "SELECT * FROM users WHERE id = ?", id);
  const sync = await syncUser(env, user, { fetchImpl, now, mobile: m, full: true, listed });
  await noteAsked(env, "signin", m.requests, now);
  const token = randomToken();
  // Signing in again in the same browser replaces its old sign-in, and keeps how and when it first came in.
  await env.DB.batch([
    env.DB.prepare("INSERT INTO app_sessions (token_hash, user_id, created, expires, how, what) VALUES (?, ?, ?, ?, ?, ?)").bind(await sha256(token), id, door.known ? here.s_at : now, now + 90 * DAY, door.how ?? null, what),
    ...(door.known ? [env.DB.prepare("DELETE FROM app_sessions WHERE token_hash = ?").bind(here.s_key)] : []),
    ...(door.wait ? [env.DB.prepare("DELETE FROM signin_waits WHERE user_id = ?").bind(id)] : [])]);
  return { token, userId: id, sync, srn, again: Boolean(existing) && !door.known };
}


// ─── charts-password ───
// The only use of a saved password: students who turned on class charts, at most once every 12 hours
/* ---------- class charts (and website-only marks) via students who unlocked them ---------- */
// One student per run, and each stored password is used at most once every 12 hours.
// The same website visit reads their running semester's Results page, for marks the mobile API leaves out (CIE Spark).
export async function chartJob(env, { fetchImpl = globalThis.fetch, now = Date.now(), budget = LIMITS.chartsPerRun } = {}) {
  const u = await one(env, "UPDATE users SET chart_last = ? WHERE id = (SELECT id FROM users WHERE pw_enc IS NOT NULL AND status != 'expired' AND COALESCE(chart_last, 0) <= ? ORDER BY COALESCE(chart_last, 0) LIMIT 1) RETURNING id, srn, pw_enc, chart_keys", now, now - 12 * 3600e3);
  if (!u) return { fetched: 0 };
  const keys = await chartKeysOf(env, u);
  const data = await loadData(env, u.id);
  const running = (data?.sems || []).some((s) => !s.final);
  const have = new Map((await all(env, "SELECT key, fetched, json FROM charts WHERE key IN (SELECT value FROM json_each(?))", JSON.stringify(keys.map((k) => k.key)))).map((r) => [r.key, r]));
  const mine = keys.filter((k) => !have.has(k.key) || (!k.final && now - have.get(k.key).fetched > 11 * 3600e3)).sort((a, b) => have.has(a.key) - have.has(b.key));
  // A classmate's visit read the same charts, and this student's own page was read today: nothing to sign in for.
  if (!mine.length && (!running || now - Math.max(0, ...Object.values(data?.web || {}).map((w) => w.at || 0)) < 20 * 3600e3)) return { fetched: 0 };
  const web = new PesuWeb({ fetchImpl });
  try {
    const cred = await openPassword(env, u);
    if (!cred || !cred.srn) throw Object.assign(new Error("unlock unreadable"), { code: "auth" });
    await web.login(cred.srn, cred.pw);
  }
  catch (e) {
    // Refused twice, on visits half a day apart: the password changed, so it's deleted and they're told. Once can be PESU
    // having a bad moment (it shows its sign-in page then too).
    if (e.code === "auth") {
      const d = (await loadData(env, u.id)) || { sems: [], news: [] };
      if (!d.pwFail) { d.pwFail = now; await (await putData(env, u.id, d, now)).run(); }
      else {
        delete d.pwFail;
        d.news = [{ sem: null, text: "Class charts unlock stopped because your PESU password changed. Unlock again in You.", at: now, kind: "reminder" }, ...(d.news || [])];
        await env.DB.batch([env.DB.prepare("UPDATE users SET pw_enc = NULL WHERE id = ?").bind(u.id), await putData(env, u.id, d, now)]);
      }
    }
    await noteAsked(env, "charts", web.requests, now);
    return { fetched: 0, error: e.code };
  }
  if (data?.pwFail) { const d = await loadData(env, u.id); if (d) { delete d.pwFail; await (await putData(env, u.id, d, now)).run(); } }
  let marks;
  if (running) { try { marks = await webMarks(env, web, u.id, now); } catch (e) { marks = { error: e.code || "error" }; } }
  const got = [];
  let error;
  for (const k of mine.slice(0, budget)) {
    try { const ch = parseChart(await web.isaChart({ subjectId: k.sid, bcid: k.bc, master: k.master, score: k.score, max: k.max })); if (ch) got.push({ key: k.key, json: JSON.stringify(ch), students: ch.total }); }
    catch (e) { error = e.code || "error"; break; } // keep what we have
  }
  if (got.length) await run(env, "INSERT INTO charts (key, json, students, fetched) SELECT json_extract(value,'$.key'), json_extract(value,'$.json'), json_extract(value,'$.students'), ? FROM json_each(?) WHERE 1 ON CONFLICT(key) DO UPDATE SET json = excluded.json, students = excluded.students, fetched = excluded.fetched", now, JSON.stringify(got));
  const moved = await chartsMoved(env, have, got, mine);
  await noteAsked(env, "charts", web.requests, now);
  return { fetched: got.length, error, marks, moved };
}

