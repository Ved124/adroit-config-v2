// A saved quotation's address can arrive inside a link (QR landing page, "Fill Lead"), which anyone can write.
// Only our own saved files are opened or loaded: the app's downloads (also when served from a laptop on the venue
// WiFi) and the project's cloud file storage. Never a script address or somebody else's site.
const CLOUD = /^https:\/\/[a-z0-9-]+\.public\.blob\.vercel-storage\.com\//i;
const LOCAL_HOST = /^(localhost|127\.\d+\.\d+\.\d+|\[::1\]|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+)$/;

export function isSavedFileUrl(value, origin) {
  if (typeof value !== "string" || !value) return false;
  let url, here;
  try {
    here = new URL(origin);
    url = new URL(value, here);
  } catch {
    return false;
  }
  if (url.username || url.password) return false;
  if (CLOUD.test(url.href)) return true;
  if (!/^https?:$/.test(url.protocol) || !/^\/(api\/)?downloads\/[^/]+\.(pdf|json)$/i.test(url.pathname)) return false;
  return url.origin === here.origin || LOCAL_HOST.test(url.hostname);
}
