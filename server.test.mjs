import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from './server.mjs';
import sharp from 'sharp';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';

test('anonymous recipe publishing, persistence, and validation', async () => {
  const server = createApp({ databasePath: ':memory:' });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const association = await fetch(`${base}/.well-known/apple-app-site-association`);
    assert.equal(association.headers.get('content-type'), 'application/json');
    assert.equal((await association.json()).applinks.details[0].appIDs[0], 'RPM25W5FP9.com.texapp.smakolist');
    const importPage = await fetch(`${base}/import/12345678-1234-4234-8234-123456789abc`, { redirect: 'manual' });
    assert.equal(importPage.status, 302);
    assert.equal(importPage.headers.get('location'), 'https://apps.apple.com/us/app/smakolist/id6767887423');
    assert.deepEqual(await (await fetch(`${base}/api/capabilities`)).json(), { recipeUpdates: true });
    const post = (body) => fetch(`${base}/api/recipes`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const recipe = { name: 'Борщ', tags: ['lunch'], ingredients: [{ name: 'Буряк', quantity: 2, unit: 'шт' }], steps: ['Зварити'] };
    const created = await post(recipe);
    assert.equal(created.status, 201);
    const result = await created.json();
    assert.equal(result.name, recipe.name);
    assert.match(result.editToken, /^[A-Za-z0-9_-]{43}$/);
    assert.deepEqual((await (await fetch(`${base}/api/recipes`)).json()).map((item) => item.id), [result.id]);
    assert.equal((await (await fetch(`${base}/api/recipes/${result.id}`)).json()).ingredients[0].name, 'Буряк');
    assert.equal((await (await fetch(`${base}/api/recipes/${result.id}`)).json()).editToken, undefined);
    const put = (token, body) => fetch(`${base}/api/recipes/${result.id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) });
    assert.equal((await put(null, recipe)).status, 403);
    assert.equal((await put('x'.repeat(43), recipe)).status, 403);
    const updated = await put(result.editToken, { ...recipe, name: 'Новий борщ' });
    assert.equal(updated.status, 200);
    const updatedRecipe = await updated.json();
    assert.equal(updatedRecipe.id, result.id);
    assert.equal(updatedRecipe.createdAt, result.createdAt);
    assert.equal(updatedRecipe.name, 'Новий борщ');
    assert.equal(updatedRecipe.editToken, undefined);
    const retryToken = 'a'.repeat(43);
    const retryPost = () => fetch(`${base}/api/recipes`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${retryToken}` }, body: JSON.stringify(recipe) });
    const firstPost = await retryPost();
    const firstRetry = await firstPost.json();
    assert.equal(firstPost.status, 201);
    const secondPost = await retryPost();
    assert.equal(secondPost.status, 200);
    assert.equal((await secondPost.json()).id, firstRetry.id);
    assert.equal((await post({ ...recipe, user: 'someone' })).status, 400);
    assert.equal((await post({ ...recipe, tags: ['unknown'] })).status, 400);
    assert.equal((await post({ ...recipe, photo: { contentType: 'image/png', base64: 'aGVsbG8=' } })).status, 400);
    const image = await sharp({ create: { width: 2, height: 3, channels: 3, background: '#ff0000' } }).jpeg().withMetadata({ orientation: 6 }).toBuffer();
    const withPhoto = await post({ name: 'Фото', photo: { contentType: 'image/jpeg', base64: image.toString('base64') } });
    assert.equal(withPhoto.status, 201);
    const photoRecipe = await withPhoto.json();
    const photoResponse = await fetch(`${base}${photoRecipe.photoUrl}`);
    assert.equal(photoResponse.headers.get('content-type'), 'image/jpeg');
    const metadata = await sharp(Buffer.from(await photoResponse.arrayBuffer())).metadata();
    assert.equal(metadata.orientation, undefined);
    assert.equal(metadata.exif, undefined);
    assert.equal(metadata.width, 3);
    const updatedPhoto = await fetch(`${base}/api/recipes/${photoRecipe.id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${photoRecipe.editToken}` }, body: JSON.stringify({ name: 'Фото оновлено', photo: { contentType: 'image/jpeg', base64: image.toString('base64') } }) });
    assert.equal(updatedPhoto.status, 200);
    assert.notEqual((await updatedPhoto.json()).photoUrl, photoRecipe.photoUrl);
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});

