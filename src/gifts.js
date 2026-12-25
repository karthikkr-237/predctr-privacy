// Parts of Predctr's src/gifts.js, copied word for word by scripts/publish-privacy.mjs (commit 3e0eb81).
// The rest of this file (marks alerts, rankings, scheduling, predictions and the screens' data) isn't published.

// ─── gift-find ───
// The owner looking for a supporter's account by name or SRN: what's opened, and what comes back
export async function findAccounts(env, typed) {
  typed = String(typed || "").trim().slice(0, 80);
  const srn = typed.toUpperCase().replace(/\s/g, "");
  if (SRN.test(srn)) {
    const u = await env.DB.prepare("SELECT id, branch, section, sem_no, campus FROM users WHERE srn IN (?, ?)").bind(await srnKey(env, srn), srn).first();
    return u ? { found: [{ ...seatOf(u), how: "srn" }] } : { found: [] };
  }
  if (!parts(typed).some((w) => w.length > 2)) return { error: "Type their name as PESU has it, or their SRN." };
  const found = [];
  for (const u of await all(env, "SELECT id, name, branch, section, sem_no, campus FROM users WHERE name IS NOT NULL")) {
    const how = nameMatch(typed, await open(env, u.name, AAD.name(u.id)).catch(() => null));
    if (how) found.push({ ...seatOf(u), how });
  }
  found.sort((x, y) => (y.how === "same") - (x.how === "same"));
  return found.length > 8 ? { error: `${found.length} students fit that. Type the full name, or their SRN.` } : { found };
}
