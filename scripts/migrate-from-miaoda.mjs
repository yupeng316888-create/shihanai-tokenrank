import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDatabase } from '../server/db.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const APP_ID = process.env.MIAODA_APP_ID || 'app_17agdfzmqh9';
const TIMERESET_COMMUNITY_BASE =
  process.env.TIMERESET_COMMUNITY_BASE || 'https://www.timereset.ai/api/tokenrank/community';
const DB_PATH = process.env.TOKENRANK_DB_PATH || path.resolve(__dirname, '../data/tokenrank.db');

function runMiaodaSql(sql) {
  const stdout = execFileSync(
    'lark-cli',
    ['apps', '+db-execute', '--app-id', APP_ID, '--environment', 'online', '--as', 'user', '--sql', sql, '--yes'],
    { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 },
  );
  const parsed = JSON.parse(stdout);
  if (!parsed?.ok) {
    throw new Error(`Miaoda SQL query failed: ${parsed?.message || 'unknown error'}`);
  }
  return Array.isArray(parsed.data) ? parsed.data : [];
}

function queryPaginated(buildSql, pageSize = 400) {
  const all = [];
  for (let offset = 0; ; offset += pageSize) {
    const batch = runMiaodaSql(buildSql(pageSize, offset));
    all.push(...batch);
    if (batch.length < pageSize) break;
  }
  return all;
}

