import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { openDatabase } from '../server/db.mjs';
import { createApp } from '../server/app.mjs';
import { buildMemberVoyageProgress } from '../server/rank-progress.mjs';
import {
  buildLeaderboardResponse,
  preserveSnapshotHistory,
  reportCost,
  shanghaiDate,
  shiftDate,
  snapshotMatchesRows,
} from '../server/rank-utils.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

function sha256File(filePath) {
  return createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

function listenApp(app) {
  return new Promise((resolve) => {
    const server = http.createServer(app);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({
        baseUrl: `http://127.0.0.1:${addr.port}/tokenrank`,
        close: () => new Promise((done) => server.close(done)),
      });
    });
  });
}

test('collector binaries match SHA-256 hashes declared in install.sh and install.ps1', () => {
  const installSh = fs.readFileSync(path.join(ROOT, 'public/install.sh'), 'utf8');
  const installPs1 = fs.readFileSync(path.join(ROOT, 'public/install.ps1'), 'utf8');

  const targets = [
    ['darwin-amd64', 'wzrank-darwin-amd64', installSh],
    ['darwin-arm64', 'wzrank-darwin-arm64', installSh],
    ['linux-amd64', 'wzrank-linux-amd64', installSh],
    ['linux-arm64', 'wzrank-linux-arm64', installSh],
  ];
  for (const [tag, fileName, script] of targets) {
    const m = script.match(new RegExp(`${tag}\\)\\s*COLLECTOR_SHA="([a-f0-9]{64})"`));
    assert.ok(m, `Missing SHA-256 for ${tag} in install.sh`);
    assert.equal(sha256File(path.join(ROOT, 'public/bin', fileName)), m[1]);
  }

  const psMatch = installPs1.match(/\$CollectorExpected\s*=\s*"([a-f0-9]{64})"/);
  assert.ok(psMatch, 'Missing $CollectorExpected in install.ps1');
  assert.equal(sha256File(path.join(ROOT, 'public/bin/wzrank-windows-amd64.exe')), psMatch[1]);

  const engineMatch = installSh.match(/ENGINE_ASSET="opentoken";\s*ENGINE_SHA="([a-f0-9]{64})"/);
  assert.ok(engineMatch, 'Missing macOS ENGINE_SHA in install.sh');
  assert.equal(sha256File(path.join(ROOT, 'public/bin/opentoken')), engineMatch[1]);
});

test('rank-utils leaderboard aggregation, snapshot preservation, and cost calculation', () => {
  const today = shanghaiDate();
  const oldDate = shiftDate(today, -45);

  const reports = [
    {
      memberId: 'm1',
      displayName: '测试甲',
      manifesto: 'm1',
      isDemo: false,
      joinedAt: new Date(),
      memberUpdatedAt: new Date(),
      reportDate: today,
      tool: 'Codex',
      model: 'GPT-5',
      inputTokens: 1_000_000,
      outputTokens: 500_000,
      cacheReadTokens: 2_000_000,
      cacheWriteTokens: 0,
      syncedAt: new Date(),
    },
    {
      memberId: 'demo-1',
      displayName: '演示账号',
      manifesto: 'demo',
      isDemo: true,
      joinedAt: new Date(),
      memberUpdatedAt: new Date(),
      reportDate: today,
      tool: 'Codex',
      model: 'GPT-5',
      inputTokens: 9_000_000,
      outputTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      syncedAt: new Date(),
    },
  ];

  const board = buildLeaderboardResponse(reports, 'today', 'all', 'total');
  assert.equal(board.demoMode, false);
  assert.equal(board.participants, 1);
  assert.equal(board.rows[0].memberId, 'm1');
  assert.equal(board.rows[0].totalTokens, 3_500_000);
  assert.equal(board.rows[0].directTokens, 1_500_000);
  assert.ok(Math.abs(reportCost(reports[0]) - (1.25 + 5 + 0.25)) < 1e-6);

  const merged = preserveSnapshotHistory(
    [{ date: today, tool: 'Codex', model: 'GPT-5', inputTokens: 100, outputTokens: 20, cacheReadTokens: 0, cacheWriteTokens: 0 }],
    [{ reportDate: oldDate, tool: 'Claude Code', model: 'Claude Sonnet', inputTokens: 200, outputTokens: 50, cacheReadTokens: 0, cacheWriteTokens: 0 }],
    shiftDate(today, -29),
  );
  assert.equal(merged.length, 2);
  assert.equal(merged[0].date, oldDate);

  assert.equal(
    snapshotMatchesRows(merged, merged.map((r) => ({ ...r, reportDate: r.date }))),
    true,
  );
});

