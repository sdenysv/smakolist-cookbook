import { test } from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { createHandler } from './vercel-api.mjs';

test('serverless API publishes recipes and strips photo metadata', async () => {
  const rows = new Map();
  const sql = async (strings, ...values) => {
    const query = strings.join('?');
    if (query.startsWith('CREATE TABLE')) return [];
    if (query.startsWith('INSERT INTO')) {
      const [id, created_at, recipe, photo, photo_type] = values;
      rows.set(id, { id, created_at, recipe, photo, photo_type });
      return [];
    }
    if (query.includes('WHERE id =')) return rows.has(values[0]) ? [rows.get(values[0])] : [];
    return [...rows.values()];
  };
  const handle = createHandler(sql);
  const image = await sharp({ create: { width: 2, height: 3, channels: 3, background: '#ff0000' } }).jpeg().withMetadata({ orientation: 6 }).toBuffer();
  const payload = { name: 'Борщ', tags: ['lunch'], ingredients: [{ name: 'Буряк', quantity: 2, unit: 'шт' }], photo: { contentType: 'image/jpeg', base64: image.toString('base64') } };
  const post = (body) => handle(new Request('https://example.com/api/index?route=list', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }));
  const response = await post(payload);
  assert.equal(response.status, 201);
  const recipe = await response.json();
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
  assert.equal((await handle(new Request('https://example.com/api/index?route=recipe&id=invalid'))).status, 404);
});