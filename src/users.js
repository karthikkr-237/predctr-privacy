// Parts of Predctr's src/users.js, copied word for word by scripts/publish-privacy.mjs (commit 4c82207).
// The rest of this file (marks alerts, rankings, scheduling, predictions and the screens' data) isn't published.

// ─── signin ───
// Sign-in: the password goes to PESU Academy once and is not saved; wrong-password limits
/* ---------- sign-in ---------- */
// Wrong-password limits (rows in login_attempts): 5 per SRN, and IP_MAX per network (stops one person trying a
// password across many SRNs). Both are stored only as keyed fingerprints (vault.js), never the SRN or the address.
// Campus Wi-Fi shares one address, so the network limit is generous.
export const IP_MAX = 50;
export async function tooManyFails(env, key, max, now) {
  if (!key) return false;
  const att = await one(env, "SELECT fails, window_start FROM login_attempts WHERE srn = ?", key);
  return Boolean(att && att.fails >= max && now - att.window_start < 15 * MIN);
}
export async function noteFail(env, key, now) {
  if (!key) return;
  const cut = now - 15 * MIN; // a new 15-minute window starts after the old one ends
  await run(env, "INSERT INTO login_attempts (srn, fails, window_start) VALUES (?, 1, ?) ON CONFLICT(srn) DO UPDATE SET fails = CASE WHEN window_start <= ? THEN 1 ELSE fails + 1 END, window_start = CASE WHEN window_start <= ? THEN ? ELSE window_start END", key, now, cut, cut, now);
}

export async function signIn(env, srn, password, { fetchImpl = globalThis.fetch, now = Date.now(), share = true, ip = null, invite = null } = {}) {
  srn = String(srn || "").trim().toUpperCase();
  if (!/^PES[0-9A-Z]{6,16}$/.test(srn) || !password || String(password).length > 200) throw new AppError("input", "Enter your SRN and password.");
  // The SRN is used as typed only to sign in to PESU; the database knows the account by its fingerprint.
  const fp = await srnKey(env, srn), net = await netKey(env, ip);
  if (await tooManyFails(env, fp, 5, now) || await tooManyFails(env, net, IP_MAX, now)) throw new AppError("rate", "Too many tries. Wait 15 minutes and try again.", 429);

  const m = new PesuMobile({ fetchImpl, clock: () => now });
  let prof;
  try { prof = (await m.login(srn, password)).profile; }
  catch (e) {
    if (e.code === "auth") {
      await noteFail(env, fp, now);
      await noteFail(env, net, now);
      throw new AppError("auth", "PESU Academy didn't accept that SRN or password.", 401);
    }
    throw new AppError(e.code || "pesu", e.message || "Couldn't reach PESU Academy.", 502);
  }
  await run(env, "DELETE FROM login_attempts WHERE srn = ?", fp);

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
  await run(env, "INSERT INTO app_sessions (token_hash, user_id, created, expires) VALUES (?, ?, ?, ?)", await sha256(token), id, now, now + 90 * DAY);
  return { token, userId: id, sync, srn };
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

