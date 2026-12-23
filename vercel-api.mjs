import { randomUUID } from 'node:crypto';
import { normalizeRecipe } from './server.mjs';

const jsonHeaders = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };
const json = (body, status = 200, headers = {}) => Response.json(body, { status, headers: { ...jsonHeaders, ...headers } });
const serialize = (row) => ({ id: row.id, createdAt: row.created_at, ...JSON.parse(row.recipe), photoUrl: row.photo_type ? `/api/recipes/${row.id}/photo` : null });

export function createHandler(sql) {
  return async (request) => {
    const url = new URL(request.url);
    const path = url.pathname.match(/^\/api\/recipes(?:\/([0-9a-f-]{36})(\/photo)?)?$/);
    const route = path ? (path[2] ? 'photo' : path[1] ? 'recipe' : 'list') : url.searchParams.get('route');
    const id = path?.[1] || url.searchParams.get('id');
    if (!['list', 'recipe', 'photo'].includes(route) || (route !== 'list' && !/^[0-9a-f-]{36}$/.test(id || ''))) return json({ error: 'Not found' }, 404);
    if (request.method !== 'GET' && !(request.method === 'POST' && route === 'list')) return json({ error: 'Not found' }, 404);

    try {
      await sql`CREATE TABLE IF NOT EXISTS recipes (id TEXT PRIMARY KEY, created_at TEXT NOT NULL, recipe TEXT NOT NULL, photo TEXT, photo_type TEXT)`;
      if (request.method === 'POST') {
        if (!request.headers.get('content-type')?.toLowerCase().startsWith('application/json')) return json({ error: 'Expected application/json' }, 415);
        let normalized;
        try {
          const body = await request.text();
          if (Buffer.byteLength(body) > 7 * 1024 * 1024) return json({ error: 'Request too large' }, 413);
          normalized = await normalizeRecipe(JSON.parse(body));
        } catch { return json({ error: 'Invalid recipe payload' }, 400); }
        const recipeId = randomUUID();
        const createdAt = new Date().toISOString();
        const recipe = JSON.stringify(normalized.recipe);
        const photo = normalized.photo?.bytes.toString('base64') ?? null;
        const photoType = normalized.photo?.contentType ?? null;
        await sql`INSERT INTO recipes (id, created_at, recipe, photo, photo_type) VALUES (${recipeId}, ${createdAt}, ${recipe}, ${photo}, ${photoType})`;
        return json(serialize({ id: recipeId, created_at: createdAt, recipe, photo_type: photoType }), 201, { Location: `/api/recipes/${recipeId}` });
      }
      if (route === 'list') {
        const rows = await sql`SELECT id, created_at, recipe, photo_type FROM recipes ORDER BY created_at DESC, id DESC`;
        return json(rows.map(serialize));
      }
      if (route === 'photo') {
        const rows = await sql`SELECT photo, photo_type FROM recipes WHERE id = ${id}`;
        if (!rows[0]?.photo) return json({ error: 'Not found' }, 404);
        return new Response(Buffer.from(rows[0].photo, 'base64'), { headers: { 'Content-Type': rows[0].photo_type, 'Cache-Control': 'public, max-age=86400', 'X-Content-Type-Options': 'nosniff' } });
      }
      const rows = await sql`SELECT id, created_at, recipe, photo_type FROM recipes WHERE id = ${id}`;
      return rows[0] ? json(serialize(rows[0])) : json({ error: 'Not found' }, 404);
    } catch (error) {
      console.error('Recipe database error', error);
      return json({ error: 'Internal server error' }, 500);
    }
  };
}