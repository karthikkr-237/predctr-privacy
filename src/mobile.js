// PESU Academy mobile API client — the current flow the official app uses (verified against
// pesu-dev/oauth2's maintained client, Oct 2026):
//   POST /MAcademy/mobile/mobilelogin/auth      multipart {userName, password, j_appId, instId}
//        -> JSON {mobileJsonObject:{login:"SUCCESS", userId, loginId, ...}, accessToken, refreshToken, accessTokenExpiryMinutes}
//   POST /MAcademy/mobile/mobilelogin/refresh   JSON {refreshToken} -> new accessToken (refresh token may come back empty; keep the old one)
//   POST /MAcademy/mobile/dispatcher            multipart {action, mode, menuId, ...}, Authorization: Bearer <accessToken>

export const MBASE = "https://www.pesuacademy.com/MAcademy";
const HEADERS = { "User-Agent": "okhttp/3.12.1", "X-Client-Type": "MOBILE", "Accept": "application/json" };
export const TOKEN_HEADER = "mobileAppAuthenticationToken";
export const MENU = { semesters: "11100", seats: "11100", courses: "11166", attendance: "11169", isa: "11171", results: "11162", profile: "11172" };

export class MobileError extends Error { constructor(code, message, extra) { super(message); this.code = code; Object.assign(this, extra || {}); } }

export class PesuMobile {
  constructor({ fetchImpl = globalThis.fetch, session = null, clock = () => Date.now() } = {}) {
    this.now = clock;
    this.f = (u, i) => fetchImpl(u, { ...i, signal: AbortSignal.timeout(20e3) }); // unbound: Workers rejects fetch called with a foreign `this`
    const s = session || {};
    this.accessToken = s.accessToken || null; this.token = s.token || null; this.refreshToken = s.refreshToken || null;
    this.expiresAt = s.expiresAt || 0; this.userId = s.userId || null;
    this.requests = 0; this.log = [];
  }
  session() { return { accessToken: this.accessToken, token: this.token, refreshToken: this.refreshToken, expiresAt: this.expiresAt, userId: this.userId }; }

  async _post(path, { form = null, json = null, auth = true } = {}) {
    const headers = { ...HEADERS };
    let body;
    if (form) { body = new FormData(); for (const [k, v] of Object.entries(form)) if (v !== undefined && v !== null) body.append(k, String(v)); }
    if (json) { body = JSON.stringify(json); headers["Content-Type"] = "application/json"; }
    if (auth && this.accessToken) headers.Authorization = `Bearer ${this.accessToken}`;
    else if (auth && this.token) headers[TOKEN_HEADER] = this.token;
    this.requests++;
    let res;
    try { res = await this.f(`${MBASE}/${path}`, { method: "POST", headers, body }); }
    catch (e) { throw new MobileError("network", `Couldn't reach PESU Academy (${e.message || e}).`); }
    const text = await res.text();
    const hdrTok = res.headers.get(TOKEN_HEADER);
    this.log.push({ path, status: res.status, tokenHeader: Boolean(hdrTok), bytes: text.length });
    return { status: res.status, text, json: tryJson(text), hdrTok };
  }

  async login(srn, password) {
    const r = await this._post("mobile/mobilelogin/auth", { auth: false, form: { userName: srn, password, j_appId: "YES", instId: "1,6,7,14" } });
    if (r.status >= 500) throw new MobileError("down", `PESU Academy returned ${r.status}.`);
    const mo = r.json && r.json.mobileJsonObject;
    if (r.status !== 200 || !mo || mo.login !== "SUCCESS") {
      throw new MobileError("auth", (mo && mo.errorMessage) || "PESU Academy didn't accept that SRN or password.", { status: r.status, keys: r.json ? Object.keys(r.json) : null });
    }
    this.token = r.hdrTok || this.token;
    this.accessToken = r.json.accessToken || mo.accessToken || null;
    this.refreshToken = typeof r.json.refreshToken === "string" && r.json.refreshToken ? r.json.refreshToken : null;
    this.expiresAt = this.now() + (r.json.accessTokenExpiryMinutes > 0 ? r.json.accessTokenExpiryMinutes : 30) * 60e3;
    this.userId = mo.userId != null ? String(mo.userId) : null;
    if (!this.accessToken) throw new MobileError("layout", "PESU Academy signed you in but sent no access token.");
    return { profile: mo, accessTokenExpiryMinutes: r.json.accessTokenExpiryMinutes, topKeys: Object.keys(r.json) };
  }

