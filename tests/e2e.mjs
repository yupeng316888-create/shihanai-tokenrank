import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { openDatabase } from '../server/db.mjs';
import { createApp } from '../server/app.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const require = createRequire('/Users/lyp/Projects/timereset-vercel-neon/package.json');
const { chromium } = require('playwright');

function findChromiumExecutable() {
  const cacheDir = path.join(os.homedir(), 'Library/Caches/ms-playwright');
  if (fs.existsSync(cacheDir)) {
    for (const entry of fs.readdirSync(cacheDir).sort().reverse()) {
      const candidate = path.join(cacheDir, entry, 'chrome-headless-shell-mac-arm64/chrome-headless-shell');
      if (fs.existsSync(candidate)) return candidate;
    }
  }
  const chrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
  return fs.existsSync(chrome) ? chrome : undefined;
}

async function run() {
  const sourceDb = path.join(ROOT, 'data/tokenrank.db');
  assert.ok(fs.existsSync(sourceDb), 'Run npm run migrate before test:e2e so real data is present');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shihanai-tokenrank-e2e-'));
  const tmpDb = path.join(tmpDir, 'tokenrank.db');
  fs.copyFileSync(sourceDb, tmpDb);

  const db = openDatabase(tmpDb);
  const app = createApp({ db, publicBaseUrl: 'https://www.shihanai.com/tokenrank' });
  const server = http.createServer(app);

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}/tokenrank`;

  const executablePath = findChromiumExecutable();
  const browser = await chromium.launch({ headless: true, ...(executablePath ? { executablePath } : {}) });
  const consoleErrors = [];
  const pageErrors = [];

  try {
    // 1. Desktop E2E flow (1280x800)
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await context.newPage();
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.goto(`${baseUrl}/`, { waitUntil: 'networkidle' });
    await page.waitForSelector('.podium-card');
    await page.waitForSelector('.ouyue-index');
    const podiumCount = await page.locator('.podium-card').count();
    assert.ok(podiumCount >= 1 && podiumCount <= 3, `Expected 1..3 podium cards on today view, got ${podiumCount}`);

    // Switch time range to 30d and verify 3 podium cards + rank rows + topModel tag render
    await page.getByRole('button', { name: '近 30 天' }).click();
    await page.waitForSelector('.rank-row');
    assert.equal(await page.locator('.podium-card').count(), 3, 'Expected 3 podium cards in 30d leaderboard');
    assert.ok((await page.locator('.rank-row').count()) >= 1, 'Expected rank rows in 30d leaderboard');
    assert.ok((await page.locator('.model-tag').count()) >= 1, 'Expected primary model tags on leaderboard');

    // Switch across Tool Board, Model Board, and Records Board
    await page.locator('.board-view-tabs').getByRole('button', { name: '工具榜' }).click();
    await page.waitForSelector('.insight-row');
    assert.ok((await page.locator('.insight-row').count()) >= 1, 'Expected tool insight rows');

    await page.locator('.board-view-tabs').getByRole('button', { name: '模型榜' }).click();
    await page.waitForSelector('.insight-row');
    assert.ok((await page.locator('.insight-row').count()) >= 1, 'Expected model insight rows');

    await page.locator('.board-view-tabs').getByRole('button', { name: '纪录榜' }).click();
    await page.waitForSelector('.records-board .rank-row');
    await page.locator('.records-board').getByRole('button', { name: '单日纪录' }).click();
    await page.waitForSelector('.records-board .rank-row');
    await page.locator('.records-board').getByRole('button', { name: '单月纪录' }).click();
    await page.waitForSelector('.records-board .rank-row');

    // Return to 个人榜
    await page.locator('.board-view-tabs').getByRole('button', { name: '个人榜' }).click();
    await page.waitForSelector('.podium-card');

    // Open Rules modal (migrated from timereset.ai) & expand PlatformSupport
    await page.getByRole('button', { name: '统计规则', exact: true }).click();
    await page.waitForSelector('.rank-dialog');
    assert.ok(await page.getByText('统计规则 · 看懂这份榜单').isVisible());
    await page.getByText('可接入哪些 AI 工具？').click();
    assert.ok(await page.getByText(/Codex、Claude Code/).isVisible());
    await page.getByRole('button', { name: '看懂了，去看榜' }).click();
    await page.waitForSelector('.rank-dialog', { state: 'detached' });

    // Open Share dialog and verify QR canvas & brand copy
    await page.getByRole('button', { name: '分享榜单', exact: true }).click();
    await page.waitForSelector('.voyage-share-dialog');
    assert.ok(await page.locator('.voyage-share-qr').isVisible());
    await page.getByRole('button', { name: '关闭弹窗' }).click();

    // Verify hero is clean (no permanent migration link) and footer holds the backup Recovery entry
    assert.equal(await page.locator('.hero').getByText(/旧站迁移/).count(), 0, 'Hero should not show permanent migration link');
    await page.locator('.footer').getByRole('button', { name: '恢复历史', exact: true }).click();
    await page.locator('.command-box code', { hasText: 'curl -fsSL' }).waitFor();
    const recoveryCmd = await page.locator('.command-box code').textContent();
    assert.match(recoveryCmd, /https:\/\/www\.shihanai\.com\/tokenrank\/install\.sh/);
    assert.match(recoveryCmd, /--upgrade/);
    await page.getByRole('button', { name: '关闭弹窗' }).click();

    // Click into top member detail page
    await page.locator('.podium-card').first().click();
    await page.waitForSelector('.profile-hero');
    assert.ok(await page.locator('.voyage-progress-card').isVisible());
    assert.ok(await page.locator('.history-chart').isVisible());
    assert.ok(await page.locator('.daily-table').isVisible());

    // Navigate to Community (/posts) and verify migrated post + create/comment/hide/restore
    await page.locator('.topbar').getByRole('link', { name: '交流' }).click();
    await page.waitForSelector('.community-post-row');
    assert.ok((await page.locator('.community-post-row').count()) >= 1, 'Expected migrated community post');

    // Join with a fresh test member to test posting & commenting & soft-hide
    await page.getByRole('button', { name: '自动上榜' }).click();
    await page.fill('#rank-display-name', 'E2E测试实干家');
    await page.fill('#rank-manifesto', '验证交流广场全流程');
    await page.getByRole('button', { name: '生成我的自动接入命令' }).click();
    await page.waitForSelector('.rank-dialog', { state: 'detached' });
    await page.getByRole('link', { name: '发布帖子' }).waitFor();

    await page.getByRole('link', { name: '发布帖子' }).click();
    await page.fill('#post-title', 'E2E 测试帖子标题');
    await page.fill('#post-body', '这是一条在本地 Playwright 端到端测试中创建的帖子正文。');
    await page.getByRole('button', { name: '公开发布' }).click();
    await page.waitForSelector('.community-article-title');
    assert.equal(await page.locator('.community-article-title').textContent(), 'E2E 测试帖子标题');

    // Comment on the post
    await page.fill('#comment-body', 'E2E 测试评论内容');
    await page.getByRole('button', { name: '发布评论' }).click();
    await page.waitForSelector('.community-comment.focused');
    assert.ok(await page.getByText('E2E 测试评论内容').isVisible());

    // Soft-hide and restore post
    await page.getByRole('button', { name: '收起我的帖子' }).click();
    await page.waitForSelector('text=帖子已收起');
    await page.getByRole('button', { name: '撤销收起' }).click();
    await page.waitForSelector('.community-article-title');

    await context.close();

    // 2. Mobile viewport check (390x844)
    const mobileCtx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const mobilePage = await mobileCtx.newPage();
    mobilePage.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    mobilePage.on('pageerror', (err) => pageErrors.push(err.message));

    await mobilePage.goto(`${baseUrl}/`, { waitUntil: 'networkidle' });
    await mobilePage.waitForSelector('.mobile-subnav');
    assert.ok(await mobilePage.locator('.mobile-subnav').getByRole('link', { name: '交流' }).isVisible());
    await mobilePage.locator('.mobile-subnav').getByRole('link', { name: '交流' }).click();
    await mobilePage.waitForSelector('.community-post-row');
    await mobileCtx.close();

    assert.equal(consoleErrors.length, 0, `Unexpected console errors: ${consoleErrors.join('; ')}`);
    assert.equal(pageErrors.length, 0, `Unexpected page errors: ${pageErrors.join('; ')}`);
    console.log('✓ All desktop & mobile Playwright E2E assertions passed with 0 console/page errors!');
  } finally {
    await browser.close();
    await new Promise((done) => server.close(done));
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

run().catch((err) => {
  console.error('E2E failed:', err);
  process.exit(1);
});
