// What Predctr's database may hold in readable form, and the locks on everything else.
//
// A copy of the database on its own names nobody and shows no one's marks:
//  - SRN: only a keyed fingerprint (users.srn = "h1.…"); sign-in finds the account by fingerprinting what was typed.
//    The campus digit (PES1 / PES2) is kept on its own (users.campus) for RR / EC boards.
//  - Sealed with MASTER_KEY (AES-256-GCM, "v1.…"), each bound to its owner and field so it can't be moved to another row:
//    users.name, nick, email, lb_first (the first name a student shows on the Top 10), chart_keys (their ISA scores),
//    pw_enc (the password and SRN of students who unlocked class charts), session_enc; user_data.json (marks,
//    attendance, news); feedback.text and reply; gifts.note; rank_cache.json (department boards); meta admin_cache.
//  - Left readable because SQL has to sort or match on them, and they name nobody without the above: random account
//    ids, branch, semester, section, PESU's class and section ids, Top 10 tags (public pseudonyms), and standings
//    (per-course numbers under the random id, for ranking).
// MASTER_KEY lives only in the Worker's secrets, never in the database.
//
// Rows written before this existed are plain; every reader below accepts both, and secureJob (cron) converts old rows.
import { isLook } from "../web/board.js";
import { seal, unseal, openField, srnFingerprint, isSrnFingerprint, isSealed, fingerprint } from "./crypto.js";
import { presentItems } from "./seen.js";

export const lock = (env, value, aad) => (value == null ? null : seal(env.MASTER_KEY, value, aad));
export const open = (env, value, aad) => openField(env.MASTER_KEY, value, aad);
export const srnKey = (env, srn) => srnFingerprint(env.MASTER_KEY, srn);
// Wrong-password counts per network: a keyed fingerprint of the address, so the stored key can't be turned back into one.
export const netKey = async (env, ip) => (ip ? "ip2:" + (await fingerprint(env.MASTER_KEY, "ip v1", ip)).slice(0, 22) : null);
// PES1… = RR, PES2… = EC: the 4th character of an SRN.
export const campusDigit = (srn) => (/^PES[12]/i.test(String(srn || "")) ? String(srn).charAt(3) : null);

export const AAD = {
  name: (id) => `${id}:name`, first: (id) => `${id}:first`, nick: (id) => `${id}:nick`, email: (id) => `${id}:email`,
  keys: (id) => `${id}:keys`, data: (id) => `${id}:data`, pw: (id) => `${id}:pw`, look: (id) => `${id}:look`, fb: (id) => `${id}:fb`, reply: (id) => `${id}:fbreply`, gift: (id) => `${id}:gift`,
  board: (grp, sem) => `rc:${grp}|${sem}`, meta: (k) => `meta:${k}`,
};

// One student's personal fields, opened. Missing or unreadable fields come back null.
export async function identity(env, u) {
  const [name, first, nick, email] = await Promise.all([
    open(env, u.name, AAD.name(u.id)), open(env, u.lb_first, AAD.first(u.id)), open(env, u.nick, AAD.nick(u.id)), open(env, u.email, AAD.email(u.id)),
  ]);
  return { name, first, nick, email };
}
// The character a student designed (web/board.js lookOf), or null.
export async function savedLook(env, u) { const v = u.look ? await open(env, u.look, AAD.look(u.id)) : null; return isLook(v) ? v : null; }
export async function chartKeysOf(env, u) {
  const v = await open(env, u.chart_keys, AAD.keys(u.id));
  if (v == null) return [];
  if (Array.isArray(v)) return v;
  try { return JSON.parse(v) || []; } catch (e) { return []; }
}
export const lockKeys = (env, id, keys) => lock(env, keys, AAD.keys(id));

// A student's saved PESU data (user_data.json): sealed, or plain JSON from before.
export async function openData(env, id, json) {
  if (json == null) return null;
  if (!isSealed(json)) { try { return JSON.parse(json); } catch (e) { return null; } }
  try { return await unseal(env.MASTER_KEY, json, AAD.data(id)); } catch (e) { console.error("data unreadable", id); return null; }
}
export const lockData = (env, id, data) => seal(env.MASTER_KEY, data, AAD.data(id));

// The class-charts unlock: { srn, pw }. Older rows sealed only the password; their SRN was still in users.srn then.
export async function openPassword(env, u) {
  if (!u.pw_enc) return null;
  const v = await unseal(env.MASTER_KEY, u.pw_enc, AAD.pw(u.id));
  if (typeof v === "string") return { srn: isSrnFingerprint(u.srn) ? null : u.srn, pw: v };
  return v && v.s && v.p ? { srn: v.s, pw: v.p } : null;
}
export const lockPassword = (env, id, srn, pw) => seal(env.MASTER_KEY, { s: String(srn).trim().toUpperCase(), p: pw }, AAD.pw(id));

// A board kept in rank_cache, and meta values that hold personal data (the owner's dashboard copy).
export async function openBoard(env, grp, sem, json) {
  if (json == null) return null;
  if (!isSealed(json)) return null; // a plain board from before: treated as missing, so it's gathered again (and sealed)
  try { return await unseal(env.MASTER_KEY, json, AAD.board(grp, sem)); } catch (e) { return null; }
}
export const lockBoard = (env, grp, sem, value) => seal(env.MASTER_KEY, value, AAD.board(grp, sem));

