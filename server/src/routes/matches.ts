import { Router } from 'express';
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Simulator } from '../simulator.js';
import { requireAuth, requireRole } from '../auth.js';
import { ballsForCycle, ballsSince, loopStart } from '../balls.js';
import { computeScoreboard } from '../cricket/scoreboard.js';

async function getMatch(db: Db, id: string) {
  const { rows } = await db.query('SELECT * FROM matches WHERE id = $1', [id]);
  return rows[0] ?? null;
}

const matchDto = (m: any) => ({
  id: m.id, title: m.title, teamA: m.team_a, teamB: m.team_b, overs: m.overs,
  status: m.status, cycle: m.cycle, lastSeq: m.last_seq, result: m.result,
});

export function matchesRouter(db: Db, sims: Map<string, Simulator>) {
  const r = Router();

  r.get('/', async (_req, res) => {
    const { rows } = await db.query('SELECT * FROM matches ORDER BY created_at');
    res.json({ matches: rows.map(matchDto) });
  });

  r.get('/:id', async (req, res) => {
    const m = await getMatch(db, req.params.id);
    if (!m) return res.status(404).json({ error: 'Match not found' });
    res.json({ match: matchDto(m) });
  });

  r.get('/:id/balls', async (req, res) => {
    const since = Number(req.query.since ?? 0);
    if (!Number.isInteger(since) || since < 0) return res.status(400).json({ error: 'since must be a non-negative integer' });
    if (!(await getMatch(db, req.params.id))) return res.status(404).json({ error: 'Match not found' });
    res.json({ balls: await ballsSince(db, req.params.id, since || (await loopStart(db, req.params.id))) });
  });

  r.get('/:id/scoreboard', async (req, res) => {
    const m = await getMatch(db, req.params.id);
    if (!m) return res.status(404).json({ error: 'Match not found' });
    const balls = await ballsForCycle(db, m.id, m.cycle);
    res.json({ match: matchDto(m), scoreboard: computeScoreboard(balls, m.overs) });
  });

  const simSchema = z.object({
    action: z.enum(['start', 'stop', 'step', 'new_cycle']).default('step'),
    intervalMs: z.number().int().min(200).max(60000).optional(),
    count: z.number().int().min(1).max(200).optional(),
  });

  r.post('/:id/simulate', requireAuth, requireRole('admin'), async (req, res) => {
    const sim = sims.get(String(req.params.id));
    if (!sim) return res.status(404).json({ error: 'No simulator for this match' });
    const parsed = simSchema.safeParse(req.body ?? {});
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
    const { action, intervalMs, count = 1 } = parsed.data;
    const balls = [];
    if (action === 'start') sim.start(intervalMs);
    if (action === 'stop') sim.stop();
    if (action === 'new_cycle') await sim.newCycle();
    if (action === 'step') for (let i = 0; i < count; i++) { const b = await sim.step(); if (b) balls.push(b); }
    res.json({ ok: true, running: sim.running, intervalMs: sim.intervalMs, balls });
  });

  return r;
}
