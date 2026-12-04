import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { buildMemberVoyageProgress } from './rank-progress.mjs';
import {
  buildInsightsResponse,
  buildLeaderboardResponse,
  buildMemberStatsResponse,
  buildOverviewResponse,
  buildRecordsResponse,
  cleanText,
  collectorUpgradeStatus,
  httpError,
  normalizeCollectRequest,
  normalizeDisplayName,
  normalizeRankMetric,
  normalizeRankRange,
  normalizeRankTool,
  preserveSnapshotHistory,
  RECOMMENDED_COLLECTOR_VERSION,
  reportCost,
  shanghaiDate,
  shiftDate,
  snapshotMatchesRows,
} from './rank-utils.mjs';

const DEFAULT_MANIFESTO = '正在认真消耗 Token';

function secretMatches(rawSecret, storedHash) {
  if (typeof rawSecret !== 'string' || typeof storedHash !== 'string' || !storedHash) return false;
  const actual = createHash('sha256').update(rawSecret).digest();
  const expected = Buffer.from(storedHash, 'hex');
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

function memberGoalSnapshot(member) {
  if (!member.goalTokens || !member.goalStartedOn || !member.goalEndsOn) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(member.goalStartedOn) || !/^\d{4}-\d{2}-\d{2}$/.test(member.goalEndsOn)) {
    return null;
  }
  const periodDays = Math.round(
    (Date.parse(`${member.goalEndsOn}T00:00:00Z`) - Date.parse(`${member.goalStartedOn}T00:00:00Z`)) / 86_400_000,
  ) + 1;
  if (!Number.isSafeInteger(periodDays) || periodDays < 1 || periodDays > 365 || shiftDate(member.goalStartedOn, periodDays - 1) !== member.goalEndsOn) {
    return null;
  }
  return {
    targetTokens: member.goalTokens,
    startedOn: member.goalStartedOn,
    endsOn: member.goalEndsOn,
  };
}

