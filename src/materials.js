// Parts of Predctr's src/materials.js, copied word for word by scripts/publish-privacy.mjs (commit 8532b42).
// The rest of this file (how Study finds files on PESU's pages) isn't published.

// ─── study-sealed ───
// Study's PESU sign-in and every file link go to the browser sealed, bound to the student, and lapse
export const MAT_TTL = 25 * 60e3; // 25 minutes
const keyAad = (id) => `${id}:mat`, refAad = (id) => `${id}:matref`;
export const sealKey = (env, id, web, now) => seal(env.MASTER_KEY, { c: Object.fromEntries(web.jar), x: web.csrf, e: now + MAT_TTL }, keyAad(id));
export async function openKey(env, id, key, now) {
  let v; try { v = await unseal(env.MASTER_KEY, String(key || ""), keyAad(id)); } catch (e) { v = null; }
  if (!v || !v.c || !(v.e > now)) throw new PesuError("expired", "Your course-files sign-in ended. Open them again.");
  return new PesuWeb({ session: { cookies: v.c, csrf: v.x } });
}
const sealRef = (env, id, path) => seal(env.MASTER_KEY, { p: path }, refAad(id));
async function openRef(env, id, ref) {
  try { const v = await unseal(env.MASTER_KEY, String(ref || ""), refAad(id)); if (v && typeof v.p === "string" && v.p.startsWith("/Academy/")) return v.p; } catch (e) { /* below */ }
  throw new PesuError("input", "That file link isn't valid any more.");
}

// ─── study-signin ───
// All that happens to the password: one sign-in to PESU. It isn't stored, logged or sent back
// Signs in to PESU's website and lists this semester's courses. `cred`: { srn, pw }.
export async function startMaterials(env, u, cred, now) {
  const web = new PesuWeb();
  await web.login(cred.srn, cred.pw);
  const sems = parseSemList(await web.semesterList());
  const cur = [...sems].sort((a, b) => (b.no || 0) - (a.no || 0))[0];
  if (!cur) throw new PesuError("layout", "PESU Academy listed no semesters.");
  const courses = await coursesOf(web, cur.semid);
  return { sem: cur.no || null, courses, key: await sealKey(env, u.id, web, now), requests: web.requests };
}

// ─── study-slides ───
// PowerPoint and Word files go to Predctr's own converter with nothing else: no name, SRN, id or course
// `lane`: which of the converter's machines to use, so a unit's decks spread out instead of queueing behind each other.
export async function asPdf(env, f, lane = null) {
  if (!env.CONVERT || f.size > DECK_MAX) return f;
  const deck = await new Response(f.body).arrayBuffer(), same = { ...f, body: deck, size: deck.byteLength };
  if (!isDeck(deck) || deck.byteLength > DECK_MAX) return same;
  try {
    const r = await env.CONVERT.fetch(`https://converter/convert${lane == null ? "" : `?lane=${lane}`}`, { method: "POST", body: deck, signal: AbortSignal.timeout(95e3) });
    if (r.ok) return { body: r.body, type: "application/pdf", made: "powerpoint", size: Number(r.headers.get("content-length") || 0) };
    await r.body?.cancel();
    console.error("convert", r.status);
  } catch (e) { console.error("convert", String(e.message || e).slice(0, 120)); }
  return same;
}
// The same, telling the phone the moment PESU has handed the file over: an empty line, then a line about the file, then the
// file. The phone asks PESU for the next one while this one is still being turned into a PDF, so PESU never has more than
// three to answer at once, and nobody waits for the converter in between.
export function asPdfEarly(env, f, lane) {
  const { readable, writable } = new TransformStream(), w = writable.getWriter(), line = (s) => w.write(new TextEncoder().encode(s + "\n"));
  (async () => {
    const deck = await new Response(f.body).arrayBuffer(); await line("");
    const out = await asPdf(env, { ...f, body: deck, size: deck.byteLength }, lane); await line(JSON.stringify({ made: out.made || null, size: out.size || 0 }));
    w.releaseLock(); await new Response(out.body).body.pipeTo(writable);
  })().catch((e) => { console.error("file", String(e?.message || e).slice(0, 120)); writable.abort(e).catch(() => w.abort(e).catch(() => {})); });
  return readable;
}

// ─── study-file ───
// A file goes from PESU straight to the student, and PESU's cookies only ever to PESU
// The file itself, passed straight through. Redirects are followed by hand: only to pesuacademy.com, and PESU's
// cookies go nowhere else. A sign-in page instead of a file means the sign-in ended.
export async function fileOf(env, u, key, ref, now, fetchImpl = globalThis.fetch) {
  const web = await openKey(env, u.id, key, now);
  let at = ORIGIN + (await openRef(env, u.id, ref)), res;
  for (let hop = 0; hop < 6; hop++) {
    const url = new URL(at);
    if (url.protocol !== "https:" || !pesuHost(url.hostname)) throw new PesuError("layout", "PESU sent the file from somewhere unexpected.");
    res = await fetchImpl(at, { headers: { "User-Agent": "Mozilla/5.0", Cookie: [...web.jar].map(([k, v]) => `${k}=${v}`).join("; "), Referer: `${ORIGIN}/Academy/s/studentProfilePESU` }, redirect: "manual", signal: AbortSignal.timeout(60e3) });
    const loc = res.headers.get("location");
    if (!(res.status >= 300 && res.status < 400 && loc)) break;
    at = new URL(loc, at).href;
  }
  if (!res || res.status !== 200) throw new PesuError(res && (res.status === 401 || res.status === 403) ? "expired" : "down", `PESU Academy returned ${res ? res.status : "nothing"} for that file.`);
  const size = Number(res.headers.get("content-length") || 0);
  if (size > MAX_BYTES) throw new PesuError("input", "That file is too big to fetch.");
  const type = res.headers.get("content-type") || "application/octet-stream";
  if (/text\/html/i.test(type)) {
    const t = await res.text();
    throw new PesuError(isLogin(t) ? "expired" : "layout", isLogin(t) ? "Your course-files sign-in ended. Open them again." : "PESU sent a page instead of the file.");
  }
  return { body: res.body, type, size };
}
