// Parts of Predctr's src/door.js, copied word for word by scripts/publish-privacy.mjs (commit 7299f7f).
// The rest of this file (when the PIN is asked for, and the limits around it) isn't published.

// ─── pin ───
// Your Predctr PIN: only a keyed fingerprint of it is stored, different for every account
const pinMark = (env, id, pin) => fingerprint(env.MASTER_KEY, "pin v1", `${id}|${pin}`);
// Choosing or changing the PIN: only from a sign-in that has a say.
export async function setPin(env, u, pin, now) {
  const bad = badPin(pin); if (bad) return { error: bad };
  const mark = await pinMark(env, u.id, pin);
  await env.DB.prepare("UPDATE users SET pin = ?, pin_at = ?, pin_by = ? WHERE id = ?").bind(mark, now, u.s_key, u.id).run();
  return { ok: true, changed: Boolean(u.pin) };
}
