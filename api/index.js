import { neon } from '@neondatabase/serverless';
import { createHandler } from '../vercel-api.mjs';

export default {
  async fetch(request) {
    if (!process.env.DATABASE_URL) return Response.json({ error: 'Database is not configured' }, { status: 503 });
    return createHandler(neon(process.env.DATABASE_URL))(request);
  }
};