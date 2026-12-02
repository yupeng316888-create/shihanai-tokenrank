import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import { fileURLToPath } from 'node:url';
import { createRankService } from './rank-service.mjs';
import { createCommunityRouter } from './community-router.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_PUBLIC_OPENAPI_KEY = 'shihanai-tokenrank-v1';

function handleRoute(fn) {
  return async (req, res) => {
    try {
      await fn(req, res);
    } catch (err) {
      const status = typeof err?.status === 'number' ? err.status : 500;
      const message = status < 500 ? err.message : '服务暂不可用，请稍后重试';
      if (status >= 500) {
        console.error('[tokenrank] internal error:', err);
      }
      res.status(status).json({ error: message });
    }
  };
}

function resolveSetupUrls(req, options) {
  const configured = (options.publicBaseUrl || process.env.PUBLIC_BASE_URL || '').trim().replace(/\/+$/, '');
  if (configured) {
    return {
      server: configured,
      assets: configured,
    };
  }
  const proto = req.get('x-forwarded-proto') || req.protocol || 'http';
  const host = req.get('host') || '127.0.0.1:3100';
  const base = `${proto}://${host}/tokenrank`;
  return { server: base, assets: base };
}

/**
 * Create the standalone Express application mounted at /tokenrank.
 * @param {{ db: ReturnType<import('./db.mjs').openDatabase>, distDir?: string, publicBaseUrl?: string, publicOpenApiKey?: string }} options
 */
export function createApp(options) {
  const { db } = options;
  const distDir = options.distDir || path.resolve(__dirname, '../dist');
  const gatewayKey = (options.publicOpenApiKey || process.env.PUBLIC_OPENAPI_KEY || DEFAULT_PUBLIC_OPENAPI_KEY).trim();
  const rankService = createRankService(db);

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  app.use(express.json({ limit: '2mb' }));

  const router = express.Router();

  router.get('/api/health', (_req, res) => {
    const members = db.prepare('SELECT count(*) AS n FROM rank_member').get()?.n ?? 0;
    const reports = db.prepare('SELECT count(*) AS n FROM token_report').get()?.n ?? 0;
    const posts = db.prepare('SELECT count(*) AS n FROM tr_posts WHERE hidden = 0').get()?.n ?? 0;
    res.setHeader('Cache-Control', 'no-store');
    res.json({ ok: true, service: 'shihanai-tokenrank', members, reports, posts });
  });

  router.get('/api/setup', (req, res) => {
    const { server, assets } = resolveSetupUrls(req, options);
    res.setHeader('Cache-Control', 'no-store');
    res.json({ server, assets, gatewayKey });
  });

  router.get(
    '/api/leaderboard',
    handleRoute((req, res) => {
      const data = rankService.getLeaderboard(req.query.range, req.query.tool, req.query.metric);
      res.setHeader('Cache-Control', 'public, max-age=15');
      res.json(data);
    }),
  );

  router.get(
    '/api/overview',
    handleRoute((_req, res) => {
      res.setHeader('Cache-Control', 'public, max-age=30');
      res.json(rankService.getOverview());
    }),
  );

  router.get(
    '/api/insights',
    handleRoute((req, res) => {
      const data = rankService.getInsights(req.query.range, req.query.metric);
      res.setHeader('Cache-Control', 'public, max-age=15');
      res.json(data);
    }),
  );

  router.get(
    '/api/records',
    handleRoute((_req, res) => {
      res.setHeader('Cache-Control', 'public, max-age=30');
      res.json(rankService.getRecords());
    }),
  );

  router.get(
    '/api/rank-analytics',
    handleRoute((_req, res) => {
      res.setHeader('Cache-Control', 'public, max-age=30');
      res.json(rankService.getAnalytics());
    }),
  );

  router.post(
    '/openapi/members',
    handleRoute((req, res) => {
      res.status(201).json(rankService.createMember(req.body));
    }),
  );

  router.get(
    '/openapi/members/:memberId/stats',
    handleRoute((req, res) => {
      res.setHeader('Cache-Control', 'public, max-age=15');
      res.json(rankService.getMemberStats(req.params.memberId));
    }),
  );

  router.post(
    '/openapi/members/:memberId/verify',
    handleRoute((req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      res.json(rankService.verifyMember(req.params.memberId, req.body?.apiKey));
    }),
  );

  router.put(
    '/openapi/members/:memberId/goal',
    handleRoute((req, res) => {
      res.json(rankService.setMemberGoal(req.params.memberId, req.body));
    }),
  );

  router.post(
    '/openapi/collect',
    handleRoute((req, res) => {
      res.json(rankService.collect(req.body));
    }),
  );

  router.use('/api/community', createCommunityRouter({ db, rankService }));

  // Return 404 JSON for unknown API/OpenAPI paths rather than falling through to index.html.
  router.use('/api', (_req, res) => {
    res.status(404).json({ error: '接口不存在' });
  });
  router.use('/openapi', (_req, res) => {
    res.status(404).json({ error: 'OpenAPI 接口不存在' });
  });

  // Serve installer scripts as plain text (prefer dist/, fallback to public/ in dev).
  for (const scriptName of ['install.sh', 'install.ps1']) {
    router.get(`/${scriptName}`, (_req, res) => {
      const distFile = path.join(distDir, scriptName);
      const pubFile = path.resolve(__dirname, '../public', scriptName);
      const target = fs.existsSync(distFile) ? distFile : pubFile;
      if (!fs.existsSync(target)) {
        res.status(404).type('text/plain').send('Not found');
        return;
      }
      res.setHeader('Cache-Control', 'no-cache');
      res.type('text/plain; charset=utf-8').sendFile(target);
    });
  }

  // Serve collector binaries under /tokenrank/bin/*
  const distBinDir = path.join(distDir, 'bin');
  const pubBinDir = path.resolve(__dirname, '../public/bin');
  router.use('/bin', (req, res, next) => {
    const dir = fs.existsSync(distBinDir) ? distBinDir : pubBinDir;
    express.static(dir, { maxAge: '1d', fallthrough: true })(req, res, () => {
      res.status(404).json({ error: '采集器文件不存在' });
    });
  });

  // Serve Vite static assets with immutable cache headers
  if (fs.existsSync(path.join(distDir, 'assets'))) {
    router.use(
      '/assets',
      express.static(path.join(distDir, 'assets'), {
        maxAge: '365d',
        immutable: true,
        fallthrough: false,
      }),
    );
  }

  // SPA fallback for /tokenrank and sub-routes (/tokenrank/member/:id, /tokenrank/posts, ...)
  let cachedHtml = null;
  router.get(/.*/, (_req, res) => {
    const indexPath = path.join(distDir, 'index.html');
    if (!fs.existsSync(indexPath)) {
      res.status(503).type('text/plain').send('前端尚未构建，请先执行 npm run build');
      return;
    }
    if (!cachedHtml || process.env.NODE_ENV !== 'production') {
      cachedHtml = fs.readFileSync(indexPath, 'utf8');
    }
    res.setHeader('Cache-Control', 'no-cache');
    res.type('text/html; charset=utf-8').send(cachedHtml);
  });

  app.use('/tokenrank', router);
  app.get('/', (_req, res) => {
    res.redirect(302, '/tokenrank/');
  });

  return app;
}
