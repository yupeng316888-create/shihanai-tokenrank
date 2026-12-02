import express from 'express';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { httpError } from './rank-utils.mjs';

const uuid = z.string().uuid();
const text = (min, max) => z.string().trim().min(min).max(max);
const postInput = z
  .object({
    title: text(2, 100),
    body: text(5, 3000),
    category: z.enum(['经验', '提问', '作品']),
    requestId: uuid,
  })
  .strict();
const commentInput = z
  .object({
    body: text(1, 1000),
    requestId: uuid,
  })
  .strict();

const parse = (schema, value) => {
  const r = schema.safeParse(value);
  if (!r.success) throw httpError(400, '输入格式不正确，请检查长度和必填项');
  return r.data;
};

const publicPost = (r) =>
  r && {
    id: r.id,
    memberId: r.member_id,
    displayName: r.display_name,
    title: r.title,
    body: r.body,
    category: r.category,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    comments: Number(r.comments || 0),
  };

const publicComment = (r) => ({
  id: r.id,
  memberId: r.member_id,
  displayName: r.display_name,
  body: r.body,
  createdAt: r.created_at,
});

function createRateLimiter(limit = 30, windowMs = 60_000) {
  const hits = new Map();
  return (req, res, next) => {
    const now = Date.now();
    const key = req.ip || 'local';
    const list = (hits.get(key) || []).filter((ts) => now - ts < windowMs);
    if (list.length >= limit) {
      res.status(429).json({ error: '操作过于频繁，请稍后再试' });
      return;
    }
    list.push(now);
    hits.set(key, list);
    if (hits.size > 2000) {
      for (const [k, v] of hits) {
        if (!v.some((ts) => now - ts < windowMs)) hits.delete(k);
      }
    }
    next();
  };
}

