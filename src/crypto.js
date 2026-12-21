// Encryption at rest (AES-256-GCM), random tokens, hashing, and VAPID signing for web push.
// Uses only WebCrypto, so it runs the same in Workers and Node.

const te = new TextEncoder(), td = new TextDecoder();
// In chunks: spreading a big buffer into one call overflows the stack (a whole department's sealed board is hundreds of KB).
export const b64 = (buf) => { const u = new Uint8Array(buf); let s = ""; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000)); return btoa(s); };
export const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
export const b64url = (buf) => b64(buf).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
export const unb64url = (s) => unb64(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4));

const keyCache = new Map();
async function aesKey(secret) {
  if (!secret) throw new Error("MASTER_KEY secret is not set.");
  if (!keyCache.has(secret)) {
    const raw = unb64(secret);
    if (raw.length !== 32) throw new Error("MASTER_KEY must be 32 random bytes, base64-encoded.");
    keyCache.set(secret, await crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]));
  }
  return keyCache.get(secret);
}

// `aad` binds a ciphertext to its owner, so one student's sealed token can't be pasted into another row.
export async function seal(secret, value, aad = "") {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: te.encode(aad) }, await aesKey(secret), te.encode(JSON.stringify(value)));
  const out = new Uint8Array(12 + ct.byteLength); out.set(iv); out.set(new Uint8Array(ct), 12);
  return "v1." + b64(out);
}
export async function unseal(secret, sealed, aad = "") {
  if (!sealed) return null;
  const raw = unb64(String(sealed).replace(/^v1\./, ""));
  const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: raw.slice(0, 12), additionalData: te.encode(aad) }, await aesKey(secret), raw.slice(12));
  return JSON.parse(td.decode(pt));
}

// A stored field: sealed ("v1.") or, from before personal fields were encrypted, plain text (passed through).
// Null when a sealed value can't be opened (wrong row, wrong key, tampered).
export const isSealed = (v) => typeof v === "string" && v.startsWith("v1.");
export async function openField(secret, v, aad = "") {
  if (v == null) return null;
  if (!isSealed(v)) return v;
  try { return await unseal(secret, v, aad); } catch (e) { return null; }
}

// Keyed one-way fingerprints (HMAC-SHA256 with a key derived from MASTER_KEY). An SRN has only about a hundred
// thousand possible values, so a plain hash could be reversed by trying them all; without the key this can't.
const macCache = new Map();
async function macKey(secret, label) {
  const id = `${secret}|${label}`;
  if (!macCache.has(id)) {
    if (!secret) throw new Error("MASTER_KEY secret is not set.");
    const base = await crypto.subtle.importKey("raw", unb64(secret), "HKDF", false, ["deriveKey"]);
    macCache.set(id, await crypto.subtle.deriveKey({ name: "HKDF", hash: "SHA-256", salt: new Uint8Array(0), info: te.encode(`predctr ${label}`) },
      base, { name: "HMAC", hash: "SHA-256", length: 256 }, false, ["sign"]));
  }
  return macCache.get(id);
}
export async function fingerprint(secret, label, value) {
  return b64url(await crypto.subtle.sign("HMAC", await macKey(secret, label), te.encode(String(value))));
}
// What the database keeps instead of an SRN. Sign-in turns the typed SRN into the same fingerprint to find the account.
export const SRN_FP = "h1.";
export const isSrnFingerprint = (v) => typeof v === "string" && v.startsWith(SRN_FP);
export async function srnFingerprint(secret, srn) { return SRN_FP + (await fingerprint(secret, "srn v1", String(srn || "").trim().toUpperCase())); }

export const randomToken = (bytes = 32) => b64url(crypto.getRandomValues(new Uint8Array(bytes)));
export async function sha256(s) { return [...new Uint8Array(await crypto.subtle.digest("SHA-256", te.encode(s)))].map((b) => b.toString(16).padStart(2, "0")).join(""); }

// VAPID (RFC 8292): ES256 JWT for the push service's origin. We send pushes with no payload;
// the service worker fetches the latest news itself, so no payload encryption is needed.
let vapidKey = null;
export async function vapidAuth(env, endpoint, now = Date.now()) {
  if (!env.VAPID_PRIVATE_JWK || !env.VAPID_PUBLIC) throw new Error("VAPID keys are not set.");
  if (!vapidKey) vapidKey = await crypto.subtle.importKey("jwk", JSON.parse(env.VAPID_PRIVATE_JWK), { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const header = b64url(te.encode(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const payload = b64url(te.encode(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + 12 * 3600, sub: env.VAPID_SUBJECT || "https://predctr.karthikkr.workers.dev" })));
  const sig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, vapidKey, te.encode(`${header}.${payload}`));
  return `vapid t=${header}.${payload}.${b64url(sig)}, k=${env.VAPID_PUBLIC}`;
}

// One-time key generation (used by scripts/make-keys.mjs).
export async function generateKeys() {
  const master = b64(crypto.getRandomValues(new Uint8Array(32)));
  const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const priv = await crypto.subtle.exportKey("jwk", pair.privateKey);
  const pub = b64url(await crypto.subtle.exportKey("raw", pair.publicKey));
  return { MASTER_KEY: master, VAPID_PRIVATE_JWK: JSON.stringify(priv), VAPID_PUBLIC: pub };
}
