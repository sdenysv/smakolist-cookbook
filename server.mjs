import { createServer as createHttpServer } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const root = dirname(fileURLToPath(import.meta.url));
const publicRoot = join(root, 'public');
const mealTypes = new Set(['breakfast', 'lunch', 'dinner', 'snack']);
const imageTypes = new Set(['image/jpeg', 'image/png', 'image/webp']);
const maxBody = 7 * 1024 * 1024;
const maxPhoto = 3 * 1024 * 1024;
const mimeTypes = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.png': 'image/png', '.ttf': 'font/ttf', '.svg': 'image/svg+xml' };

function sendJson(response, status, value) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  response.end(JSON.stringify(value));
}

function text(value, limit, required = false) {
  if (value == null && !required) return '';
  if (typeof value !== 'string' || value.length > limit || (required && !value.trim())) throw new Error('Invalid recipe field');
  return value.trim();
}

export async function normalizeRecipe(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Invalid recipe');
  const allowed = new Set(['name', 'description', 'tags', 'category', 'ingredients', 'steps', 'cookTimeMinutes', 'photo']);
  if (Object.keys(input).some((key) => !allowed.has(key))) throw new Error('Unsupported recipe field');
  const tags = input.tags ?? [];
  const ingredients = input.ingredients ?? [];
  const steps = input.steps ?? [];
  if (!Array.isArray(tags) || tags.length > 4 || tags.some((tag) => !mealTypes.has(tag))) throw new Error('Invalid tags');
  if (!Array.isArray(ingredients) || ingredients.length > 100 || !Array.isArray(steps) || steps.length > 100) throw new Error('Invalid recipe list');
  const cleanIngredients = ingredients.map((ingredient) => {
    if (!ingredient || typeof ingredient !== 'object' || Array.isArray(ingredient) || Object.keys(ingredient).some((key) => !['name', 'quantity', 'unit'].includes(key))) throw new Error('Invalid ingredient');
    const quantity = ingredient.quantity ?? null;
    if (quantity !== null && (typeof quantity !== 'number' || !Number.isFinite(quantity) || quantity < 0 || quantity > 1000000)) throw new Error('Invalid quantity');
    return { name: text(ingredient.name, 200, true), quantity, unit: text(ingredient.unit, 50) };
  });
  const cookTimeMinutes = input.cookTimeMinutes ?? null;
  if (cookTimeMinutes !== null && (!Number.isInteger(cookTimeMinutes) || cookTimeMinutes < 1 || cookTimeMinutes > 10080)) throw new Error('Invalid cooking time');
  let photo = null;
  if (input.photo != null) {
    if (!input.photo || typeof input.photo !== 'object' || Array.isArray(input.photo) || Object.keys(input.photo).some((key) => !['contentType', 'base64'].includes(key)) || !imageTypes.has(input.photo.contentType) || typeof input.photo.base64 !== 'string' || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(input.photo.base64)) throw new Error('Invalid photo');
    const bytes = Buffer.from(input.photo.base64, 'base64');
    if (!bytes.length || bytes.length > maxPhoto) throw new Error('Invalid photo size');
    const validSignature = input.photo.contentType === 'image/jpeg' ? bytes.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff])) : input.photo.contentType === 'image/png' ? bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) : bytes.subarray(0, 4).toString() === 'RIFF' && bytes.subarray(8, 12).toString() === 'WEBP';
    if (!validSignature) throw new Error('Invalid photo content');
    const format = { 'image/jpeg': 'jpeg', 'image/png': 'png', 'image/webp': 'webp' }[input.photo.contentType];
    const processor = sharp(bytes, { limitInputPixels: 40000000, animated: false });
    if ((await processor.metadata()).format !== format) throw new Error('Invalid photo format');
    const cleanBytes = await processor.rotate().toFormat(format).toBuffer();
    if (cleanBytes.length > maxPhoto) throw new Error('Invalid photo size');
    photo = { contentType: input.photo.contentType, bytes: cleanBytes };
  }
  return { recipe: { name: text(input.name, 200, true), description: text(input.description, 4000), tags: [...new Set(tags)], category: text(input.category, 100), ingredients: cleanIngredients, steps: steps.map((step) => text(step, 2000, true)), cookTimeMinutes }, photo };
}