  async refresh() {
    if (!this.refreshToken) throw new MobileError("expired", "No refresh token saved.");
    const r = await this._post("mobile/mobilelogin/refresh", { auth: false, json: { refreshToken: this.refreshToken } });
    if (r.status === 429) throw slowDown(r.status);
    const b = r.json || {};
    if (r.status !== 200 || typeof b.accessToken !== "string" || !b.accessToken) {
      // Only a clear answer is a refusal. Server errors, rate limits and web pages say nothing about the sign-in.
      const page = /^\s*</.test(r.text), answered = r.json !== null && typeof r.json === "object";
      const refused = r.status === 401 || r.status === 400 || (r.status === 403 && !page) || (r.status === 200 && answered);
      throw new MobileError(refused ? "expired" : "down", refused ? "PESU Academy refused to renew the sign-in." : `PESU Academy couldn't renew the sign-in (${r.status}).`, { status: r.status, renewing: true });
    }
    this.accessToken = b.accessToken;
    if (r.hdrTok) this.token = r.hdrTok;
    if (typeof b.refreshToken === "string" && b.refreshToken) this.refreshToken = b.refreshToken;
    this.expiresAt = this.now() + (b.accessTokenExpiryMinutes > 0 ? b.accessTokenExpiryMinutes : 30) * 60e3;
    return { accessTokenExpiryMinutes: b.accessTokenExpiryMinutes, newRefreshToken: Boolean(b.refreshToken), topKeys: Object.keys(b) };
  }

  // Renews the access token a minute before it lapses.
  async ensureFresh() { if (!this.accessToken || this.now() > this.expiresAt - 60e3) await this.refresh(); }

  async dispatch(action, mode, params = {}) {
    await this.ensureFresh();
    let r = await this._post("mobile/dispatcher", { form: { action, mode, ...params, randomNum: Math.random() } });
    if (r.status === 429) throw slowDown(r.status);
    if (r.status === 401 || r.status === 403 || (r.json && r.json.mobileAppTokenError === "ERROR")) {
      await this.refresh(); // one retry with a fresh access token
      r = await this._post("mobile/dispatcher", { form: { action, mode, ...params, randomNum: Math.random() } });
      // A web page saying no to a sign-in that was just renewed is PESU turning everyone away, not this sign-in ending.
      if (r.status === 429 || (r.status === 403 && /^\s*</.test(r.text))) throw slowDown(r.status);
      if (r.status === 401 || r.status === 403) throw new MobileError("expired", "PESU Academy ended the session.", { status: r.status });
    }
    if (r.status >= 500) throw new MobileError("down", `PESU Academy returned ${r.status}.`);
    if (r.json === null) {
      const t = r.text.trim();
      if (!t) return null;
      if (/<title>\s*error\s*<\/title>/i.test(t)) throw new MobileError("unsupported", "PESU Academy has no data for that request.");
      if (/^</.test(t) && /j_username|j_password|log\s*in|sign\s*in/i.test(t)) throw new MobileError("expired", "PESU Academy sent a sign-in page.", { status: r.status });
      if (/^</.test(t) || r.status >= 400) throw new MobileError("down", "PESU Academy sent a page instead of an answer.", { status: r.status });
      return t;
    }
    const o = r.json;
    if (o && typeof o === "object" && !Array.isArray(o) && typeof o.message === "string" && Object.keys(o).every((k) => ["status", "message", "errorCode", "timestamp"].includes(k))) {
      throw new MobileError("request", o.message);
    }
    return o;
  }
}

// PESU asking for fewer requests, or turning everyone away. Never a reason to end anyone's sign-in: the checker backs off (runCron).
const slowDown = (status) => new MobileError("down", `PESU Academy asked us to slow down (${status}).`, { status, pushback: true });

// PESU nests JSON inside strings in places; unwrap up to two levels.
export function tryJson(t) {
  try { let v = JSON.parse(t); for (let i = 0; i < 2 && typeof v === "string" && /^[\[{]/.test(v.trim()); i++) v = JSON.parse(v); return v; } catch (e) { return null; }
}
export function jwtExpiry(tok) {
  try { const p = JSON.parse(atob(String(tok).split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))); return p.exp ? p.exp * 1000 : null; } catch (e) { return null; }
}
