// Parts of Predctr's src/app.js, copied word for word by scripts/publish-privacy.mjs (commit 8532b42).
// The rest of this file (marks alerts, rankings, scheduling, predictions and the screens' data) isn't published.

// ─── session ───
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

// ─── delete-boards ───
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

// ─── login ───
// The sign-in request: SRN and password go straight to signIn (src/users.js)
  if (path === "/api/login" && method === "POST") {
    const b = await body(req);
    try {
      const r = await signIn(env, b.srn, b.password, { now, share: b.share !== false, invite: typeof b.invite === "string" ? b.invite.slice(0, 40) : null, ip: req.headers.get("CF-Connecting-IP") });
      const u = await env.DB.prepare("SELECT * FROM users WHERE id = ?").bind(r.userId).first();
      return withCookie(json(await me(env, u, Date.now(), { srn: r.srn })), r.token, 90 * 86400);
    } catch (e) {
      if (e instanceof AppError) return fail(e.code, e.message, e.status);
      return fail("error", "Something went wrong signing you in. Try again.", 500);
    }
  }

// ─── unlock ───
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

// ─── study-password ───
// Study: the class-charts password if it was unlocked, else the one typed now, used once and never stored
  if (path.startsWith("/api/mat/") && method === "POST") {
    if (!(await matAllowed(env, u))) return fail("premium", "Study isn't open to you yet.", 403);
    if (await matSlowed(env, u)) return fail("slow", "Going a bit fast for PESU. Wait a minute and carry on.", 429);
    const b = await body(req);
    const pesuFail = (e) => e && e.code === "expired" ? fail("mat_expired", e.message, 409) : e && e.code === "input" ? fail("input", e.message, 400) : fail("pesu", "Couldn't reach PESU Academy. Try again.", 502);
    try {
      if (path === "/api/mat/start") {
        // The class-charts password if they unlocked it; else the one typed now, checked like sign-in and never stored.
        let cred = await openPassword(env, u).catch(() => null);
        if (!cred || !cred.srn) {
          const srn = String(b.srn || "").trim().toUpperCase();
          if (!b.password || String(b.password).length > 200) return fail("need_password", "Enter your PESU password to open your course files.", 400);
          if (!/^PES[0-9A-Z]{6,16}$/.test(srn) || (await srnKey(env, srn)) !== u.srn && srn !== u.srn) return fail("srn", "Enter the SRN you signed in with.", 400);
          if (await tooManyFails(env, u.srn, 5, now)) return fail("rate", "Too many tries. Wait 15 minutes and try again.", 429);
          cred = { srn, pw: String(b.password) };
        }
        try { const r = await startMaterials(env, u, cred, now); await noteAsked(env, "study", r.requests, now); return json(r); }
        catch (e) {
          if (e.code !== "auth") throw e;
          if (b.password) await noteFail(env, u.srn, now);
          return fail(b.password ? "auth" : "need_password", b.password ? "PESU Academy didn't accept that password." : "Your saved PESU password stopped working. Enter it again.", b.password ? 401 : 400);
        }
      }

// ─── study-download ───
// Study: a file is handed to the student who asked and kept nowhere
      if (path === "/api/mat/file") {
        let f = await fileOf(env, u, b.key, b.ref, now); const lane = Number.isInteger(b.lane) && b.lane >= 0 ? b.lane % 64 : null;
        if (b.pdf === true && b.early === true && !(f.size > DECK_MAX)) return new Response( // a bigger one is never converted: it goes straight through below, not kept in memory
          asPdfEarly(env, f, lane), { headers: { "Content-Type": "application/octet-stream", "X-Early": "1", "Cache-Control": "no-store", ...SECURE } });
        if (b.pdf === true) f = await asPdf(env, f, lane); // PowerPoint and Word files become PDFs on the way
        return new Response(f.body, { headers: { "Content-Type": f.type, ...(f.size ? { "Content-Length": String(f.size) } : {}), ...(f.made ? { "X-Made-From": f.made } : {}), "Cache-Control": "no-store", ...SECURE } });
      }

// ─── delete ───
// Sign out, and Delete my account: every row about the student, in every table
  if (path === "/api/logout" && method === "POST") {
    await env.DB.prepare("DELETE FROM app_sessions WHERE token_hash = ?").bind(await sha256(cookieOf(req))).run();
    return withCookie(json({ ok: true }), "", 0);
  }
  if (path === "/api/account" && method === "DELETE") {
    // Off the boards at once: their entry leaves every saved board, their standings and their tag reports go too.
    await dropFromBoards(env, u);
    // One batch: D1 runs it as a single transaction, so either every row goes or none does.
    await env.DB.batch(["DELETE FROM standings WHERE user_id = ?", "UPDATE meta SET v = json_set(v, '$.ids', json((SELECT json_group_array(value) FROM json_each(meta.v, '$.ids') WHERE value != ?))) WHERE k = 'mat' AND json_valid(v) AND json_type(v, '$.ids') = 'array'", "DELETE FROM tag_reports WHERE by = ?", "DELETE FROM push_subs WHERE user_id = ?", "DELETE FROM alert_queue WHERE user_id = ?", "DELETE FROM class_watch WHERE user_id = ?", "DELETE FROM app_sessions WHERE user_id = ?", "DELETE FROM user_data WHERE user_id = ?", "DELETE FROM feedback WHERE user_id = ?", "DELETE FROM wrapped_views WHERE user_id = ?", "DELETE FROM badges WHERE user_id = ?", "DELETE FROM widgets WHERE user_id = ?", "DELETE FROM widget_codes WHERE user_id = ?", "DELETE FROM login_attempts WHERE srn = (SELECT srn FROM users WHERE id = ?)", "DELETE FROM users WHERE id = ?"].map((sql) => env.DB.prepare(sql).bind(u.id)));
    return withCookie(json({ ok: true, deleted: true }), "", 0);
  }
