import { randomUUID } from 'node:crypto';
import { bearerToken, createEditToken, editTokenHash, normalizeRecipe, recipePhotoUrl } from './server.mjs';
import { createAdminHandler } from './admin-api.mjs';

const jsonHeaders = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };
const json = (body, status = 200, headers = {}) => Response.json(body, { status, headers: { ...jsonHeaders, ...headers } });
const serialize = (row) => ({ id: row.id, createdAt: row.created_at, ...JSON.parse(row.recipe), photoUrl: recipePhotoUrl(row) });

export function createHandler(sql, { adminEnv = process.env } = {}) {
  let schemaReady;
  async function ensureSchema() {
    schemaReady ??= (async () => {
      await sql`CREATE TABLE IF NOT EXISTS recipes (id TEXT PRIMARY KEY, created_at TEXT NOT NULL, recipe TEXT NOT NULL, photo TEXT, photo_type TEXT, edit_token_hash TEXT, photo_revision TEXT)`;
      await sql`ALTER TABLE recipes ADD COLUMN IF NOT EXISTS edit_token_hash TEXT`;
      await sql`ALTER TABLE recipes ADD COLUMN IF NOT EXISTS photo_revision TEXT`;
      await sql`CREATE UNIQUE INDEX IF NOT EXISTS recipes_edit_token_hash ON recipes(edit_token_hash)`;
      await sql`CREATE TABLE IF NOT EXISTS admin_sessions (token_hash TEXT PRIMARY KEY, expires_at BIGINT NOT NULL)`;
      await sql`CREATE TABLE IF NOT EXISTS admin_login_limit (id INTEGER PRIMARY KEY, attempts INTEGER NOT NULL, reset_at BIGINT NOT NULL)`;
    })().catch((error) => { schemaReady = undefined; throw error; });
    await schemaReady;
  }
  const adminStore = {
    async recordLoginAttempt(now, resetAt) {
      await ensureSchema();
      const rows = await sql`INSERT INTO admin_login_limit (id, attempts, reset_at) VALUES (1, 1, ${resetAt}) ON CONFLICT(id) DO UPDATE SET attempts = CASE WHEN admin_login_limit.reset_at <= ${now} THEN 1 ELSE admin_login_limit.attempts + 1 END, reset_at = CASE WHEN admin_login_limit.reset_at <= ${now} THEN ${resetAt} ELSE admin_login_limit.reset_at END RETURNING attempts, reset_at`;
      return { attempts: Number(rows[0].attempts), resetAt: Number(rows[0].reset_at) };
    },
    async clearLoginAttempts() { await ensureSchema(); await sql`DELETE FROM admin_login_limit WHERE id = 1`; },
    async createSession(hash, expiresAt, now) {
      await ensureSchema();
      await sql`DELETE FROM admin_sessions WHERE expires_at <= ${now}`;
      await sql`INSERT INTO admin_sessions (token_hash, expires_at) VALUES (${hash}, ${expiresAt})`;
    },
    async deleteSession(hash) { await ensureSchema(); await sql`DELETE FROM admin_sessions WHERE token_hash = ${hash}`; },
    async hasSession(hash, now) {
      await ensureSchema();
      return (await sql`SELECT token_hash FROM admin_sessions WHERE token_hash = ${hash} AND expires_at > ${now}`).length > 0;
    },
    async listRecipes() {
      await ensureSchema();
      return (await sql`SELECT id, created_at, recipe, photo_type, photo_revision FROM recipes ORDER BY created_at DESC, id DESC`).map(serialize);
    },
    async deleteRecipe(id) { await ensureSchema(); return (await sql`DELETE FROM recipes WHERE id = ${id} RETURNING id`).length > 0; },
  };
  const adminHandler = createAdminHandler(adminStore, { env: adminEnv });
  return async (request) => {
    const url = new URL(request.url);
    const adminMatch = url.pathname.match(/^\/api\/admin\/(login|logout|session|recipes)(?:\/([0-9a-f-]{36}))?$/);
    const adminRoute = adminMatch ? (adminMatch[2] ? 'recipe' : adminMatch[1]) : url.searchParams.get('adminRoute');
    if (adminRoute) {
      if (adminMatch?.[2] && adminMatch[1] !== 'recipes') return json({ error: 'Not found' }, 404);
      return adminHandler(request, adminRoute, adminMatch?.[2] || url.searchParams.get('id'));
    }
    const path = url.pathname.match(/^\/api\/recipes(?:\/([0-9a-f-]{36})(\/photo)?)?$/);
    const route = url.pathname === '/api/capabilities' ? 'capabilities' : path ? (path[2] ? 'photo' : path[1] ? 'recipe' : 'list') : url.searchParams.get('route');
    const id = path?.[1] || url.searchParams.get('id');
    if (route === 'capabilities' && request.method === 'GET') return json({ recipeUpdates: true });
    if (!['list', 'recipe', 'photo'].includes(route) || (route !== 'list' && !/^[0-9a-f-]{36}$/.test(id || ''))) return json({ error: 'Not found' }, 404);
    if (request.method !== 'GET' && !(request.method === 'POST' && route === 'list') && !(request.method === 'PUT' && route === 'recipe')) return json({ error: 'Not found' }, 404);

    try {
      await ensureSchema();
      if (request.method === 'POST' || request.method === 'PUT') {
        const updating = request.method === 'PUT';
        const token = updating ? bearerToken(request.headers.get('authorization')) : null;
        const hash = token ? editTokenHash(token) : null;
        if (updating) {
          if (!hash) return json({ error: 'Not authorized' }, 403);
          const matches = await sql`SELECT id FROM recipes WHERE id = ${id} AND edit_token_hash = ${hash}`;
          if (!matches.length) return json({ error: 'Not authorized' }, 403);
        }
        const clientToken = !updating ? bearerToken(request.headers.get('authorization')) : null;
        if (!updating && request.headers.has('authorization') && !clientToken) return json({ error: 'Invalid edit credential' }, 400);
        if (clientToken) {
          const clientHash = editTokenHash(clientToken);
          const existing = await sql`SELECT id, created_at, recipe, photo_type, photo_revision FROM recipes WHERE edit_token_hash = ${clientHash}`;
          if (existing.length) return json({ ...serialize(existing[0]), editToken: clientToken });
        }
        if (!request.headers.get('content-type')?.toLowerCase().startsWith('application/json')) return json({ error: 'Expected application/json' }, 415);
        let normalized;
        try {
          const body = await request.text();
          if (Buffer.byteLength(body) > 7 * 1024 * 1024) return json({ error: 'Request too large' }, 413);
          normalized = await normalizeRecipe(JSON.parse(body));
        } catch { return json({ error: 'Invalid recipe payload' }, 400); }
        const recipe = JSON.stringify(normalized.recipe);
        const photo = normalized.photo?.bytes.toString('base64') ?? null;
        const photoType = normalized.photo?.contentType ?? null;
        const photoRevision = photo ? randomUUID() : null;
        if (updating) {
          const rows = await sql`UPDATE recipes SET recipe = ${recipe}, photo = ${photo}, photo_type = ${photoType}, photo_revision = ${photoRevision} WHERE id = ${id} AND edit_token_hash = ${hash} RETURNING id, created_at, recipe, photo_type, photo_revision`;
          return rows.length ? json(serialize(rows[0])) : json({ error: 'Not authorized' }, 403);
        }
        const recipeId = randomUUID();
        const createdAt = new Date().toISOString();
        const editToken = clientToken || createEditToken();
        const tokenHash = editTokenHash(editToken);
        const inserted = await sql`INSERT INTO recipes (id, created_at, recipe, photo, photo_type, edit_token_hash, photo_revision) VALUES (${recipeId}, ${createdAt}, ${recipe}, ${photo}, ${photoType}, ${tokenHash}, ${photoRevision}) ON CONFLICT (edit_token_hash) DO NOTHING RETURNING id`;
        if (!inserted.length) {
          const existing = await sql`SELECT id, created_at, recipe, photo_type, photo_revision FROM recipes WHERE edit_token_hash = ${tokenHash}`;
          return json({ ...serialize(existing[0]), editToken });
        }
        return json({ ...serialize({ id: recipeId, created_at: createdAt, recipe, photo_type: photoType, photo_revision: photoRevision }), editToken }, 201, { Location: `/api/recipes/${recipeId}` });
      }
      if (route === 'list') {
        const rows = await sql`SELECT id, created_at, recipe, photo_type, photo_revision FROM recipes ORDER BY created_at DESC, id DESC`;
        return json(rows.map(serialize));
      }
      if (route === 'photo') {
        const rows = await sql`SELECT photo, photo_type FROM recipes WHERE id = ${id}`;
        if (!rows[0]?.photo) return json({ error: 'Not found' }, 404);
        return new Response(Buffer.from(rows[0].photo, 'base64'), { headers: { 'Content-Type': rows[0].photo_type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });
      }
      const rows = await sql`SELECT id, created_at, recipe, photo_type, photo_revision FROM recipes WHERE id = ${id}`;
      return rows[0] ? json(serialize(rows[0])) : json({ error: 'Not found' }, 404);
    } catch (error) {
      console.error('Recipe database error', error);
      return json({ error: 'Internal server error' }, 500);
    }
  };
}