export function createApp({ databasePath = process.env.DATABASE_PATH || join(root, 'cookbook.sqlite') } = {}) {
  const database = new DatabaseSync(databasePath);
  database.exec('CREATE TABLE IF NOT EXISTS recipes (id TEXT PRIMARY KEY, created_at TEXT NOT NULL, recipe TEXT NOT NULL, photo BLOB, photo_type TEXT)');
  const insert = database.prepare('INSERT INTO recipes VALUES (?, ?, ?, ?, ?)');
  const all = database.prepare('SELECT id, created_at, recipe, photo_type FROM recipes ORDER BY created_at DESC, rowid DESC');
  const one = database.prepare('SELECT id, created_at, recipe, photo_type FROM recipes WHERE id = ?');
  const photoQuery = database.prepare('SELECT photo, photo_type FROM recipes WHERE id = ?');
  const serialize = (row) => ({ id: row.id, createdAt: row.created_at, ...JSON.parse(row.recipe), photoUrl: row.photo_type ? `/api/recipes/${row.id}/photo` : null });
  const server = createHttpServer(async (request, response) => {
    try {
      const url = new URL(request.url, 'http://localhost');
      if (request.method === 'GET' && url.pathname === '/api/recipes') return sendJson(response, 200, all.all().map(serialize));
      const match = url.pathname.match(/^\/api\/recipes\/([0-9a-f-]{36})(\/photo)?$/);
      if (request.method === 'GET' && match) {
        if (match[2]) {
          const row = photoQuery.get(match[1]);
          if (!row?.photo) return sendJson(response, 404, { error: 'Not found' });
          response.writeHead(200, { 'Content-Type': row.photo_type, 'Cache-Control': 'public, max-age=86400', 'X-Content-Type-Options': 'nosniff' });
          return response.end(row.photo);
        }
        const row = one.get(match[1]);
        return row ? sendJson(response, 200, serialize(row)) : sendJson(response, 404, { error: 'Not found' });
      }
      if (request.method === 'POST' && url.pathname === '/api/recipes') {
        if (!request.headers['content-type']?.toLowerCase().startsWith('application/json')) return sendJson(response, 415, { error: 'Expected application/json' });
        let size = 0;
        const chunks = [];
        for await (const chunk of request) {
          size += chunk.length;
          if (size > maxBody) return sendJson(response, 413, { error: 'Request too large' });
          chunks.push(chunk);
        }
        let normalized;
        try { normalized = await normalizeRecipe(JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
        catch { return sendJson(response, 400, { error: 'Invalid recipe payload' }); }
        const id = randomUUID();
        const createdAt = new Date().toISOString();
        insert.run(id, createdAt, JSON.stringify(normalized.recipe), normalized.photo?.bytes ?? null, normalized.photo?.contentType ?? null);
        response.setHeader('Location', `/api/recipes/${id}`);
        return sendJson(response, 201, serialize(one.get(id)));
      }
      if (request.method !== 'GET' || url.pathname.startsWith('/api/')) return sendJson(response, 404, { error: 'Not found' });
      const path = resolve(publicRoot, `.${url.pathname === '/' ? '/index.html' : url.pathname}`);
      if (!path.startsWith(`${publicRoot}/`)) return sendJson(response, 404, { error: 'Not found' });
      try {
        const contents = await readFile(path);
        response.writeHead(200, { 'Content-Type': mimeTypes[extname(path)] || 'application/octet-stream', 'X-Content-Type-Options': 'nosniff' });
        return response.end(contents);
      } catch { return sendJson(response, 404, { error: 'Not found' }); }
    } catch (error) {
      console.error(error);
      if (!response.headersSent) sendJson(response, 500, { error: 'Internal server error' });
      else response.end();
    }
  });
  server.on('close', () => database.close());
  return server;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT || 3000);
  createApp().listen(port, () => console.log(`Smakolist cookbook running on http://localhost:${port}`));
}