test('migrates existing recipes without granting edit access', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'smakolist-legacy-'));
  const databasePath = join(directory, 'recipes.sqlite');
  const database = new DatabaseSync(databasePath);
  const id = '12345678-1234-4234-8234-123456789abc';
  database.exec('CREATE TABLE recipes (id TEXT PRIMARY KEY, created_at TEXT NOT NULL, recipe TEXT NOT NULL, photo BLOB, photo_type TEXT)');
  database.prepare('INSERT INTO recipes VALUES (?, ?, ?, ?, ?)').run(id, '2026-01-01T00:00:00.000Z', JSON.stringify({ name: 'Старий рецепт' }), null, null);
  database.close();
  const server = createApp({ databasePath });
  try {
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const base = `http://127.0.0.1:${server.address().port}`;
    const recipe = await (await fetch(`${base}/api/recipes/${id}`)).json();
    assert.equal(recipe.name, 'Старий рецепт');
    assert.equal(recipe.editToken, undefined);
    const update = await fetch(`${base}/api/recipes/${id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${'x'.repeat(43)}` }, body: JSON.stringify({ name: 'Змінено' }) });
    assert.equal(update.status, 403);
    assert.equal((await (await fetch(`${base}/api/recipes/${id}`)).json()).name, 'Старий рецепт');
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await rm(directory, { recursive: true, force: true });
  }
});

test('recipes survive a server restart', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'smakolist-test-'));
  const databasePath = join(directory, 'recipes.sqlite');
  let server = createApp({ databasePath });
  try {
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/recipes`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Борщ' }) });
    assert.equal(response.status, 201);
    const published = await response.json();
    await new Promise((resolve) => server.close(resolve));
    server = createApp({ databasePath });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const recipes = await (await fetch(`http://127.0.0.1:${server.address().port}/api/recipes`)).json();
    assert.equal(recipes[0].name, 'Борщ');
    const update = await fetch(`http://127.0.0.1:${server.address().port}/api/recipes/${published.id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${published.editToken}` }, body: JSON.stringify({ name: 'Новий борщ' }) });
    assert.equal(update.status, 200);
    assert.equal((await update.json()).id, published.id);
  } finally {
    if (server.listening) await new Promise((resolve) => server.close(resolve));
    await rm(directory, { recursive: true, force: true });
  }
});

test('local admin authentication protects permanent recipe and photo deletion', async () => {
  const adminEnv = { ADMIN_USERNAME: 'admin', ADMIN_PASSWORD: 'test-password-123', ADMIN_ORIGIN: 'http://127.0.0.1' };
  const server = createApp({ databasePath: ':memory:', adminEnv });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  adminEnv.ADMIN_ORIGIN = base;
  try {
    const image = await sharp({ create: { width: 2, height: 2, channels: 3, background: '#ff0000' } }).jpeg().toBuffer();
    const created = await fetch(`${base}/api/recipes`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Борщ', photo: { contentType: 'image/jpeg', base64: image.toString('base64') } }) });
    const recipe = await created.json();
    assert.equal((await fetch(`${base}/api/admin/recipes`)).status, 401);
    assert.equal((await fetch(`${base}/api/admin/recipes/${recipe.id}`, { method: 'DELETE', headers: { Origin: base } })).status, 401);
    const login = await fetch(`${base}/api/admin/login`, { method: 'POST', headers: { Origin: base, 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: 'test-password-123' }) });
    assert.equal(login.status, 200);
    const cookie = login.headers.get('set-cookie').split(';')[0];
    assert.equal((await (await fetch(`${base}/api/admin/recipes`, { headers: { Cookie: cookie } })).json())[0].id, recipe.id);
    assert.equal((await fetch(`${base}/api/admin/recipes/${recipe.id}`, { method: 'DELETE', headers: { Cookie: cookie, Origin: 'https://other.example' } })).status, 403);
    assert.equal((await fetch(`${base}/api/admin/recipes/${recipe.id}`, { method: 'DELETE', headers: { Cookie: cookie, Origin: base } })).status, 200);
    assert.equal((await fetch(`${base}/api/recipes/${recipe.id}`)).status, 404);
    assert.equal((await fetch(`${base}${recipe.photoUrl}`)).status, 404);
    assert.equal((await fetch(`${base}/api/admin/logout`, { method: 'POST', headers: { Cookie: cookie, Origin: base } })).status, 200);
    assert.equal((await fetch(`${base}/api/admin/session`, { headers: { Cookie: cookie } })).status, 401);
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});

test('admin login throttling survives a server restart', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'smakolist-admin-test-'));
  const databasePath = join(directory, 'recipes.sqlite');
  const adminEnv = { ADMIN_USERNAME: 'admin', ADMIN_PASSWORD: 'test-password-123', ADMIN_ORIGIN: 'http://127.0.0.1' };
  let server = createApp({ databasePath, adminEnv });
  try {
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    let base = `http://127.0.0.1:${server.address().port}`;
    adminEnv.ADMIN_ORIGIN = base;
    const login = () => fetch(`${base}/api/admin/login`, { method: 'POST', headers: { Origin: base, 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: 'wrong-password' }) });
    for (let count = 0; count < 5; count++) assert.equal((await login()).status, 401);
    await new Promise((resolve) => server.close(resolve));
    server = createApp({ databasePath, adminEnv });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${server.address().port}`;
    adminEnv.ADMIN_ORIGIN = base;
    const blocked = await login();
    assert.equal(blocked.status, 429);
    assert.ok(Number(blocked.headers.get('retry-after')) > 0);
  } finally {
    if (server.listening) await new Promise((resolve) => server.close(resolve));
    await rm(directory, { recursive: true, force: true });
  }
});