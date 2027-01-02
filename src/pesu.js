// Minimal PESU Academy website client: cookie jar, CSRF, login, results, ISA class charts.
// Endpoints mirror what the Results page itself calls in the browser.

export const BASE = "https://www.pesuacademy.com/Academy";
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

export class PesuError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

const isLoginPage = (t) => /name=["']j_username["']/.test(t) && /j_password/.test(t);

// { sem, sgpa, grades: { course code: grade } } from that page; the page shows one semester. Read by its words, in order: a course
// code, its name, its grade. A course whose grade isn't a plain S to F (TAL: to be announced later) is left out.
export function parseProvisional(html) {
  const words = String(html || "").replace(/<!--[\s\S]*?-->/g, " ").replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, " ").replace(/<[^>]+>/g, "\n").replace(/&nbsp;/g, " ").split("\n").map((x) => x.trim()).filter(Boolean);
  const isCode = (w) => /^\.?U[A-Z]\d{2}[A-Z]{2,3}\d{3}[A-Z0-9]{0,4}$/.test(w), grades = {};
  const sem = words.map((w) => /^(\d)\s*Sem\b/i.exec(w)).find(Boolean), at = words.findIndex((w) => /^SGPA\b/i.test(w)), sg = at < 0 ? NaN : Number(words[at + 1]);
  words.forEach((w, i) => {
    if (!isCode(w)) return;
    for (const x of words.slice(i + 2, i + 5)) { if (isCode(x)) break; if (/^[SABCDEF]$/.test(x)) { grades[w.replace(/^\./, "")] = x; break; } }
  });
  return { sem: sem ? +sem[1] : null, sgpa: sg > 0 && sg <= 10 ? sg : null, grades };
}

export class PesuWeb {
  constructor({ fetchImpl = globalThis.fetch, session = null } = {}) {
    // Call fetch unbound: Workers throws "Illegal invocation" if fetch runs with `this` set to another object.
    this.f = (url, init) => fetchImpl(url, { ...init, signal: AbortSignal.timeout(20e3) });
    this.jar = new Map(Object.entries((session && session.cookies) || {}));
    this.csrf = (session && session.csrf) || null;
    this.requests = 0;
    this.dirty = false;
  }

  exportSession() { return { cookies: Object.fromEntries(this.jar), csrf: this.csrf, at: Date.now() }; }

  _store(res) {
    const list = typeof res.headers.getSetCookie === "function" ? res.headers.getSetCookie()
      : (res.headers.get("set-cookie") ? [res.headers.get("set-cookie")] : []);
    for (const sc of list) {
      const pair = sc.split(";")[0], i = pair.indexOf("=");
      if (i <= 0) continue;
      const k = pair.slice(0, i).trim(), v = pair.slice(i + 1).trim();
      if (!v || /max-age=0/i.test(sc)) this.jar.delete(k); else this.jar.set(k, v);
      this.dirty = true;
    }
  }

  async req(path, { method = "GET", form = null, ajax = false, follow = true } = {}) {
    let url = /^https?:/.test(path) ? path : `${BASE}/${path.replace(/^\//, "")}`;
    let body = form ? new URLSearchParams(form).toString() : undefined;
    for (let hop = 0; hop < 6; hop++) {
      this.requests++;
      const headers = { "User-Agent": UA, "Accept": "*/*", "Accept-Language": "en-US,en;q=0.8" };
      if (this.jar.size) headers.Cookie = [...this.jar].map(([k, v]) => `${k}=${v}`).join("; ");
      if (body !== undefined) headers["Content-Type"] = "application/x-www-form-urlencoded; charset=UTF-8";
      if (ajax) {
        headers["X-Requested-With"] = "XMLHttpRequest";
        headers["Referer"] = `${BASE}/s/studentProfilePESU`;
        if (this.csrf) headers["X-CSRF-Token"] = this.csrf;
      }
      let res;
      try { res = await this.f(url, { method, headers, body, redirect: "manual" }); }
      catch (e) { throw new PesuError("network", `Couldn't reach PESU Academy (${e.message || e}).`); }
      this._store(res);
      const loc = res.headers.get("location");
      if (follow && res.status >= 300 && res.status < 400 && loc) {
        url = new URL(loc, url).toString(); method = "GET"; body = undefined;
        // Only ever within PESU Academy: the sign-in cookies must never be sent to another site.
        if (new URL(url).origin !== new URL(BASE).origin) throw new PesuError("layout", "PESU Academy redirected to another site.");
        continue;
      }
      if (res.status >= 500) throw new PesuError("down", `PESU Academy returned ${res.status}.`);
      return { status: res.status, url, location: loc, text: await res.text() };
    }
    throw new PesuError("network", "PESU Academy redirected too many times.");
  }