async function fetchTimeResetCommunity() {
  const posts = [];
  for (let offset = 0; ; offset += 20) {
    const res = await fetch(`${TIMERESET_COMMUNITY_BASE}/posts?offset=${offset}`, {
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) throw new Error(`Failed to fetch community posts: HTTP ${res.status}`);
    const page = await res.json();
    posts.push(...(page.items || []));
    if (!page.hasMore) break;
  }

  const commentsByPost = new Map();
  for (const post of posts) {
    const postComments = [];
    for (let offset = 0; ; offset += 50) {
      const res = await fetch(
        `${TIMERESET_COMMUNITY_BASE}/posts/${encodeURIComponent(post.id)}?offset=${offset}`,
        { signal: AbortSignal.timeout(15000) },
      );
      if (!res.ok) break;
      const detail = await res.json();
      postComments.push(...(detail.comments || []));
      if (!detail.hasMore) break;
    }
    commentsByPost.set(post.id, postComments);
  }
  return { posts, commentsByPost };
}

async function main() {
  console.log('[migrate] Exporting rank_member & collector_device from Miaoda...');
  const members = queryPaginated(
    (limit, offset) => `
      SELECT
        id,
        display_name,
        display_name_normalized,
        manifesto,
        secret_hash,
        is_demo,
        to_char(joined_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS joined_at,
        goal_tokens,
        to_char(goal_started_on, 'YYYY-MM-DD') AS goal_started_on,
        to_char(goal_ends_on, 'YYYY-MM-DD') AS goal_ends_on,
        to_char(_created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS created_at,
        to_char(_updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS updated_at
      FROM rank_member
      ORDER BY id
      LIMIT ${limit} OFFSET ${offset}
    `,
    200,
  );

  const devices = queryPaginated(
    (limit, offset) => `
      SELECT
        device_key,
        member_id,
        client_version,
        last_snapshot_seq,
        last_snapshot_id,
        to_char(last_seen_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS last_seen_at,
        active,
        to_char(_created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS created_at,
        to_char(_updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS updated_at
      FROM collector_device
      ORDER BY device_key
      LIMIT ${limit} OFFSET ${offset}
    `,
    200,
  );

  console.log('[migrate] Exporting token_report...');
  const reports = queryPaginated(
    (limit, offset) => `
      SELECT
        member_id,
        device_id,
        snapshot_seq,
        snapshot_id,
        to_char(report_date, 'YYYY-MM-DD') AS report_date,
        tool,
        model,
        input_tokens,
        output_tokens,
        cache_read_tokens,
        cache_write_tokens,
        client_version,
        source,
        to_char(synced_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS synced_at
      FROM token_report
      ORDER BY id
      LIMIT ${limit} OFFSET ${offset}
    `,
    400,
  );

  console.log('[migrate] Exporting member_usage_day...');
  const usageDays = queryPaginated(
    (limit, offset) => `
      SELECT
        member_id,
        device_id,
        to_char(report_date, 'YYYY-MM-DD') AS report_date,
        total_tokens,
        direct_tokens,
        snapshot_seq,
        to_char(last_synced_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS last_synced_at,
        to_char(_created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS created_at,
        to_char(_updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS updated_at
      FROM member_usage_day
      ORDER BY id
      LIMIT ${limit} OFFSET ${offset}
    `,
    400,
  );

  console.log('[migrate] Fetching public community posts from TimeReset...');
  const { posts, commentsByPost } = await fetchTimeResetCommunity();

  const db = openDatabase(DB_PATH);
  try {
    db.transaction(() => {
      const upsertMember = db.prepare(`
        INSERT INTO rank_member (
          id, display_name, display_name_normalized, manifesto, secret_hash, is_demo,
          joined_at, goal_tokens, goal_started_on, goal_ends_on, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          display_name = excluded.display_name,
          display_name_normalized = excluded.display_name_normalized,
          manifesto = excluded.manifesto,
          secret_hash = excluded.secret_hash,
          is_demo = excluded.is_demo,
          goal_tokens = excluded.goal_tokens,
          goal_started_on = excluded.goal_started_on,
          goal_ends_on = excluded.goal_ends_on,
          updated_at = excluded.updated_at
      `);
      for (const m of members) {
        const nowIso = new Date().toISOString();
        upsertMember.run(
          m.id,
          m.display_name,
          m.display_name_normalized || m.display_name.toLocaleLowerCase('zh-CN'),
          m.manifesto || '正在认真消耗 Token',
          m.secret_hash,
          m.is_demo ? 1 : 0,
          m.joined_at || nowIso,
          m.goal_tokens != null ? Number(m.goal_tokens) : null,
          m.goal_started_on || null,
          m.goal_ends_on || null,
          m.created_at || m.joined_at || nowIso,
          m.updated_at || m.joined_at || nowIso,
        );
      }

      const upsertDevice = db.prepare(`
        INSERT INTO collector_device (
          device_key, member_id, client_version, last_snapshot_seq, last_snapshot_id,
          last_seen_at, active, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(device_key) DO UPDATE SET
          member_id = excluded.member_id,
          client_version = excluded.client_version,
          last_snapshot_seq = CASE
            WHEN excluded.last_snapshot_seq >= collector_device.last_snapshot_seq THEN excluded.last_snapshot_seq
            ELSE collector_device.last_snapshot_seq
          END,
          last_snapshot_id = CASE
            WHEN excluded.last_snapshot_seq >= collector_device.last_snapshot_seq THEN excluded.last_snapshot_id
            ELSE collector_device.last_snapshot_id
          END,
          last_seen_at = excluded.last_seen_at,
          active = excluded.active,
          updated_at = excluded.updated_at
      `);
      for (const d of devices) {
        const nowIso = new Date().toISOString();
        upsertDevice.run(
          d.device_key,
          d.member_id,
          d.client_version || 'unknown',
          Number(d.last_snapshot_seq || 0),
          d.last_snapshot_id || null,
          d.last_seen_at || nowIso,
          d.active === false ? 0 : 1,
          d.created_at || d.last_seen_at || nowIso,
          d.updated_at || d.last_seen_at || nowIso,
        );
      }

      const insertReport = db.prepare(`
        INSERT OR IGNORE INTO token_report (
          member_id, device_id, snapshot_seq, snapshot_id, report_date, tool, model,
          input_tokens, output_tokens, cache_read_tokens, cache_write_tokens,
          client_version, source, synced_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const r of reports) {
        insertReport.run(
          r.member_id,
          r.device_id || 'legacy-device',
          Number(r.snapshot_seq || 0),
          String(r.snapshot_id || 'legacy-snapshot'),
          r.report_date,
          r.tool,
          r.model,
          Number(r.input_tokens || 0),
          Number(r.output_tokens || 0),
          Number(r.cache_read_tokens || 0),
          Number(r.cache_write_tokens || 0),
          r.client_version || 'unknown',
          r.source || 'collector',
          r.synced_at || new Date().toISOString(),
        );
      }

      const upsertUsage = db.prepare(`
        INSERT INTO member_usage_day (
          member_id, device_id, report_date, total_tokens, direct_tokens,
          snapshot_seq, last_synced_at, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(member_id, device_id, report_date) DO UPDATE SET
          total_tokens = excluded.total_tokens,
          direct_tokens = excluded.direct_tokens,
          snapshot_seq = excluded.snapshot_seq,
          last_synced_at = excluded.last_synced_at,
          updated_at = excluded.updated_at
        WHERE member_usage_day.snapshot_seq <= excluded.snapshot_seq
      `);
      for (const u of usageDays) {
        const nowIso = new Date().toISOString();
        upsertUsage.run(
          u.member_id,
          u.device_id || 'legacy-device',
          u.report_date,
          Number(u.total_tokens || 0),
          Number(u.direct_tokens || 0),
          Number(u.snapshot_seq || 0),
          u.last_synced_at || nowIso,
          u.created_at || nowIso,
          u.updated_at || nowIso,
        );
      }

      const upsertPost = db.prepare(`
        INSERT INTO tr_posts (
          id, member_id, display_name, title, body, category, created_at, updated_at, hidden, request_id
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
        ON CONFLICT(id) DO UPDATE SET
          display_name = excluded.display_name,
          title = excluded.title,
          body = excluded.body,
          category = excluded.category,
          updated_at = excluded.updated_at
      `);
      const upsertComment = db.prepare(`
        INSERT INTO tr_comments (
          id, post_id, member_id, display_name, body, created_at, hidden, request_id
        ) VALUES (?, ?, ?, ?, ?, ?, 0, ?)
        ON CONFLICT(id) DO UPDATE SET
          display_name = excluded.display_name,
          body = excluded.body
      `);
      for (const p of posts) {
        upsertPost.run(
          p.id,
          p.memberId,
          p.displayName,
          p.title,
          p.body,
          p.category,
          p.createdAt,
          p.updatedAt || p.createdAt,
          p.id,
        );
        for (const c of commentsByPost.get(p.id) || []) {
          upsertComment.run(
            c.id,
            p.id,
            c.memberId,
            c.displayName,
            c.body,
            c.createdAt,
            c.id,
          );
        }
      }
    });

    const summary = {
      members: db.prepare('SELECT count(*) AS n FROM rank_member').get().n,
      devices: db.prepare('SELECT count(*) AS n FROM collector_device').get().n,
      reports: db.prepare('SELECT count(*) AS n FROM token_report').get().n,
      usageDays: db.prepare('SELECT count(*) AS n FROM member_usage_day').get().n,
      posts: db.prepare('SELECT count(*) AS n FROM tr_posts').get().n,
      comments: db.prepare('SELECT count(*) AS n FROM tr_comments').get().n,
    };
    console.log('[migrate] Completed cleanly. Local SQLite counts:', JSON.stringify(summary));
  } finally {
    db.close();
  }
}

main().catch((err) => {
  console.error('[migrate] Failed:', err.message);
  process.exit(1);
});
