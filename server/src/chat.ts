import { Router } from 'express';
import { z } from 'zod';
import type { Db } from './db.js';
import type { MatchBus } from './events.js';
import type { Moderator } from './moderation.js';
import type { RateLimiter } from './ratelimit.js';
import { requireAuth } from './auth.js';
import { config } from './config.js';

const chatDto = (r: any) => ({
  id: r.id, matchId: r.match_id, userId: r.user_id, name: r.name, text: r.text,
  createdAt: new Date(r.created_at).toISOString(),
});

const postSchema = z.object({
  text: z.string().transform((s) => s.replace(/[\u0000-\u0008\u000B-\u001F\u007F]/g, '').trim())
    .pipe(z.string().min(1, 'Message is empty').max(config.chat.maxLength, `Max ${config.chat.maxLength} characters`)),
});

/**
 * POST /:id/chat pipeline, cheapest check first:
 *   auth → validate → rate limit (429) → moderation (422) → store → broadcast {type:"chat"}.
 * Rate limiting runs before moderation, so a spammer can't burn LLM calls; blocked attempts still count.
 */
export function chatRouter(db: Db, bus: MatchBus, moderator: Moderator, limiter: RateLimiter) {
  const r = Router();

  r.post('/:id/chat', requireAuth, async (req, res) => {
    const matchId = String(req.params.id);
    const parsed = postSchema.safeParse(req.body ?? {});
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message, code: 'INVALID_MESSAGE' });
    const { rows: [m] } = await db.query('SELECT id FROM matches WHERE id = $1', [matchId]);
    if (!m) return res.status(404).json({ error: 'Match not found' });

    const rate = await limiter.hit(`${req.user!.id}:${matchId}`);
    if (!rate.allowed) {
      res.setHeader('Retry-After', String(Math.ceil(rate.retryAfterMs / 1000)));
      return res.status(429).json({
        error: `Slow down: max ${config.chat.rateLimit} messages per ${config.chat.rateWindowMs / 1000} seconds`,
        code: 'RATE_LIMITED', retryAfterMs: rate.retryAfterMs,
      });
    }

    const verdict = await moderator.check(parsed.data.text);
    if (!verdict.allowed)
      return res.status(422).json({ error: 'Message blocked by moderation', code: 'MODERATION_BLOCKED', reason: verdict.reason });

    const { rows: [row] } = await db.query(
      `INSERT INTO chat_messages (match_id, user_id, text) VALUES ($1, $2, $3) 
       RETURNING id, match_id, user_id, text, created_at, (SELECT name FROM users WHERE id = $2) AS name`, // not the token's name, which may be old
      [matchId, req.user!.id, parsed.data.text]);
    const message = chatDto(row);
    bus.publish(matchId, { type: 'chat', message });
    res.status(201).json({ message });
  });

  /** History, newest last. `?before=<id>` pages backwards. */
  r.get('/:id/chat', async (req, res) => {
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 50));
    const before = req.query.before === undefined ? null : Number(req.query.before);
    if (before !== null && !Number.isInteger(before)) return res.status(400).json({ error: 'before must be an integer' });
    const { rows } = await db.query(
      `SELECT c.id, c.match_id, c.user_id, u.name, c.text, c.created_at
       FROM chat_messages c JOIN users u ON u.id = c.user_id
       WHERE c.match_id = $1 AND ($2::int IS NULL OR c.id < $2::int)
       ORDER BY c.id DESC LIMIT $3`,
      [String(req.params.id), before, limit]);
    res.json({ messages: rows.reverse().map(chatDto) });
  });

  return r;
}