  async login(srn, password) {
    if (!srn || !password) throw new PesuError("config", "Enter your SRN and password.");
    this.jar.clear(); this.csrf = null;
    const root = await this.req("");
    const pre = /name=["']_csrf["'][^>]*value=["']([^"']+)["']/.exec(root.text) || /value=["']([^"']+)["'][^>]*name=["']_csrf["']/.exec(root.text);
    if (!pre) throw new PesuError("layout", "The PESU Academy sign-in page changed (no CSRF token found).");
    const auth = await this.req("j_spring_security_check", { method: "POST", form: { j_username: srn, j_password: password, _csrf: pre[1] } });
    // After too many wrong passwords PESU blocks the account for a while, and then says no to the right one too.
    const no = /authfailed|error/i.test(auth.url) || isLoginPage(auth.text);
    if (no && /too many (incorrect|wrong|failed|invalid)[^<]{0,40}attempts/i.test(auth.text)) throw new PesuError("locked", "PESU has blocked sign-ins to your account for now, after too many wrong passwords. Wait 30 minutes, then try once more.");
    if (no) throw new PesuError("auth", "PESU Academy rejected the SRN or password.");
    const home = await this.req("s/studentProfilePESU");
    if (isLoginPage(home.text)) throw new PesuError("auth", "Signed in, but PESU Academy sent the sign-in page back.");
    const meta = /<meta\s+name=["']csrf-token["']\s+content=["']([^"']+)["']/.exec(home.text);
    this.csrf = meta ? meta[1] : pre[1];
    this.dirty = true;
    // Open the Results menu once, as the browser does, so later calls run in that context.
    await this.req("s/studentProfilePESUAdmin?menuId=652&url=studentProfilePESUAdmin&controllerMode=6402&actionType=5&id=0&selectedData=0", { ajax: true });
  }

  async semesterList() {
    const r = await this.req(`s/studentProfile/getEsaAndIsaResultSemBySRN?_=${Date.now()}`, { ajax: true });
    if (r.status === 401 || r.status === 403 || isLoginPage(r.text) || !/<option/i.test(r.text)) throw new PesuError("expired", "Session expired.");
    return r.text;
  }

  async semesterResults(semid) {
    const r = await this.req("s/studentProfilePESUAdmin", { method: "POST", ajax: true, form: { controllerMode: 6402, actionType: 9, semid, menuId: 652 } });
    if (isLoginPage(r.text) || r.status === 403) throw new PesuError("expired", "Session expired.");
    return r.text;
  }

  // The website's Provisional Results page: where ESA results come out first (2 Jan 2027), before PESU's app has them.
  async provisional() {
    const r = await this.req("s/studentProfilePESUAdmin", { method: "POST", ajax: true, form: { controllerMode: 6402, actionType: 53, menuId: 652 } });
    if (r.status === 401 || isLoginPage(r.text)) throw new PesuError("expired", "Session expired.");
    return parseProvisional(r.text);
  }

  async isaChart({ subjectId, bcid, master, score, max }) {
    const r = await this.req("s/studentProfilePESUAdmin", { method: "POST", ajax: true, form: {
      url: "studentProfilePESUAdmin", menuId: 652, controllerMode: 6402, actionType: 58,
      subjectId, Isamarks: score, Totalmarks: (+max).toFixed(1), BatchClassId: bcid, IsaMarkMasterId: master,
    } });
    if (isLoginPage(r.text)) throw new PesuError("expired", "Session expired.");
    return r.text;
  }
}