export function createRankService(db) {
  const stmtLoadMember = db.prepare(`
    SELECT id, display_name AS displayName, manifesto, secret_hash AS secretHash,
           is_demo AS isDemo, joined_at AS joinedAt, goal_tokens AS goalTokens,
           goal_started_on AS goalStartedOn, goal_ends_on AS goalEndsOn, updated_at AS updatedAt
    FROM rank_member WHERE id = ? LIMIT 1
  `);

  const stmtLoadCurrentReports = db.prepare(`
    SELECT r.member_id AS memberId, m.display_name AS displayName, m.manifesto,
           m.is_demo AS isDemo, m.joined_at AS joinedAt, m.updated_at AS memberUpdatedAt,
           r.report_date AS reportDate, r.tool, r.model,
           r.input_tokens AS inputTokens, r.output_tokens AS outputTokens,
           r.cache_read_tokens AS cacheReadTokens, r.cache_write_tokens AS cacheWriteTokens,
           r.synced_at AS syncedAt
    FROM token_report r
    INNER JOIN collector_device d
      ON r.device_id = d.device_key
      AND r.member_id = d.member_id
      AND r.snapshot_seq = d.last_snapshot_seq
      AND r.snapshot_id = d.last_snapshot_id
    INNER JOIN rank_member m ON r.member_id = m.id
  `);

  const stmtLoadUsageDays = db.prepare(`
    SELECT member_id AS memberId, report_date AS date, total_tokens AS totalTokens, direct_tokens AS directTokens
    FROM member_usage_day WHERE member_id = ?
  `);

  const stmtLoadAllUsageDays = db.prepare(`
    SELECT u.member_id AS memberId, m.is_demo AS isDemo, u.report_date AS date,
           COALESCE(SUM(u.total_tokens), 0) AS totalTokens
    FROM member_usage_day u
    INNER JOIN rank_member m ON u.member_id = m.id
    GROUP BY u.member_id, m.is_demo, u.report_date
  `);

  const stmtLoadAllMembers = db.prepare(`
    SELECT id, display_name AS displayName, manifesto, is_demo AS isDemo
    FROM rank_member
  `);

  const stmtLoadUsageRanking = db.prepare(`
    SELECT u.member_id AS memberId, m.is_demo AS isDemo, COALESCE(SUM(u.total_tokens), 0) AS totalTokens
    FROM member_usage_day u
    INNER JOIN rank_member m ON u.member_id = m.id
    GROUP BY u.member_id, m.is_demo
  `);

  const stmtLoadDevice = db.prepare(`
    SELECT device_key AS deviceKey, member_id AS memberId, client_version AS clientVersion,
           last_snapshot_seq AS lastSnapshotSeq, last_snapshot_id AS lastSnapshotId, last_seen_at AS lastSeenAt
    FROM collector_device WHERE device_key = ? AND member_id = ? LIMIT 1
  `);

  const stmtMemberDevices = db.prepare(`
    SELECT d.device_key AS id, d.client_version AS clientVersion, d.last_seen_at AS lastSeenAt,
           d.active, d.synced_here AS syncedHere, EXISTS (
             SELECT 1 FROM token_report r WHERE r.member_id=d.member_id AND r.device_id=d.device_key
               AND r.snapshot_seq=d.last_snapshot_seq AND r.snapshot_id=d.last_snapshot_id
               AND r.source='legacy-sync'
           ) AS mirrored
    FROM collector_device d WHERE d.member_id=?
  `);

  const stmtLoadSnapshotRows = db.prepare(`
    SELECT report_date AS reportDate, tool, model,
           input_tokens AS inputTokens, output_tokens AS outputTokens,
           cache_read_tokens AS cacheReadTokens, cache_write_tokens AS cacheWriteTokens
    FROM token_report
    WHERE member_id = ? AND device_id = ? AND snapshot_seq = ? AND snapshot_id = ?
  `);

  function loadMember(memberId) {
    const row = stmtLoadMember.get(memberId);
    if (!row) return null;
    return { ...row, isDemo: Boolean(row.isDemo) };
  }

  function loadCurrentReports() {
    return stmtLoadCurrentReports.all().map((row) => ({
      ...row,
      isDemo: Boolean(row.isDemo),
      joinedAt: new Date(row.joinedAt),
      memberUpdatedAt: new Date(row.memberUpdatedAt),
      syncedAt: new Date(row.syncedAt),
    }));
  }

  function cleanupOldSnapshots(memberId, deviceId, snapshotSeq) {
    db.prepare(`DELETE FROM token_report WHERE member_id = ? AND device_id = ? AND snapshot_seq < ?`).run(
      memberId,
      deviceId,
      snapshotSeq,
    );
  }

  function deleteSnapshot(memberId, deviceId, snapshotSeq, snapshotId) {
    db.prepare(`DELETE FROM token_report WHERE member_id = ? AND device_id = ? AND snapshot_seq = ? AND snapshot_id = ?`).run(
      memberId,
      deviceId,
      snapshotSeq,
      snapshotId,
    );
  }

  function syncDeviceUsageDays(memberId, deviceId, snapshotSeq, snapshotId, windowStart, syncedAtIso, syncedAtMs) {
    const windowEnd = shiftDate(shanghaiDate(syncedAtMs), 1);
    const reports = stmtLoadSnapshotRows
      .all(memberId, deviceId, snapshotSeq, snapshotId)
      .filter((report) => report.reportDate >= windowStart && report.reportDate <= windowEnd);

    const dailyTotals = new Map();
    reports.forEach((report) => {
      const totals = dailyTotals.get(report.reportDate) ?? { totalTokens: 0, directTokens: 0 };
      totals.totalTokens += report.inputTokens + report.outputTokens + report.cacheReadTokens + report.cacheWriteTokens;
      totals.directTokens += report.inputTokens + report.outputTokens;
      dailyTotals.set(report.reportDate, totals);
    });

    const upsert = db.prepare(`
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

    for (let reportDate = windowStart; reportDate <= windowEnd; reportDate = shiftDate(reportDate, 1)) {
      const totals = dailyTotals.get(reportDate) ?? { totalTokens: 0, directTokens: 0 };
      upsert.run(
        memberId,
        deviceId,
        reportDate,
        totals.totalTokens,
        totals.directTokens,
        snapshotSeq,
        syncedAtIso,
        syncedAtIso,
        syncedAtIso,
      );
    }
  }

  return {
    getAnalytics() {
      const reports = loadCurrentReports();
      return {
        rows: reports.map((row) => ({
          memberId: row.memberId,
          displayName: row.displayName,
          manifesto: row.manifesto,
          isDemo: row.isDemo,
          date: row.reportDate,
          tool: row.tool,
          model: row.model,
          inputTokens: row.inputTokens,
          outputTokens: row.outputTokens,
          cacheReadTokens: row.cacheReadTokens,
          cacheWriteTokens: row.cacheWriteTokens,
          estimatedCost: reportCost(row),
          syncedAt: row.syncedAt.toISOString(),
        })),
        updatedAt: reports.length
          ? new Date(Math.max(...reports.map((row) => row.syncedAt.getTime()))).toISOString()
          : new Date().toISOString(),
      };
    },

    verifyMember(memberId, apiKey) {
      const member = loadMember(memberId);
      if (!member || member.isDemo || typeof apiKey !== 'string' || apiKey.length > 256 || !secretMatches(apiKey, member.secretHash)) {
        throw httpError(401, '身份凭证无效，请导入原账户身份');
      }
      const devices = stmtMemberDevices.all(memberId);
      const usage = db
        .prepare(`SELECT device_id AS deviceId, total_tokens AS totalTokens, direct_tokens AS directTokens FROM member_usage_day WHERE member_id = ?`)
        .all(memberId);
      const needsMigration = devices.length > 0 && devices.every((device) => !device.syncedHere && !device.mirrored);
      return {
        memberId: member.id,
        displayName: member.displayName,
        manifesto: member.manifesto,
        recommendedCollectorVersion: RECOMMENDED_COLLECTOR_VERSION,
        needsMigration,
        devices: devices.map((device) => ({
          id: device.id,
          clientVersion: device.clientVersion,
          lastSeenAt: device.lastSeenAt ? new Date(device.lastSeenAt).toISOString() : null,
          syncedHere: Boolean(device.syncedHere),
          upgradeStatus: collectorUpgradeStatus(device.clientVersion),
          totalTokens: usage.filter((d) => d.deviceId === device.id).reduce((sum, d) => sum + d.totalTokens, 0),
          directTokens: usage.filter((d) => d.deviceId === device.id).reduce((sum, d) => sum + d.directTokens, 0),
        })),
      };
    },

    getLeaderboard(rangeValue, toolValue, metricValue) {
      const reports = loadCurrentReports();
      return buildLeaderboardResponse(
        reports,
        normalizeRankRange(rangeValue),
        normalizeRankTool(toolValue),
        normalizeRankMetric(metricValue),
      );
    },

    getOverview() {
      const reports = loadCurrentReports();
      const usageDaysRows = stmtLoadAllUsageDays.all().map((row) => ({
        ...row,
        isDemo: Boolean(row.isDemo),
        totalTokens: Number(row.totalTokens),
      }));
      return buildOverviewResponse(reports, usageDaysRows);
    },

    getInsights(rangeValue, metricValue) {
      const reports = loadCurrentReports();
      return buildInsightsResponse(
        reports,
        normalizeRankRange(rangeValue),
        normalizeRankMetric(metricValue),
      );
    },

    getRecords() {
      const reports = loadCurrentReports();
      const usageDaysRows = stmtLoadAllUsageDays.all().map((row) => ({
        ...row,
        isDemo: Boolean(row.isDemo),
        totalTokens: Number(row.totalTokens),
      }));
      const membersById = new Map(
        stmtLoadAllMembers.all().map((m) => [m.id, { ...m, isDemo: Boolean(m.isDemo) }]),
      );
      return buildRecordsResponse(reports, usageDaysRows, membersById);
    },

    getMemberStats(memberId) {
      const member = loadMember(memberId);
      if (!member) {
        throw httpError(404, '没有找到这位使用者');
      }
      const reports = loadCurrentReports();
      const usageDays = stmtLoadUsageDays.all(memberId);
      const usageRanking = stmtLoadUsageRanking.all().map((row) => ({
        ...row,
        isDemo: Boolean(row.isDemo),
        totalTokens: Number(row.totalTokens),
      }));
      const stats = buildMemberStatsResponse(
        {
          ...member,
          joinedAt: new Date(member.joinedAt),
          updatedAt: new Date(member.updatedAt),
        },
        reports,
        usageDays,
        usageRanking,
      );
      const devices = stmtMemberDevices.all(memberId).filter((device) => device.active);
      return {
        ...stats,
        collection: {
          deviceCount: devices.length,
          upgradeDeviceCount: devices.filter((d) => !d.mirrored && collectorUpgradeStatus(d.clientVersion) === 'recommended').length,
          lastSyncedAt: devices.length
            ? new Date(Math.max(...devices.map((d) => Date.parse(d.lastSeenAt)))).toISOString()
            : null,
        },
        progress: buildMemberVoyageProgress(
          usageDays.map((day) => ({
            date: day.date,
            totalTokens: day.totalTokens,
            directTokens: day.directTokens,
          })),
          memberGoalSnapshot(member),
          shanghaiDate(),
          shanghaiDate(Date.parse(member.joinedAt)),
        ),
      };
    },

    setMemberGoal(memberId, request) {
      const member = loadMember(memberId);
      const apiKey = typeof request?.apiKey === 'string' ? request.apiKey.trim() : '';
      if (!member || member.isDemo || !apiKey || !secretMatches(apiKey, member.secretHash)) {
        throw httpError(401, '身份凭证无效，请在创建身份的这台设备上设置目标');
      }
      const periodDays = request?.periodDays;
      const dailyTargetTokens = request?.dailyTargetTokens;
      const legacyTargetTokens = request?.targetTokens;
      const hasDailyTarget = Number.isSafeInteger(dailyTargetTokens);
      const targetTokens = hasDailyTarget ? dailyTargetTokens * periodDays : Number(legacyTargetTokens);
      if (
        !Number.isSafeInteger(periodDays)
        || periodDays < 1
        || periodDays > 365
        || (hasDailyTarget && dailyTargetTokens < 10_000)
        || (hasDailyTarget && dailyTargetTokens > 1_000_000_000_000_000)
        || !Number.isSafeInteger(targetTokens)
        || targetTokens < 10_000 * periodDays
        || targetTokens > 1_000_000_000_000_000
      ) {
        throw httpError(400, '挑战天数需在 1 到 365 天之间，每日目标不能低于 1 万 Token');
      }

      const startedOn = shanghaiDate();
      const endsOn = shiftDate(startedOn, periodDays - 1);
      const nowIso = new Date().toISOString();
      db.prepare(
        `UPDATE rank_member SET goal_tokens = ?, goal_started_on = ?, goal_ends_on = ?, updated_at = ? WHERE id = ?`,
      ).run(targetTokens, startedOn, endsOn, nowIso, memberId);

      const usageDays = stmtLoadUsageDays.all(memberId);
      return {
        progress: buildMemberVoyageProgress(
          usageDays.map((day) => ({
            date: day.date,
            totalTokens: day.totalTokens,
            directTokens: day.directTokens,
          })),
          { targetTokens, startedOn, endsOn },
          startedOn,
          shanghaiDate(Date.parse(member.joinedAt)),
        ),
      };
    },

    createMember(request) {
      const displayName = cleanText(request?.displayName, 20);
      const manifesto = cleanText(request?.manifesto, 48) || DEFAULT_MANIFESTO;
      if (displayName.length < 2) {
        throw httpError(400, '昵称至少需要 2 个字');
      }
      const normalizedName = normalizeDisplayName(displayName);
      const existing = db.prepare(`SELECT id FROM rank_member WHERE display_name_normalized = ? LIMIT 1`).get(normalizedName);
      if (existing) {
        throw httpError(409, '这个昵称已经有人用了，换一个试试');
      }

      const memberId = randomUUID();
      const apiKey = `wzr_${randomBytes(24).toString('base64url')}`;
      const secretHash = createHash('sha256').update(apiKey).digest('hex');
      const nowIso = new Date().toISOString();
      try {
        db.prepare(`
          INSERT INTO rank_member (
            id, display_name, display_name_normalized, manifesto, secret_hash,
            is_demo, joined_at, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?)
        `).run(memberId, displayName, normalizedName, manifesto, secretHash, nowIso, nowIso, nowIso);
      } catch (err) {
        if (String(err?.message || '').includes('UNIQUE')) {
          throw httpError(409, '这个昵称已经有人用了，换一个试试');
        }
        throw err;
      }
      return { memberId, displayName, manifesto, apiKey };
    },

    collect(request) {
      const now = new Date();
      const nowMs = now.getTime();
      const syncedAt = now.toISOString();
      const payload = normalizeCollectRequest(request, nowMs);
      const member = loadMember(payload.memberId);
      if (!member || member.isDemo || !secretMatches(payload.apiKey, member.secretHash)) {
        throw httpError(401, '上报凭证无效，请重新生成接入命令');
      }

      return db.transaction(() => {
        db.prepare(`
          INSERT OR IGNORE INTO collector_device (
            device_key, member_id, client_version, last_snapshot_seq, last_snapshot_id,
            last_seen_at, active, synced_here, created_at, updated_at
          ) VALUES (?, ?, ?, 0, NULL, ?, 1, 1, ?, ?)
        `).run(payload.deviceId, payload.memberId, payload.clientVersion, syncedAt, syncedAt, syncedAt);

        const device = stmtLoadDevice.get(payload.deviceId, payload.memberId);
        if (!device) {
          throw httpError(409, '该设备标识已经绑定到其他账户');
        }

        const snapshotSeq = payload.snapshotSeq ?? Math.max(nowMs, device.lastSnapshotSeq + 1);
        const snapshotId = payload.snapshotId ?? randomUUID();

        if (snapshotSeq < device.lastSnapshotSeq) {
          return { ok: true, accepted: 0, syncedAt, stale: true };
        }
        if (snapshotSeq === device.lastSnapshotSeq) {
          if (snapshotId !== device.lastSnapshotId) {
            return { ok: true, accepted: 0, syncedAt, stale: true };
          }
          db.prepare(`
            UPDATE collector_device
            SET synced_here = 1, last_seen_at = ?, updated_at = ?
            WHERE device_key = ? AND member_id = ?
          `).run(syncedAt, syncedAt, payload.deviceId, payload.memberId);
          cleanupOldSnapshots(payload.memberId, payload.deviceId, snapshotSeq);
          syncDeviceUsageDays(payload.memberId, payload.deviceId, snapshotSeq, snapshotId, payload.windowStart, syncedAt, nowMs);
          return { ok: true, accepted: payload.rows.length, syncedAt };
        }

        const previousRows = device.lastSnapshotId
          ? stmtLoadSnapshotRows.all(payload.memberId, payload.deviceId, device.lastSnapshotSeq, device.lastSnapshotId)
          : [];
        const mergedRows = preserveSnapshotHistory(payload.rows, previousRows, payload.windowStart);

        const insertReport = db.prepare(`
          INSERT OR IGNORE INTO token_report (
            member_id, device_id, snapshot_seq, snapshot_id, report_date, tool, model,
            input_tokens, output_tokens, cache_read_tokens, cache_write_tokens,
            client_version, source, synced_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'collector', ?)
        `);
        mergedRows.forEach((row) => {
          insertReport.run(
            payload.memberId,
            payload.deviceId,
            snapshotSeq,
            snapshotId,
            row.date,
            row.tool,
            row.model,
            row.inputTokens,
            row.outputTokens,
            row.cacheReadTokens,
            row.cacheWriteTokens,
            payload.clientVersion,
            syncedAt,
          );
        });

        const storedRows = stmtLoadSnapshotRows.all(payload.memberId, payload.deviceId, snapshotSeq, snapshotId);
        if (!snapshotMatchesRows(mergedRows, storedRows)) {
          deleteSnapshot(payload.memberId, payload.deviceId, snapshotSeq, snapshotId);
          return { ok: true, accepted: 0, syncedAt, stale: true };
        }

        const updated = db.prepare(`
          UPDATE collector_device
          SET client_version = ?, last_snapshot_seq = ?, last_snapshot_id = ?,
              last_seen_at = ?, active = 1, synced_here = 1, updated_at = ?
          WHERE device_key = ? AND member_id = ? AND last_snapshot_seq = ?
        `).run(
          payload.clientVersion,
          snapshotSeq,
          snapshotId,
          syncedAt,
          syncedAt,
          payload.deviceId,
          payload.memberId,
          device.lastSnapshotSeq,
        );

        if (updated.changes === 0) {
          deleteSnapshot(payload.memberId, payload.deviceId, snapshotSeq, snapshotId);
          return { ok: true, accepted: 0, syncedAt, stale: true };
        }

        cleanupOldSnapshots(payload.memberId, payload.deviceId, snapshotSeq);
        syncDeviceUsageDays(payload.memberId, payload.deviceId, snapshotSeq, snapshotId, payload.windowStart, syncedAt, nowMs);
        return { ok: true, accepted: payload.rows.length, syncedAt };
      });
    },
  };
}