test('rank-progress voyage levels, mileage seals, and goal tracking', () => {
  const today = shanghaiDate();
  const days = [
    { date: shiftDate(today, -1), directTokens: 150_000, totalTokens: 600_000 },
    { date: today, directTokens: 1_200_000, totalTokens: 2_000_000 },
  ];
  const progress = buildMemberVoyageProgress(
    days,
    { targetTokens: 7_000_000, startedOn: shiftDate(today, -1), endsOn: shiftDate(today, 5) },
    today,
    shiftDate(today, -1),
  );
  assert.equal(progress.voyagePoints, 11 + 13);
  assert.equal(progress.level.name, '航灯');
  assert.equal(progress.mileageSeals.filter((s) => s.earned).length, 2);
  assert.equal(progress.goal.todayTokens, 1_200_000);
  assert.equal(progress.goal.completedDays, 1);
});

test('full HTTP API lifecycle: members, collect, stats, goals, and community', async () => {
  const db = openDatabase(':memory:');
  const app = createApp({ db, publicBaseUrl: 'https://www.shihanai.com/tokenrank' });
  const { baseUrl, close } = await listenApp(app);

  try {
    // 1. Health & setup
    const health = await fetch(`${baseUrl}/api/health`).then((r) => r.json());
    assert.equal(health.ok, true);

    const setup = await fetch(`${baseUrl}/api/setup`).then((r) => r.json());
    assert.equal(setup.server, 'https://www.shihanai.com/tokenrank');
    assert.ok(setup.gatewayKey);

    // 2. Create two members + duplicate conflict check
    const alice = await fetch(`${baseUrl}/openapi/members`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ displayName: '温州开发者A', manifesto: '专注落地' }),
    }).then((r) => r.json());
    assert.ok(alice.memberId && alice.apiKey.startsWith('wzr_'));

    const dupRes = await fetch(`${baseUrl}/openapi/members`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ displayName: '温州开发者a' }),
    });
    assert.equal(dupRes.status, 409);

    const bob = await fetch(`${baseUrl}/openapi/members`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ displayName: '瓯江同行B' }),
    }).then((r) => r.json());

    // 3. Collect snapshot + stale rejection + wrong key rejection
    const today = shanghaiDate();
    const yesterday = shiftDate(today, -1);
    const collectOk = await fetch(`${baseUrl}/openapi/collect`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        memberId: alice.memberId,
        apiKey: alice.apiKey,
        deviceId: 'dev-alice-mac',
        clientVersion: '0.6.1',
        windowStart: yesterday,
        snapshotSeq: 100,
        snapshotId: 'snap-100',
        rows: [
          {
            date: yesterday,
            tool: 'Codex',
            model: 'GPT-5',
            inputTokens: 100_000,
            outputTokens: 50_000,
            cacheReadTokens: 200_000,
            cacheWriteTokens: 0,
          },
          {
            date: today,
            tool: 'Claude Code',
            model: 'Claude Sonnet',
            inputTokens: 300_000,
            outputTokens: 100_000,
            cacheReadTokens: 500_000,
            cacheWriteTokens: 50_000,
          },
        ],
      }),
    }).then((r) => r.json());
    assert.equal(collectOk.ok, true);
    assert.equal(collectOk.accepted, 2);

    const collectStale = await fetch(`${baseUrl}/openapi/collect`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        memberId: alice.memberId,
        apiKey: alice.apiKey,
        deviceId: 'dev-alice-mac',
        clientVersion: '0.6.1',
        windowStart: today,
        snapshotSeq: 50,
        snapshotId: 'snap-50',
        rows: [],
      }),
    }).then((r) => r.json());
    assert.equal(collectStale.stale, true);
    assert.equal(collectStale.accepted, 0);

    const collectBadKey = await fetch(`${baseUrl}/openapi/collect`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        memberId: alice.memberId,
        apiKey: 'wrong-key',
        deviceId: 'dev-alice-mac',
        clientVersion: '0.6.1',
        windowStart: today,
        snapshotSeq: 200,
        snapshotId: 'snap-200',
        rows: [],
      }),
    });
    assert.equal(collectBadKey.status, 401);

    const deviceConflict = await fetch(`${baseUrl}/openapi/collect`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        memberId: bob.memberId,
        apiKey: bob.apiKey,
        deviceId: 'dev-alice-mac',
        clientVersion: '0.6.1',
        windowStart: today,
        snapshotSeq: 1,
        snapshotId: 'snap-1',
        rows: [],
      }),
    });
    assert.equal(deviceConflict.status, 409);

    // 4. Verify leaderboard, overview, insights, records, member stats, verify, and goal setting
    const board = await fetch(`${baseUrl}/api/leaderboard?range=7d`).then((r) => r.json());
    assert.equal(board.participants, 1);
    assert.equal(board.rows[0].displayName, '温州开发者A');
    assert.equal(board.rows[0].totalTokens, 1_300_000);
    assert.equal(board.rows[0].topModel, 'Claude Sonnet');
    assert.ok(Array.isArray(board.availableTools) && board.availableTools.includes('Codex'));

    // Dynamic tool filter should accept extended tools (e.g. Antigravity)
    const antigravityBoard = await fetch(`${baseUrl}/api/leaderboard?range=7d&tool=Antigravity`).then((r) => r.json());
    assert.equal(antigravityBoard.participants, 0);

    const overview = await fetch(`${baseUrl}/api/overview`).then((r) => r.json());
    assert.equal(overview.totalMembers, 1);
    assert.equal(overview.totalCumulativeTokens, 1_300_000);
    assert.equal(overview.dailySeries.length, 30);

    const insights = await fetch(`${baseUrl}/api/insights?range=7d&metric=total`).then((r) => r.json());
    assert.equal(insights.tools.length, 2);
    assert.equal(insights.models.length, 2);
    assert.equal(insights.tools[0].name, 'Claude Code');

    const records = await fetch(`${baseUrl}/api/records`).then((r) => r.json());
    assert.equal(records.streak[0].days, 2);
    assert.equal(records.peakDay[0].tokens, 950_000);
    assert.ok(records.peakMonth[0].tokens >= 950_000);

    const stats = await fetch(`${baseUrl}/openapi/members/${alice.memberId}/stats`).then((r) => r.json());
    assert.equal(stats.summary.activeDays, 2);
    assert.equal(stats.collection.deviceCount, 1);

    const goalRes = await fetch(`${baseUrl}/openapi/members/${alice.memberId}/goal`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ apiKey: alice.apiKey, periodDays: 7, dailyTargetTokens: 100_000 }),
    }).then((r) => r.json());
    assert.equal(goalRes.progress.goal.targetTokens, 700_000);

    const verified = await fetch(`${baseUrl}/openapi/members/${alice.memberId}/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ apiKey: alice.apiKey }),
    }).then((r) => r.json());
    assert.equal(verified.devices[0].id, 'dev-alice-mac');
    assert.equal(verified.devices[0].syncedHere, true);
    assert.equal(verified.needsMigration, false);

    // Verify needsMigration lifecycle for returning legacy users
    const bobVerifyNew = await fetch(`${baseUrl}/openapi/members/${bob.memberId}/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ apiKey: bob.apiKey }),
    }).then((r) => r.json());
    assert.equal(bobVerifyNew.needsMigration, false);

    db.prepare(`
      INSERT INTO collector_device (
        device_key, member_id, client_version, last_snapshot_seq, last_snapshot_id,
        last_seen_at, active, synced_here, created_at, updated_at
      ) VALUES (?, ?, '0.5.0', 1, 'legacy-snap', '2026-11-30T00:00:00.000Z', 1, 0, '2026-11-30T00:00:00.000Z', '2026-11-30T00:00:00.000Z')
    `).run('dev-bob-legacy', bob.memberId);

    const bobVerifyLegacy = await fetch(`${baseUrl}/openapi/members/${bob.memberId}/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ apiKey: bob.apiKey }),
    }).then((r) => r.json());
    assert.equal(bobVerifyLegacy.needsMigration, true);
    assert.equal(bobVerifyLegacy.devices[0].syncedHere, false);

    await fetch(`${baseUrl}/openapi/collect`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        memberId: bob.memberId,
        apiKey: bob.apiKey,
        deviceId: 'dev-bob-legacy',
        clientVersion: '0.6.1',
        windowStart: today,
        snapshotSeq: 2,
        snapshotId: 'migrated-snap',
        rows: [
          {
            date: today,
            tool: 'Codex',
            model: 'GPT-5',
            inputTokens: 1000,
            outputTokens: 500,
            cacheReadTokens: 0,
            cacheWriteTokens: 0,
          },
        ],
      }),
    });

    const bobVerifyAfterSync = await fetch(`${baseUrl}/openapi/members/${bob.memberId}/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ apiKey: bob.apiKey }),
    }).then((r) => r.json());
    assert.equal(bobVerifyAfterSync.needsMigration, false);
    assert.equal(bobVerifyAfterSync.devices[0].syncedHere, true);

    // 5. Community flow: create post (idempotent), search, comment, hide, restore, cross-user check
    const postReqId = randomUUID();
    const postHeaders = {
      'Content-Type': 'application/json',
      'x-rank-member': alice.memberId,
      Authorization: `Bearer ${alice.apiKey}`,
    };
    const postRes = await fetch(`${baseUrl}/api/community/posts`, {
      method: 'POST',
      headers: postHeaders,
      body: JSON.stringify({
        title: 'Codex 实战提效心得',
        body: '每天先把任务拆清楚再交给模型，返工少很多。',
        category: '经验',
        requestId: postReqId,
      }),
    });
    assert.equal(postRes.status, 201);
    const post = await postRes.json();

    // Retry with same requestId returns existing post without duplicating
    const postDup = await fetch(`${baseUrl}/api/community/posts`, {
      method: 'POST',
      headers: postHeaders,
      body: JSON.stringify({
        title: 'Codex 实战提效心得',
        body: '每天先把任务拆清楚再交给模型，返工少很多。',
        category: '经验',
        requestId: postReqId,
      }),
    }).then((r) => r.json());
    assert.equal(postDup.id, post.id);

    const list = await fetch(`${baseUrl}/api/community/posts?q=codex`).then((r) => r.json());
    assert.equal(list.items.length, 1);

    const bobHeaders = {
      'Content-Type': 'application/json',
      'x-rank-member': bob.memberId,
      Authorization: `Bearer ${bob.apiKey}`,
    };
    const comment = await fetch(`${baseUrl}/api/community/posts/${post.id}/comments`, {
      method: 'POST',
      headers: bobHeaders,
      body: JSON.stringify({ body: '写得很实在！', requestId: randomUUID() }),
    }).then((r) => r.json());
    assert.equal(comment.displayName, '瓯江同行B');

    const detail = await fetch(`${baseUrl}/api/community/posts/${post.id}?comment=${comment.id}`).then((r) => r.json());
    assert.equal(detail.comments.length, 1);

    // Bob cannot hide Alice's post
    const badHide = await fetch(`${baseUrl}/api/community/posts/${post.id}`, {
      method: 'PATCH',
      headers: bobHeaders,
      body: JSON.stringify({ hidden: true }),
    });
    assert.equal(badHide.status, 404);

    // Alice can soft-hide and restore
    await fetch(`${baseUrl}/api/community/posts/${post.id}`, {
      method: 'PATCH',
      headers: postHeaders,
      body: JSON.stringify({ hidden: true }),
    });
    const listAfterHide = await fetch(`${baseUrl}/api/community/posts`).then((r) => r.json());
    assert.equal(listAfterHide.items.length, 0);

    await fetch(`${baseUrl}/api/community/posts/${post.id}`, {
      method: 'PATCH',
      headers: postHeaders,
      body: JSON.stringify({ hidden: false }),
    });
    const listAfterRestore = await fetch(`${baseUrl}/api/community/posts`).then((r) => r.json());
    assert.equal(listAfterRestore.items.length, 1);
  } finally {
    await close();
    db.close();
  }
});
