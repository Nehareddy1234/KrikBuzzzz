import { Router } from 'express';
import type { Db } from './db.js';
import type { MatchBus, MatchMessage } from './events.js';
import type { Llm } from './llm.js';
import { ballsForCycle } from './balls.js';
import { buildFacts, n, type InningsFacts } from './stats.js';
import { allowedNumbers, ungroundedNumbers } from './grounding.js';

/** Up to 3 highlights, built straight from the facts (grounded by construction). */
export function highlightsFor(i: InningsFacts): string[] {
  const out: string[] = [];
  if (i.topScorer) {
    const b = i.batters.find((x) => x.name === i.topScorer!.name)!;
    out.push(`${b.name} top-scored with ${b.runs} off ${b.balls} balls (${n(b.fours, 'four')}, ${n(b.sixes, 'six', 'sixes')}).`);
  }
  if (i.bestBowler && i.bestBowler.wickets > 0)
    out.push(`${i.bestBowler.name} led the attack with ${i.bestBowler.wickets}/${i.bestBowler.runs} from ${i.bestBowler.overs} overs.`);
  if (i.biggestOver) out.push(`The biggest over was over ${i.biggestOver.over}, bowled by ${i.biggestOver.bowler}: ${i.biggestOver.runs} runs.`);
  if (out.length < 3) out.push(`${i.battingTeam} hit ${n(i.fours, 'four')} and ${n(i.sixes, 'six', 'sixes')}, with ${i.extras.total} extras.`);
  return out.slice(0, 3);
}

export function templateSummary(i: InningsFacts, result: string | null): string {
  const base = `${i.battingTeam} made ${i.runs}/${i.wickets} in ${i.overs} overs at a run rate of ${i.runRate}.`;
  return result ? `${base} ${result}.` : base;
}

const SYSTEM = `Write a 2-sentence summary of a T20 innings for fans, using ONLY the JSON facts.
Every number and name you use must appear in the facts. No outside knowledge, no records, no predictions. Output the summary text only.`;

/**
 * G2: when an innings ends, store and broadcast a summary + 3 highlights.
 * Highlights are deterministic; the prose summary comes from the LLM if it passes the number check.
 */
export class InningsSummaryService {
  /** `hasAudience`: the demo match never stops, so with nobody watching a summary uses the template and no quota. */
  constructor(private db: Db, private bus: MatchBus, private llm: Llm | null, private hasAudience: () => boolean = () => true) {
    bus.on('match', (matchId: string, msg: MatchMessage & Record<string, any>) => {
      if (msg.type === 'innings_end') void this.summarize(matchId, msg.cycle, msg.innings).catch(logErr);
      if (msg.type === 'match_end') void this.summarize(matchId, msg.cycle, 2).catch(logErr);
    });
  }

  async summarize(matchId: string, cycle: number, innings: number) {
    const { rows: [m] } = await this.db.query('SELECT * FROM matches WHERE id = $1', [matchId]);
    if (!m) return null;
    const facts = buildFacts({ ...m, result: m.cycle === cycle ? m.result : null }, await ballsForCycle(this.db, matchId, cycle));
    const inn = facts.innings.find((i) => i.innings === innings);
    if (!inn) return null;
    const result = innings === 2 ? facts.match.result : null;
    const highlights = highlightsFor(inn);
    let summary = templateSummary(inn, result);
    let source: 'llm' | 'template' = 'template';
    if (this.llm?.enabled && this.hasAudience()) {
      try {
        const given = { innings: inn, result };
        const text = (await this.llm.complete({ system: SYSTEM, user: JSON.stringify(given), maxTokens: 150, timeoutMs: 6000, temperature: 0.5 })).trim();
        if (text && text.length < 500 && !ungroundedNumbers(text, allowedNumbers(given)).length) { summary = text; source = 'llm'; }
      } catch (e) {
        console.warn('[summary] LLM failed, using template:', (e as Error).message);
      }
    }
    const { rows } = await this.db.query(
      `INSERT INTO innings_summaries (match_id, cycle, innings, summary, highlights, source) VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (match_id, cycle, innings) DO NOTHING RETURNING *`,
      [matchId, cycle, innings, summary, JSON.stringify(highlights), source]);
    if (!rows[0]) return null; // already summarized
    const dto = summaryDto(rows[0]);
    this.bus.publish(matchId, { type: 'innings_summary', ...dto });
    return dto;
  }
}

const logErr = (e: unknown) => console.error('[summary]', e);

const summaryDto = (r: any) => ({
  cycle: r.cycle, innings: r.innings, summary: r.summary,
  highlights: typeof r.highlights === 'string' ? JSON.parse(r.highlights) : r.highlights,
  source: r.source, createdAt: new Date(r.created_at).toISOString(),
});

export function summaryRouter(db: Db) {
  const r = Router();
  r.get('/:id/summaries', async (req, res) => {
    const { rows } = await db.query(
      'SELECT * FROM innings_summaries WHERE match_id = $1 ORDER BY cycle DESC, innings DESC LIMIT 20', [String(req.params.id)]);
    res.json({ summaries: rows.map(summaryDto) });
  });
  return r;
}
