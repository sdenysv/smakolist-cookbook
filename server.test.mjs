import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from './server.mjs';
import sharp from 'sharp';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

test('anonymous recipe publishing, persistence, and validation', async () => {
  const server = createApp({ databasePath: ':memory:' });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const post = (body) => fetch(`${base}/api/recipes`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const recipe = { name: 'Борщ', tags: ['lunch'], ingredients: [{ name: 'Буряк', quantity: 2, unit: 'шт' }], steps: ['Зварити'] };
    const created = await post(recipe);
    assert.equal(created.status, 201);
    const result = await created.json();
    assert.equal(result.name, recipe.name);
    assert.deepEqual((await (await fetch(`${base}/api/recipes`)).json()).map((item) => item.id), [result.id]);
    assert.equal((await (await fetch(`${base}/api/recipes/${result.id}`)).json()).ingredients[0].name, 'Буряк');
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
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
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
    await new Promise((resolve) => server.close(resolve));
    server = createApp({ databasePath });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const recipes = await (await fetch(`http://127.0.0.1:${server.address().port}/api/recipes`)).json();
    assert.equal(recipes[0].name, 'Борщ');
  } finally {
    if (server.listening) await new Promise((resolve) => server.close(resolve));
    await rm(directory, { recursive: true, force: true });
  }
});