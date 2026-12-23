import { test } from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { createHandler } from './vercel-api.mjs';

test('serverless API publishes recipes and strips photo metadata', async () => {
  const rows = new Map();
  const sql = async (strings, ...values) => {
    const query = strings.join('?');
    if (query.startsWith('CREATE TABLE') || query.startsWith('ALTER TABLE') || query.startsWith('CREATE UNIQUE INDEX')) return [];
    if (query.startsWith('INSERT INTO')) {
      const [id, created_at, recipe, photo, photo_type, edit_token_hash, photo_revision] = values;
      if ([...rows.values()].some((row) => row.edit_token_hash === edit_token_hash)) return [];
      rows.set(id, { id, created_at, recipe, photo, photo_type, edit_token_hash, photo_revision });
      return [{ id }];
    }
    if (query.startsWith('UPDATE recipes')) {
      const [recipe, photo, photo_type, photo_revision, id, hash] = values;
      const row = rows.get(id);
      if (!row || row.edit_token_hash !== hash) return [];
      Object.assign(row, { recipe, photo, photo_type, photo_revision });
      return [row];
    }
    if (query.startsWith('SELECT id FROM recipes')) {
      const row = rows.get(values[0]);
      return row && row.edit_token_hash === values[1] ? [row] : [];
    }
    if (query.includes('WHERE edit_token_hash =')) return [...rows.values()].filter((row) => row.edit_token_hash === values[0]);
    if (query.includes('WHERE id =')) return rows.has(values[0]) ? [rows.get(values[0])] : [];
    return [...rows.values()];
  };
  const handle = createHandler(sql);
  assert.deepEqual(await (await handle(new Request('https://example.com/api/index?route=capabilities'))).json(), { recipeUpdates: true });
  assert.deepEqual(await (await handle(new Request('https://example.com/api/capabilities'))).json(), { recipeUpdates: true });
  const image = await sharp({ create: { width: 2, height: 3, channels: 3, background: '#ff0000' } }).jpeg().withMetadata({ orientation: 6 }).toBuffer();
  const payload = { name: 'Борщ', tags: ['lunch'], ingredients: [{ name: 'Буряк', quantity: 2, unit: 'шт' }], photo: { contentType: 'image/jpeg', base64: image.toString('base64') } };
  const post = (body) => handle(new Request('https://example.com/api/index?route=list', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }));
  const response = await post(payload);
  assert.equal(response.status, 201);
  const recipe = await response.json();
  assert.match(recipe.editToken, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(response.headers.get('location'), `/api/recipes/${recipe.id}`);
  assert.equal((await post({ ...payload, user: 'someone' })).status, 400);
  assert.equal((await (await handle(new Request('https://example.com/api/recipes'))).json())[0].name, 'Борщ');
  assert.equal((await (await handle(new Request(`https://example.com/api/index?route=recipe&id=${recipe.id}`))).json()).ingredients[0].name, 'Буряк');
  const photo = await handle(new Request(`https://example.com/api/index?route=photo&id=${recipe.id}`));
  assert.equal(photo.headers.get('content-type'), 'image/jpeg');
  const metadata = await sharp(Buffer.from(await photo.arrayBuffer())).metadata();
  assert.equal(metadata.exif, undefined);
  assert.equal(metadata.orientation, undefined);
  assert.equal(metadata.width, 3);
  const put = (token, body) => handle(new Request(`https://example.com/api/index?route=recipe&id=${recipe.id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) }));
  assert.equal((await put(null, payload)).status, 403);
  assert.equal((await put('x'.repeat(43), payload)).status, 403);
  const update = await put(recipe.editToken, { ...payload, name: 'Новий борщ' });
  assert.equal(update.status, 200);
  const changed = await update.json();
  assert.equal(changed.id, recipe.id);
  assert.equal(changed.createdAt, recipe.createdAt);
  assert.equal(changed.name, 'Новий борщ');
  assert.equal(changed.editToken, undefined);
  assert.notEqual(changed.photoUrl, recipe.photoUrl);
  assert.equal((await (await handle(new Request(`https://example.com/api/index?route=recipe&id=${recipe.id}`))).json()).editToken, undefined);
  const retryToken = 'a'.repeat(43);
  const retryPost = () => handle(new Request('https://example.com/api/index?route=list', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${retryToken}` }, body: JSON.stringify(payload) }));
  const firstPost = await retryPost();
  const firstRetry = await firstPost.json();
  assert.equal(firstPost.status, 201);
  const secondPost = await retryPost();
  assert.equal(secondPost.status, 200);
  assert.equal((await secondPost.json()).id, firstRetry.id);
  assert.equal((await handle(new Request('https://example.com/api/index?route=recipe&id=invalid'))).status, 404);
});

test('serverless admin routes require a session and protect deletion', async () => {
  const id = '12345678-1234-4234-8234-123456789abc';
  const recipes = new Map([[id, { id, created_at: '2026-01-01T00:00:00.000Z', recipe: JSON.stringify({ name: 'Борщ' }), photo_type: null, photo_revision: null }]]);
  const sessions = new Map();
  let attempts = 0;
  const sql = async (strings, ...values) => {
    const query = strings.join('?');
    if (/^(CREATE|ALTER)/.test(query)) return [];
    if (query.startsWith('INSERT INTO admin_login_limit')) return [{ attempts: ++attempts, reset_at: values[0] }];
    if (query.startsWith('DELETE FROM admin_login_limit')) { attempts = 0; return []; }
    if (query.startsWith('DELETE FROM admin_sessions WHERE expires_at')) return [];
    if (query.startsWith('INSERT INTO admin_sessions')) { sessions.set(values[0], values[1]); return []; }
    if (query.startsWith('DELETE FROM admin_sessions WHERE token_hash')) { sessions.delete(values[0]); return []; }
    if (query.startsWith('SELECT token_hash FROM admin_sessions')) return (sessions.get(values[0]) || 0) > values[1] ? [{ token_hash: values[0] }] : [];
    if (query.startsWith('DELETE FROM recipes')) return recipes.delete(values[0]) ? [{ id: values[0] }] : [];
    if (query.includes('FROM recipes ORDER BY')) return [...recipes.values()];
    throw new Error('Unexpected query');
  };
  const adminEnv = { ADMIN_USERNAME: 'admin', ADMIN_PASSWORD: 'test-password-123', ADMIN_ORIGIN: 'https://example.com' };
  const handle = createHandler(sql, { adminEnv });
  const request = (path, method = 'GET', body, extraHeaders = {}) => new Request(`https://example.com${path}`, { method, headers: { ...(method !== 'GET' ? { Origin: 'https://example.com' } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}), ...extraHeaders }, ...(body ? { body: JSON.stringify(body) } : {}) });
  assert.equal((await handle(request('/api/admin/recipes'))).status, 401);
  const login = await handle(request('/api/index?adminRoute=login', 'POST', { username: 'admin', password: 'test-password-123' }));
  assert.equal(login.status, 200);
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const headers = { Cookie: cookie };
  assert.equal((await (await handle(request('/api/index?adminRoute=recipes', 'GET', null, headers))).json())[0].id, id);
  assert.equal((await handle(request(`/api/index?adminRoute=recipe&id=${id}`, 'DELETE', null, { ...headers, Origin: 'https://other.example' }))).status, 403);
  assert.equal((await handle(request(`/api/index?adminRoute=recipe&id=${id}`, 'DELETE', null, headers))).status, 200);
  assert.equal(recipes.size, 0);
  assert.equal((await handle(request('/api/admin/logout', 'POST', null, headers))).status, 200);
  assert.equal((await handle(request('/api/admin/session', 'GET', null, headers))).status, 401);
});