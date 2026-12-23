import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createAdminHandler } from './admin-api.mjs';

test('admin access requires authentication, same-origin requests, and an active session', async () => {
  const sessions = new Map();
  const recipes = new Map([['12345678-1234-4234-8234-123456789abc', { id: '12345678-1234-4234-8234-123456789abc', name: 'Борщ' }]]);
  let attempts = 0;
  let time = 100000;
  const store = {
    async recordLoginAttempt(now, resetAt) { return { attempts: ++attempts, resetAt }; },
    async clearLoginAttempts() { attempts = 0; },
    async createSession(hash, expiresAt) { sessions.set(hash, expiresAt); },
    async deleteSession(hash) { sessions.delete(hash); },
    async hasSession(hash, now) { return (sessions.get(hash) || 0) > now; },
    async listRecipes() { return [...recipes.values()]; },
    async deleteRecipe(id) { return recipes.delete(id); },
  };
  const env = { ADMIN_USERNAME: 'admin', ADMIN_PASSWORD: 'correct horse battery staple', ADMIN_ORIGIN: 'https://example.com' };
  const handle = createAdminHandler(store, { env, now: () => time });
  const request = (route, method = 'GET', body, extraHeaders = {}) => new Request(`https://example.com/api/admin/${route}`, { method, headers: { ...(method !== 'GET' ? { Origin: 'https://example.com' } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}), ...extraHeaders }, ...(body ? { body: JSON.stringify(body) } : {}) });
  assert.equal((await handle(request('recipes'), 'recipes')).status, 401);
  assert.equal((await handle(request('login', 'POST', { username: 'admin', password: 'wrong' }), 'login')).status, 401);
  assert.equal((await handle(request('login', 'POST', { username: 'admin', password: 'correct horse battery staple' }, { Origin: 'https://evil.example' }), 'login')).status, 403);
  const loggedIn = await handle(request('login', 'POST', { username: 'admin', password: 'correct horse battery staple' }), 'login');
  assert.equal(loggedIn.status, 200);
  const cookie = loggedIn.headers.get('set-cookie');
  assert.match(cookie, /^__Host-cookbook_admin=/);
  assert.match(cookie, /HttpOnly/);
  assert.match(cookie, /Secure/);
  assert.match(cookie, /SameSite=Strict/);
  const auth = { Cookie: cookie.split(';')[0] };
  assert.equal((await (await handle(request('recipes', 'GET', null, auth), 'recipes')).json()).length, 1);
  const id = '12345678-1234-4234-8234-123456789abc';
  assert.equal((await handle(request(`recipes/${id}`, 'DELETE', null, { ...auth, Origin: 'https://evil.example' }), 'recipe', id)).status, 403);
  assert.equal((await handle(request(`recipes/${id}`, 'DELETE', null, auth), 'recipe', id)).status, 200);
  assert.equal(recipes.size, 0);
  assert.equal((await handle(request('logout', 'POST', null, auth), 'logout')).status, 200);
  assert.equal((await handle(request('session', 'GET', null, auth), 'session')).status, 401);
  const later = await handle(request('login', 'POST', { username: 'admin', password: 'correct horse battery staple' }), 'login');
  const laterCookie = { Cookie: later.headers.get('set-cookie').split(';')[0] };
  env.ADMIN_USERNAME = 'new-admin';
  assert.equal((await handle(request('session', 'GET', null, laterCookie), 'session')).status, 401);
  env.ADMIN_USERNAME = 'admin';
  env.ADMIN_PASSWORD = 'another sufficiently long password';
  assert.equal((await handle(request('session', 'GET', null, laterCookie), 'session')).status, 401);
  env.ADMIN_PASSWORD = 'correct horse battery staple';
  time += 8 * 60 * 60 * 1000;
  assert.equal((await handle(request('session', 'GET', null, laterCookie), 'session')).status, 401);
});

test('admin is disabled without configuration and login attempts are throttled', async () => {
  let attempts = 0;
  const store = { async recordLoginAttempt(now, resetAt) { return { attempts: ++attempts, resetAt }; } };
  const env = { ADMIN_USERNAME: 'admin', ADMIN_PASSWORD: 'correct horse battery staple', ADMIN_ORIGIN: 'https://example.com' };
  const login = () => new Request('https://example.com/api/admin/login', { method: 'POST', headers: { Origin: 'https://example.com', 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: 'wrong' }) });
  assert.equal((await createAdminHandler(store, { env: {} })(login(), 'login')).status, 503);
  const handle = createAdminHandler(store, { env });
  for (let count = 0; count < 5; count++) assert.equal((await handle(login(), 'login')).status, 401);
  assert.equal((await handle(login(), 'login')).status, 429);
});

test('environment credentials work across instances and password changes revoke sessions', async () => {
  const sessions = new Map();
  const store = {
    async recordLoginAttempt(now, resetAt) { return { attempts: 1, resetAt }; },
    async clearLoginAttempts() {},
    async createSession(hash, expiresAt) { sessions.set(hash, expiresAt); },
    async hasSession(hash, now) { return (sessions.get(hash) || 0) > now; },
  };
  const env = { ADMIN_USERNAME: 'admin', ADMIN_PASSWORD: 'correct horse battery staple', VERCEL: '1' };
  const login = () => new Request('https://smakolist.pp.ua/api/admin/login', { method: 'POST', headers: { Origin: 'https://smakolist.pp.ua', 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: 'correct horse battery staple' }) });
  const first = createAdminHandler(store, { env });
  const response = await first(login(), 'login');
  assert.equal(response.status, 200);
  const cookie = response.headers.get('set-cookie').split(';')[0];
  const { createAdminHandler: createColdHandler } = await import('./admin-api.mjs?cold-instance');
  const second = createColdHandler(store, { env });
  const session = () => new Request('https://smakolist.pp.ua/api/admin/session', { headers: { Cookie: cookie } });
  assert.equal((await second(session(), 'session')).status, 200);
  env.ADMIN_PASSWORD = 'a different strong password';
  assert.equal((await second(session(), 'session')).status, 401);
  env.ADMIN_PASSWORD = 'too short';
  assert.equal((await second(session(), 'session')).status, 503);
});