/** A signed playback cookie: who may fetch playlists, for which scope (a course, a product), until when. No database. */

export type CookieSettings = {
  /** HMAC key. Keep it in a secret, at least 32 random bytes. */
  secret: string;
  name?: string;
  /** Where the browser sends it: the video route only. */
  path?: string;
  /** Lifetime. Refresh it on each page that shows a video, so lost access takes effect within this time. */
  seconds?: number;
  /** False only for plain http on localhost, where some browsers drop a Secure cookie. */
  secure?: boolean;
};

export type VideoClaims = { userId: string; scope: string; expires: number };

const encoder = new TextEncoder();
const keys = new Map<string, Promise<CryptoKey>>();

function hmacKey(secret: string): Promise<CryptoKey> {
  if (!secret) throw new Error("The video cookie secret is empty.");
  let key = keys.get(secret);
  if (!key) {
    key = crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
    keys.set(secret, key);
  }
  return key;
}

const base64url = (bytes: ArrayBuffer) =>
  btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

function fromBase64url(text: string): Uint8Array<ArrayBuffer> | null {
  try {
    const binary = atob(text.replace(/-/g, "+").replace(/_/g, "/"));
    return Uint8Array.from(binary, (char) => char.charCodeAt(0));
  } catch {
    return null;
  }
}

const defaults = (settings: CookieSettings) => ({
  name: settings.name ?? "video_access",
  path: settings.path ?? "/video",
  seconds: settings.seconds ?? 12 * 60 * 60,
  secure: settings.secure ?? true,
});

export async function signVideoToken(secret: string, claims: VideoClaims): Promise<string> {
  const payload = [claims.userId, claims.scope, claims.expires].map((part) => encodeURIComponent(String(part))).join("|");
  const signature = await crypto.subtle.sign("HMAC", await hmacKey(secret), encoder.encode(`video:${payload}`));
  return `${payload}|${base64url(signature)}`;
}

/** The claims of a valid, unexpired cookie for `scope`, or null. The signature check is constant time. */
export async function verifyVideoCookie(settings: CookieSettings, request: Request, scope: string, now = Date.now()): Promise<VideoClaims | null> {
  const { name } = defaults(settings);
  const value = (request.headers.get("cookie") ?? "")
    .split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${name}=`))
    ?.slice(name.length + 1);
  if (!value) return null;
  const cut = value.lastIndexOf("|");
  if (cut < 0) return null;
  const payload = value.slice(0, cut);
  const signature = fromBase64url(value.slice(cut + 1));
  if (!signature) return null;
  const valid = await crypto.subtle.verify("HMAC", await hmacKey(settings.secret), signature, encoder.encode(`video:${payload}`));
  if (!valid) return null;
  const [userId, claimScope, expires] = payload.split("|").map(decodeURIComponent);
  if (!userId || claimScope !== scope || !(Number(expires) * 1000 > now)) return null;
  return { userId, scope: claimScope, expires: Number(expires) };
}

/**
 * The Set-Cookie value for a page that shows videos: a fresh cookie for someone who may watch, an expired one for
 * everyone else. Call it on every load of such a page.
 */
export async function videoCookieHeader(settings: CookieSettings, userId: string | null, scope: string, now = Date.now()): Promise<string> {
  const { name, path, seconds, secure } = defaults(settings);
  const flags = `Path=${path}; HttpOnly; SameSite=Lax${secure ? "; Secure" : ""}`;
  if (!userId) return `${name}=; ${flags}; Max-Age=0`;
  const expires = Math.floor(now / 1000) + seconds;
  return `${name}=${await signVideoToken(settings.secret, { userId, scope, expires })}; ${flags}; Max-Age=${seconds}`;
}
