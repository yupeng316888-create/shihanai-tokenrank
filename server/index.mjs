import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDatabase } from './db.mjs';
import { createApp } from './app.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const port = Number(process.env.PORT || 3100);
const host = process.env.HOST || '127.0.0.1';
const dbPath = process.env.TOKENRANK_DB_PATH || path.resolve(__dirname, '../data/tokenrank.db');

const db = openDatabase(dbPath);
const app = createApp({
  db,
  publicBaseUrl: process.env.PUBLIC_BASE_URL,
  publicOpenApiKey: process.env.PUBLIC_OPENAPI_KEY,
});

const server = app.listen(port, host, () => {
  console.log(`[shihanai-tokenrank] listening on http://${host}:${port}/tokenrank (db: ${db.path})`);
});

function shutdown(signal) {
  console.log(`[shihanai-tokenrank] received ${signal}, shutting down...`);
  server.close(() => {
    try {
      db.close();
    } finally {
      process.exit(0);
    }
  });
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
