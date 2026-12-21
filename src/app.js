// Parts of Predctr's src/app.js, copied word for word by scripts/publish-privacy.mjs (commit 274ee3f).
// The rest of this file (marks alerts, rankings, scheduling, predictions and the screens' data) isn't published.

// ─── session · lines 22–34 of src/app.js ───
// Your sign-in on this device: a random token in an HttpOnly cookie; only its SHA-256 is stored
const cookieOf = (req) => {
  const c = req.headers.get("Cookie") || "", m = /(?:^|;\s*)__Host-predctr=([^;]+)/.exec(c) || /(?:^|;\s*)predctr=([^;]+)/.exec(c);
  return m && /^[A-Za-z0-9_-]{20,64}$/.test(m[1]) ? m[1] : null;
};
const setCookie = (token, maxAge) => [`${COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`, `${OLD_COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`];
const withCookie = (res, token, maxAge) => { for (const c of setCookie(token, maxAge)) res.headers.append("Set-Cookie", c); return res; };

async function currentUser(env, req, now) {
  const tok = cookieOf(req);
  if (!tok) return null;
  const row = await env.DB.prepare("SELECT u.* FROM app_sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires > ?").bind(await sha256(tok), now).first();
  return row || null;
}

// ─── delete-boards · lines 122–139 of src/app.js ───
// Delete my account, continued: the student leaves every saved leaderboard at once
// Writes one student's Top 10 look into their department's cached boards (one row read and written per cached
// semester), so a change shows at once without gathering the whole department again.
// A deleted account leaves every saved board straight away (not when the 30-minute copy is next rebuilt), and reports
// about their tag go with it.
// Boards are sealed, so every saved one is opened to look (a few dozen rows); one that can't be opened is dropped.
async function dropFromBoards(env, u) {
  const rows = (await env.DB.prepare("SELECT grp, sem, json FROM rank_cache").all()).results || [], writes = [];
  for (const c of rows) {
    let data = await openBoard(env, c.grp, c.sem, c.json);
    if (!data) { writes.push(env.DB.prepare("DELETE FROM rank_cache WHERE grp = ? AND sem = ?").bind(c.grp, c.sem)); continue; }
    let changed = false;
    if (Array.isArray(data)) { const kept = data.filter((r) => r[0] !== u.id); changed = kept.length !== data.length; data = kept; }
    else if (data && data[u.id]) { delete data[u.id]; changed = true; }
    if (changed) writes.push(env.DB.prepare("UPDATE rank_cache SET json = ? WHERE grp = ? AND sem = ?").bind(await lockBoard(env, c.grp, c.sem, data), c.grp, c.sem));
  }
  if (u.lb_key) writes.push(env.DB.prepare("DELETE FROM tag_reports WHERE key = ?").bind(`${u.lb_dept}|${u.lb_key}`));
  if (writes.length) await env.DB.batch(writes);
}

// ─── login · lines 175–185 of src/app.js ───
// The sign-in request: SRN and password go straight to signIn (src/users.js)
  if (path === "/api/login" && method === "POST") {
    const b = await body(req);
    try {
      const r = await signIn(env, b.srn, b.password, { now, share: b.share !== false, ip: req.headers.get("CF-Connecting-IP") });
      const u = await env.DB.prepare("SELECT * FROM users WHERE id = ?").bind(r.userId).first();
      return withCookie(json(await me(env, u, Date.now(), { srn: r.srn })), r.token, 90 * 86400);
    } catch (e) {
      if (e instanceof AppError) return fail(e.code, e.message, e.status);
      return fail("error", "Something went wrong signing you in. Try again.", 500);
    }
  }

// ─── unlock · lines 299–318 of src/app.js ───
// Class charts: turning it on saves the password sealed; turning it off deletes it
  if (path === "/api/unlock" && method === "POST") {
    const b = await body(req), srn = String(b.srn || "").trim().toUpperCase();
    if (!b.password || String(b.password).length > 200) return fail("input", "Enter your PESU password.", 400);
    // The database doesn't know the SRN, so the student types it; it must be the one they signed in with.
    if (!/^PES[0-9A-Z]{6,16}$/.test(srn) || (await srnKey(env, srn)) !== u.srn && srn !== u.srn) return fail("srn", "Enter the SRN you signed in with.", 400);
    // Same wrong-password limit as sign-in (5 per SRN per 15 minutes), so this box can't be used to guess either.
    if (await tooManyFails(env, u.srn, 5, now)) return fail("rate", "Too many tries. Wait 15 minutes and try again.", 429);
    try { await new PesuWeb().login(srn, b.password); }
    catch (e) {
      if (e.code !== "auth") return fail("pesu", "Couldn't reach PESU Academy. Try again.", 502);
      await noteFail(env, u.srn, now);
      return fail("auth", "PESU Academy didn't accept that password.", 401);
    }
    await env.DB.prepare("UPDATE users SET pw_enc = ?, chart_last = NULL WHERE id = ?").bind(await lockPassword(env, u.id, srn, b.password), u.id).run();
    return json({ ok: true, unlocked: true });
  }
  if (path === "/api/unlock" && method === "DELETE") {
    await env.DB.prepare("UPDATE users SET pw_enc = NULL WHERE id = ?").bind(u.id).run();
    return json({ ok: true, unlocked: false });
  }

// ─── delete · lines 568–579 of src/app.js ───
// Sign out, and Delete my account: every row about the student, in every table
  if (path === "/api/logout" && method === "POST") {
    await env.DB.prepare("DELETE FROM app_sessions WHERE token_hash = ?").bind(await sha256(cookieOf(req))).run();
    return withCookie(json({ ok: true }), "", 0);
  }
  if (path === "/api/account" && method === "DELETE") {
    // Off the boards at once: their entry leaves every saved board, their standings and their tag reports go too.
    await dropFromBoards(env, u);
    for (const sql of ["DELETE FROM standings WHERE user_id = ?", "DELETE FROM tag_reports WHERE by = ?", "DELETE FROM push_subs WHERE user_id = ?", "DELETE FROM alert_queue WHERE user_id = ?","DELETE FROM app_sessions WHERE user_id = ?", "DELETE FROM user_data WHERE user_id = ?", "DELETE FROM feedback WHERE user_id = ?", "DELETE FROM wrapped_views WHERE user_id = ?", "DELETE FROM badges WHERE user_id = ?", "DELETE FROM login_attempts WHERE srn = (SELECT srn FROM users WHERE id = ?)", "DELETE FROM users WHERE id = ?"]) {
      await env.DB.prepare(sql).bind(u.id).run();
    }
    return withCookie(json({ ok: true, deleted: true }), "", 0);
  }