/* ---------- converting rows written before encryption ---------- */
// One old student row: the SRN becomes its fingerprint (the campus digit is kept), the name, nick, email, Top 10 first
// name and chart keys are sealed, a class-charts password is resealed together with the SRN, the saved data is sealed,
// and what their marks show is recorded for section alerts (seen.js) while it's still readable.
// Every field is changed only if it still holds the value read, so a student's own change meanwhile is never undone.
export async function secureUserWrites(env, u, dataRow) {
  const id = u.id, plainSrn = isSrnFingerprint(u.srn) ? null : u.srn;
  const fp = plainSrn ? await srnKey(env, plainSrn) : u.srn;
  const sealIf = async (v, aad) => (v == null || isSealed(v) ? v : lock(env, v, aad));
  const name = await sealIf(u.name, AAD.name(id)), first = await sealIf(u.lb_first, AAD.first(id)), nick = await sealIf(u.nick, AAD.nick(id));
  const email = await sealIf(u.email, AAD.email(id)), keys = u.chart_keys == null || isSealed(u.chart_keys) ? u.chart_keys : await lockKeys(env, id, (() => { try { return JSON.parse(u.chart_keys); } catch (e) { return []; } })());
  let pw = u.pw_enc;
  if (pw && plainSrn) { try { const old = await unseal(env.MASTER_KEY, pw, AAD.pw(id)); if (typeof old === "string") pw = await lockPassword(env, id, plainSrn, old); } catch (e) { pw = null; } }
  const same = (col) => `${col} = CASE WHEN ${col} IS ? THEN ? ELSE ${col} END`;
  // OR IGNORE: a row that would clash with another account (never seen, but possible) is skipped, not the whole batch.
  const writes = [env.DB.prepare(`UPDATE OR IGNORE users SET srn = ?, campus = COALESCE(campus, ?), ${same("name")}, ${same("lb_first")}, ${same("nick")}, ${same("email")},
      ${same("chart_keys")}, ${same("pw_enc")}, sealed = 1 WHERE id = ? AND srn = ?`)
    .bind(fp, campusDigit(plainSrn), u.name, name, u.lb_first, first, u.nick, nick, u.email, email, u.chart_keys, keys, u.pw_enc, pw, id, u.srn)];
  const data = dataRow ? await openData(env, id, dataRow.json) : null;
  if (data) {
    if (!isSealed(dataRow.json)) writes.push(env.DB.prepare("UPDATE user_data SET json = ? WHERE user_id = ? AND updated = ? AND json NOT LIKE 'v1.%'").bind(await lockData(env, id, data), id, dataRow.updated));
    if (u.grp && u.sec) {
      const keysSeen = presentItems(data.sems).map((k) => `${u.grp}|${u.sec}|${k}`);
      if (keysSeen.length) writes.push(env.DB.prepare("INSERT OR IGNORE INTO sec_seen (key) SELECT value FROM json_each(?)").bind(JSON.stringify(keysSeen)));
    }
  }
  return writes;
}

// Converts up to `limit` old rows per run (users with their data, then reports), and drops plain copies that are
// rebuilt anyway (boards, the dashboard copy, old wrong-password counters). Nothing left: three cheap reads.
export async function secureJob(env, { limit = 200 } = {}) {
  const users = (await env.DB.prepare(`SELECT u.*, d.json data_json, d.updated data_updated FROM users u LEFT JOIN user_data d ON d.user_id = u.id
    WHERE u.sealed = 0 LIMIT ?`).bind(limit).all()).results || [];
  const writes = [];
  for (const u of users) writes.push(...await secureUserWrites(env, u, { json: u.data_json, updated: u.data_updated }));
  // Saved data still plain on an already-converted account (written in the moments a deploy overlaps old code).
  if (!users.length) {
    const plain = (await env.DB.prepare("SELECT user_id, json, updated FROM user_data WHERE json NOT LIKE 'v1.%' LIMIT ?").bind(limit).all()).results || [];
    for (const d of plain) { const data = await openData(env, d.user_id, d.json); if (data) writes.push(env.DB.prepare("UPDATE user_data SET json = ? WHERE user_id = ? AND updated = ? AND json NOT LIKE 'v1.%'").bind(await lockData(env, d.user_id, data), d.user_id, d.updated)); }
    if (plain.length) users.push(...plain.map(() => null));
  }
  const fb = (await env.DB.prepare("SELECT id, user_id, text, reply FROM feedback WHERE text NOT LIKE 'v1.%' OR (reply IS NOT NULL AND reply NOT LIKE 'v1.%') LIMIT ?").bind(limit).all()).results || [];
  for (const f of fb) {
    const text = isSealed(f.text) ? f.text : await lock(env, f.text, AAD.fb(f.user_id));
    const reply = f.reply == null || isSealed(f.reply) ? f.reply : await lock(env, f.reply, AAD.reply(f.user_id));
    writes.push(env.DB.prepare("UPDATE feedback SET text = ?, reply = ? WHERE id = ? AND text IS ? AND reply IS ?").bind(text, reply, f.id, f.text, f.reply));
  }
  if (!users.length && !fb.length) {
    // Leftovers that never held anything worth converting: drop plain copies outright (each is rebuilt, sealed, on demand).
    const r = await env.DB.batch([
      env.DB.prepare("DELETE FROM rank_cache WHERE json NOT LIKE 'v1.%'"),
      env.DB.prepare("DELETE FROM meta WHERE k = 'admin_cache' AND v NOT LIKE 'v1.%'"),
      env.DB.prepare("DELETE FROM login_attempts WHERE srn NOT LIKE 'h1.%' AND srn NOT LIKE 'ip2:%'"),
    ]);
    return { users: 0, reports: 0, dropped: (r || []).reduce((a, x) => a + (x?.meta?.changes || 0), 0) };
  }
  // About 13 KB a sealed record: batches of 120 statements stay well inside D1's request size.
  for (let i = 0; i < writes.length; i += 120) await env.DB.batch(writes.slice(i, i + 120));
  return { users: users.length, reports: fb.length };
}
