import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import bcrypt from 'bcryptjs';
import { parseCookie, stringifySetCookie } from 'cookie';

const sessionLifetime = 8 * 60 * 60 * 1000;
const loginWindow = 15 * 60 * 1000;
const maxAttempts = 5;
const recipeId = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const sessionToken = /^[A-Za-z0-9_-]{43}$/;
const headers = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' };
const json = (body, status = 200, extra = {}) => Response.json(body, { status, headers: { ...headers, ...extra } });
const digest = (value) => createHash('sha256').update(value).digest('hex');
const sessionDigest = (config, token) => digest(JSON.stringify([config.username, config.passwordVersion, token]));
let cachedPassword;

function configuration(env) {
  try {
    const username = env.ADMIN_USERNAME;
    const password = env.ADMIN_PASSWORD;
    const origin = new URL(env.ADMIN_ORIGIN || 'https://smakolist.pp.ua');
    const local = ['localhost', '127.0.0.1', '[::1]'].includes(origin.hostname);
    if (!username || Buffer.byteLength(username) > 128 || typeof password !== 'string' ||
      [...password].length < 16 || Buffer.byteLength(password) > 72 ||
        origin.username || origin.password || origin.pathname !== '/' || origin.search || origin.hash ||
        (origin.protocol !== 'https:' && !(origin.protocol === 'http:' && local && !env.VERCEL))) return null;
    const passwordVersion = digest(password);
    if (!cachedPassword || cachedPassword.version !== passwordVersion) {
      cachedPassword = { version: passwordVersion, hash: bcrypt.hashSync(password, 12) };
    }
    return { username, passwordHash: cachedPassword.hash, passwordVersion, origin: origin.origin, secure: origin.protocol === 'https:' };
  } catch { return null; }
}

function cookieOptions(config, maxAge) {
  return { httpOnly: true, secure: config.secure, sameSite: 'strict', path: '/', maxAge };
}

async function readCredentials(request) {
  if (!request.headers.get('content-type')?.toLowerCase().startsWith('application/json')) return null;
  if (Number(request.headers.get('content-length')) > 4096) return null;
  const reader = request.body?.getReader();
  if (!reader) return null;
  const chunks = [];
  let length = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    length += value.length;
    if (length > 4096) { await reader.cancel(); return null; }
    chunks.push(value);
  }
  try {
    const input = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (!input || typeof input !== 'object' || Array.isArray(input) ||
        Object.keys(input).some((key) => !['username', 'password'].includes(key)) ||
        typeof input.username !== 'string' || Buffer.byteLength(input.username) > 128 ||
        typeof input.password !== 'string' || Buffer.byteLength(input.password) > 72) return null;
    return input;
  } catch { return null; }
}

export function createAdminHandler(store, { env = process.env, now = Date.now } = {}) {
  return async (request, route, id) => {
    const config = configuration(env);
    if (!config) return json({ error: 'Admin is not configured' }, 503);
    const cookieName = config.secure ? '__Host-cookbook_admin' : 'cookbook_admin';
    const cookies = parseCookie(request.headers.get('cookie') || '');
    const token = cookies[cookieName];
    const tokenHash = typeof token === 'string' && sessionToken.test(token) ? sessionDigest(config, token) : null;
    const mutation = request.method !== 'GET';
    if (mutation && request.headers.get('origin') !== config.origin) return json({ error: 'Invalid origin' }, 403);

    try {
      if (route === 'login' && request.method === 'POST') {
        const credentials = await readCredentials(request);
        if (!credentials) return json({ error: 'Invalid request' }, 400);
        const time = now();
        const limit = await store.recordLoginAttempt(time, time + loginWindow);
        if (limit.attempts > maxAttempts) return json({ error: 'Too many attempts' }, 429, { 'Retry-After': String(Math.max(1, Math.ceil((limit.resetAt - time) / 1000))) });
        const sameUser = timingSafeEqual(Buffer.from(digest(credentials.username)), Buffer.from(digest(config.username)));
        const samePassword = await bcrypt.compare(credentials.password, config.passwordHash);
        if (!sameUser || !samePassword) return json({ error: 'Invalid credentials' }, 401);
        await store.clearLoginAttempts();
        const newToken = randomBytes(32).toString('base64url');
        await store.createSession(sessionDigest(config, newToken), time + sessionLifetime, time);
        return json({ authenticated: true }, 200, { 'Set-Cookie': stringifySetCookie({ name: cookieName, value: newToken, ...cookieOptions(config, sessionLifetime / 1000) }) });
      }
      if (route === 'logout' && request.method === 'POST') {
        if (tokenHash) await store.deleteSession(tokenHash);
        return json({ authenticated: false }, 200, { 'Set-Cookie': stringifySetCookie({ name: cookieName, value: '', ...cookieOptions(config, 0) }) });
      }
      if (!tokenHash || !(await store.hasSession(tokenHash, now()))) return json({ error: 'Not authenticated' }, 401);
      if (route === 'session' && request.method === 'GET') return json({ authenticated: true });
      if (route === 'recipes' && request.method === 'GET') return json(await store.listRecipes());
      if (route === 'recipe' && request.method === 'DELETE' && recipeId.test(id || '')) {
        return (await store.deleteRecipe(id)) ? json({ deleted: true }) : json({ error: 'Not found' }, 404);
      }
      return json({ error: 'Not found' }, 404);
    } catch (error) {
      console.error('Admin request failed', error instanceof Error ? error.name : 'Unknown error');
      return json({ error: 'Internal server error' }, 500);
    }
  };
}