export function createCommunityRouter({ db, rankService, writes }) {
  const router = express.Router();
  const limitMiddleware = writes || createRateLimiter();

  const handle = (fn) => async (req, res) => {
    try {
      await fn(req, res);
    } catch (e) {
      res.status(e.status || 503).json({
        error: e.status ? e.message : '交流服务暂不可用，请稍后重试',
      });
    }
  };

  const verify = (req) => {
    const memberId = parse(uuid, req.get('x-rank-member'));
    const apiKey = req.get('authorization')?.replace(/^Bearer /, '');
    if (!apiKey || apiKey.length > 256) throw httpError(401, '请先加入或导入榜单身份');
    return rankService.verifyMember(memberId, apiKey);
  };

  const write = (fn) => [limitMiddleware, handle(fn)];

  router.get(
    '/posts',
    handle((req, res) => {
      const q = parse(z.string().max(100).default(''), req.query.q);
      const category = parse(z.enum(['all', '经验', '提问', '作品']).default('all'), req.query.category);
      const offset = parse(z.coerce.number().int().min(0).max(100000).default(0), req.query.offset);
      const pattern = `%${q.replace(/[\\%_]/g, '\\$&')}%`;
      const rows = db
        .prepare(
          `SELECT p.*, (SELECT count(*) FROM tr_comments c WHERE c.post_id=p.id AND c.hidden=0) AS comments
           FROM tr_posts p
           WHERE p.hidden=0 AND (?='all' OR category=?)
             AND (LOWER(title) LIKE LOWER(?) ESCAPE '\\' OR LOWER(body) LIKE LOWER(?) ESCAPE '\\')
           ORDER BY created_at DESC, id DESC LIMIT 21 OFFSET ?`,
        )
        .all(category, category, pattern, pattern, offset);
      res.json({
        items: rows.slice(0, 20).map(publicPost),
        hasMore: rows.length > 20,
      });
    }),
  );

  router.get(
    '/posts/:id',
    handle((req, res) => {
      const id = parse(uuid, req.params.id);
      const post = db.prepare('SELECT * FROM tr_posts WHERE id=? AND hidden=0').get(id);
      if (!post) throw httpError(404, '帖子不存在或已被作者收起');
      let offset = parse(z.coerce.number().int().min(0).max(100000).default(0), req.query.offset);
      if (req.query.comment !== undefined) {
        const commentId = parse(uuid, req.query.comment);
        const target = db
          .prepare('SELECT id,created_at FROM tr_comments WHERE id=? AND post_id=? AND hidden=0')
          .get(commentId, id);
        if (!target) throw httpError(404, '这条评论不存在或已被收起');
        const before = db
          .prepare('SELECT count(*) n FROM tr_comments WHERE post_id=? AND hidden=0 AND (created_at<? OR (created_at=? AND id<?))')
          .get(id, target.created_at, target.created_at, target.id);
        offset = Math.floor(Number(before.n) / 50) * 50;
      }
      const comments = db
        .prepare('SELECT * FROM tr_comments WHERE post_id=? AND hidden=0 ORDER BY created_at, id LIMIT 51 OFFSET ?')
        .all(id, offset);
      res.json({
        post: publicPost(post),
        comments: comments.slice(0, 50).map(publicComment),
        hasMore: comments.length > 50,
        offset,
      });
    }),
  );

  router.post(
    '/posts',
    ...write((req, res) => {
      const data = parse(postInput, req.body);
      const me = verify(req);
      const now = new Date().toISOString();
      db.prepare(
        'INSERT OR IGNORE INTO tr_posts(id,member_id,display_name,title,body,category,created_at,updated_at,request_id) VALUES (?,?,?,?,?,?,?,?,?)',
      ).run(randomUUID(), me.memberId, me.displayName, data.title, data.body, data.category, now, now, data.requestId);
      const created = db.prepare('SELECT * FROM tr_posts WHERE member_id=? AND request_id=?').get(me.memberId, data.requestId);
      res.status(201).json(publicPost(created));
    }),
  );

  router.post(
    '/posts/:id/comments',
    ...write((req, res) => {
      const id = parse(uuid, req.params.id);
      const data = parse(commentInput, req.body);
      const me = verify(req);
      const result = db
        .prepare(
          `INSERT OR IGNORE INTO tr_comments(id,post_id,member_id,display_name,body,created_at,request_id)
           SELECT ?,id,?,?,?,?,? FROM tr_posts WHERE id=? AND hidden=0`,
        )
        .run(randomUUID(), me.memberId, me.displayName, data.body, new Date().toISOString(), data.requestId, id);
      const row = db
        .prepare('SELECT * FROM tr_comments WHERE member_id=? AND request_id=? AND post_id=?')
        .get(me.memberId, data.requestId, id);
      if (!row && !result.changes) throw httpError(404, '帖子不存在或已被收起');
      res.status(201).json(publicComment(row));
    }),
  );

  for (const kind of ['posts', 'comments']) {
    router.patch(
      `/${kind}/:id`,
      ...write((req, res) => {
        const id = parse(uuid, req.params.id);
        const me = verify(req);
        const data = parse(z.object({ hidden: z.boolean() }).strict(), req.body);
        const r = db
          .prepare(`UPDATE tr_${kind} SET hidden=? WHERE id=? AND member_id=?`)
          .run(Number(data.hidden), id, me.memberId);
        if (!r.changes) throw httpError(404, '没有找到你发布的内容');
        res.json({ ok: true });
      }),
    );
  }

  router.post(
    '/posts/:id/report',
    ...write((req, res) => {
      const id = parse(uuid, req.params.id);
      const me = verify(req);
      const data = parse(z.object({ reason: text(2, 300) }).strict(), req.body);
      const p = db.prepare('SELECT id FROM tr_posts WHERE id=? AND hidden=0').get(id);
      if (!p) throw httpError(404, '帖子不存在');
      db.prepare('INSERT OR IGNORE INTO tr_reports(id,member_id,post_id,reason,created_at) VALUES (?,?,?,?,?)').run(
        randomUUID(),
        me.memberId,
        id,
        data.reason,
        new Date().toISOString(),
      );
      res.json({ ok: true });
    }),
  );

  router.get(
    '/me',
    handle((req, res) => {
      const me = verify(req);
      const profile = db.prepare('SELECT city FROM tr_profiles WHERE member_id=?').get(me.memberId);
      const notes = db.prepare('SELECT device_id,name,hidden FROM tr_devices WHERE member_id=?').all(me.memberId);
      const hiddenPosts = db
        .prepare('SELECT * FROM tr_posts WHERE member_id=? AND hidden=1 ORDER BY created_at DESC LIMIT 100')
        .all(me.memberId);
      const hiddenComments = db
        .prepare('SELECT * FROM tr_comments WHERE member_id=? AND hidden=1 ORDER BY created_at DESC LIMIT 100')
        .all(me.memberId);
      const followingRows = db.prepare('SELECT target_id FROM tr_follows WHERE member_id=?').all(me.memberId);

      res.json({
        ...me,
        city: profile?.city || '',
        hiddenPosts: hiddenPosts.map(publicPost),
        hiddenComments: hiddenComments.map((r) => ({ ...publicComment(r), postId: r.post_id })),
        following: followingRows.map((r) => r.target_id),
        devices: (me.devices || []).map((d) => {
          const n = notes.find((item) => item.device_id === d.id);
          return { ...d, name: n?.name || '', hidden: Boolean(n?.hidden) };
        }),
      });
    }),
  );

  router.put(
    '/me/profile',
    ...write((req, res) => {
      const data = parse(
        z.object({ city: z.string().trim().max(30).regex(/^[\p{L}\s·-]*$/u) }).strict(),
        req.body,
      );
      const me = verify(req);
      db.prepare(
        `INSERT INTO tr_profiles(member_id,display_name,city,updated_at) VALUES (?,?,?,?)
         ON CONFLICT(member_id) DO UPDATE SET city=excluded.city,display_name=excluded.display_name,updated_at=excluded.updated_at`,
      ).run(me.memberId, me.displayName, data.city, new Date().toISOString());
      res.json({ ok: true, city: data.city });
    }),
  );

  router.put(
    '/me/devices/:id',
    ...write((req, res) => {
      const data = parse(z.object({ name: z.string().trim().max(50), hidden: z.boolean() }).strict(), req.body);
      const me = verify(req);
      if (!(me.devices || []).some((d) => d.id === req.params.id)) throw httpError(404, '设备不属于当前账户');
      db.prepare(
        `INSERT INTO tr_devices(member_id,device_id,name,hidden) VALUES (?,?,?,?)
         ON CONFLICT(member_id,device_id) DO UPDATE SET name=excluded.name,hidden=excluded.hidden`,
      ).run(me.memberId, req.params.id, data.name, Number(data.hidden));
      res.json({ ok: true });
    }),
  );

  router.put(
    '/me/follows/:id',
    ...write((req, res) => {
      const target = parse(uuid, req.params.id);
      const data = parse(z.object({ following: z.boolean() }).strict(), req.body);
      const me = verify(req);
      if (target === me.memberId) throw httpError(400, '无需关注自己');
      if (data.following) {
        rankService.getMemberStats(target);
        db.prepare('INSERT OR IGNORE INTO tr_follows(member_id,target_id) VALUES (?,?)').run(me.memberId, target);
      } else {
        db.prepare('DELETE FROM tr_follows WHERE member_id=? AND target_id=?').run(me.memberId, target);
      }
      res.json({ ok: true });
    }),
  );

  return router;
}
