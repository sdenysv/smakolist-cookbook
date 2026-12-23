import { neon } from '@neondatabase/serverless';
import { createHandler } from '../vercel-api.mjs';

let handler;
export default {
  async fetch(request) {
    if (!process.env.DATABASE_URL) return Response.json({ error: 'Database is not configured' }, { status: 503 });
    handler ??= createHandler(neon(process.env.DATABASE_URL));
    return handler(request);
  }
};