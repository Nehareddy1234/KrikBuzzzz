import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import request from 'supertest';
import { createDb, type Db } from '../src/db.js';
import { createApp } from '../src/app.js';
import { MatchBus } from '../src/events.js';
import { Simulator } from '../src/simulator.js';
import type { Llm, LlmRequest } from '../src/llm.js';
import { LlmRateLimitError } from '../src/llm.js';
import type { ApiBall } from '../src/balls.js';
import { allowedNumbers, numbersIn, ungroundedNumbers } from '../src/grounding.js';
import { CommentaryWorker, acceptLine, parseBatch, templateLine } from '../src/commentary.js';
import { AskService, REFUSAL, answerByRules } from '../src/ask.js';
import { InningsSummaryService, highlightsFor } from '../src/summary.js';
import { loadFacts } from '../src/stats.js';
import { SlidingWindowLimiter } from '../src/ratelimit.js';

class FakeLlm implements Llm {
  enabled = true;
  calls: LlmRequest[] = [];
  constructor(public reply: (req: LlmRequest) => string | Promise<string>) {}
  async complete(req: LlmRequest) { this.calls.push(req); return this.reply(req); }
}

const ball = (over: Partial<ApiBall> = {}): ApiBall => ({
  type: 'ball', matchId: 'demo', seq: 7, cycle: 1, innings: 1, batting_team: 'Mumbai Mavericks', over: 3, ball_in_over: 2,
  batter: 'R. Iyer', non_striker: 'A. Kulkarni', bowler: 'M. Pillai', runs_bat: 4, extras: 0, extra_type: null, is_legal: true,
  is_wicket: false, wicket_kind: null, dismissed: null, total_runs: 31, total_wickets: 1, legal_balls: 14, commentary: null,
  createdAt: new Date().toISOString(), ...over,
});

describe('grounding', () => {
  it('extracts canonical numbers', () => {
    expect([...numbersIn('45/2 after 12.30 overs, RR 8.50')]).toEqual(['45', '2', '12.3', '8.5']);
  });
  it('flags numbers not in the facts', () => {
    const allowed = allowedNumbers({ runs: 45, overs: '12.3' });
    expect(ungroundedNumbers('45 runs in 12 overs', allowed)).toEqual([]);
    expect(ungroundedNumbers('45 runs with 3 sixes', allowed)).toEqual(['3']);
  });
});

describe('commentary lines', () => {
  it('templates every kind of delivery from ball data only', () => {
    expect(templateLine(ball())).toMatch(/^M\. Pillai to R\. Iyer, FOUR!/);
    expect(templateLine(ball({ runs_bat: 0, is_wicket: true, wicket_kind: 'bowled', dismissed: 'R. Iyer', total_wickets: 2 }))).toMatch(/OUT! R\. Iyer is bowled\. Mumbai Mavericks 31\/2/);
    expect(templateLine(ball({ runs_bat: 0, extras: 1, extra_type: 'wide', is_legal: false }))).toMatch(/wide/);
    for (const b of [ball(), ball({ runs_bat: 6 }), ball({ runs_bat: 0, extras: 2, extra_type: 'bye' })])
      expect(acceptLine(templateLine(b), b)).not.toBeNull();
  });

  it('rejects model lines with invented numbers or multiple lines', () => {
    const b = ball();
    expect(acceptLine('Iyer cracks Pillai for FOUR, 31/1 now!', b)).toBe('Iyer cracks Pillai for FOUR, 31/1 now!');
    expect(acceptLine('Iyer reaches 50 with a four!', b)).toBeNull(); // 50 is not in the ball
    expect(acceptLine('"Glorious four by Iyer."', b)).toBe('Glorious four by Iyer.');
    expect(acceptLine('x'.repeat(200), b)).toBeNull();
    const dotBall = ball({ runs_bat: 0 });
    // Seen live: a dot ball described as a wicket
    expect(acceptLine('M. Pillai bowls, R. Iyer is out for zero, score remains 31/1.', dotBall)).toBeNull();
    expect(acceptLine('M. Pillai bowls, R. Iyer takes a single.', dotBall)).toBeNull();
    expect(acceptLine('M. Pillai beats R. Iyer outside off, dot ball.', dotBall)).not.toBeNull();
    expect(acceptLine('M. Pillai to R. Iyer, dot ball.', b)).toBeNull();
    const wkt = ball({ runs_bat: 0, is_wicket: true, wicket_kind: 'bowled', dismissed: 'R. Iyer', total_wickets: 2 });
    expect(acceptLine('R. Iyer is bowled by M. Pillai, 31/2!', wkt)).not.toBeNull();
    expect(acceptLine('M. Pillai to R. Iyer, 31/2.', wkt)).toBeNull();
    expect(acceptLine('R. Iyer delivers to the rope.', b)).toBeNull(); // the batter doesn't bowl
    expect(acceptLine('M. Pillai hits four.', b)).toBeNull(); // the bowler doesn't bat
    expect(acceptLine('M. Pillai bowls, R. Iyer hits a four.', b)).not.toBeNull();
  });
});

describe('batched commentary', () => {
  const a = ball({ seq: 1 });
  const dot = ball({ seq: 2, batter: 'A. Kulkarni', runs_bat: 0 });

  it('matches lines to balls and drops wrong, mixed-up or unknown ones', () => {
    expect([...parseBatch('1|Iyer finds the rope for four!\n2|Pillai keeps Kulkarni quiet.\n9|Who is this?', [a, dot])])
      .toEqual([[1, 'Iyer finds the rope for four!'], [2, 'Pillai keeps Kulkarni quiet.']]);
    expect(parseBatch('2|Kulkarni smashes a four!', [a, dot]).size).toBe(0); // ball 1's boundary
    expect(parseBatch('2|Iyer defends solidly.', [a, dot]).size).toBe(0); // ball 1's batter
    expect(parseBatch('2|Kulkarni is OUT!', [a, dot]).size).toBe(0);
  });

  /** A worker over a fake DB: feed balls in, read published commentary out. */
  const rig = (llm: Llm, opts = {}) => {
    const bus = new MatchBus();
    const out: any[] = [];
    bus.on('match', (_id, m) => { if (m.type === 'commentary') out.push(m); });
    const worker = new CommentaryWorker({ query: async () => ({ rows: [{}] }) } as unknown as Db, bus, llm, opts);
    return { out, worker, bowl: (seq: number) => bus.publish('demo', ball({ seq }) as any) };
  };
  const echo = () => new FakeLlm((r) => JSON.parse(r.user).map((b: any) => `${b.id}|${b.batter} finds the rope.`).join('\n'));

  it('covers every ball with few requests', async () => {
    const llm = echo();
    const { out, worker, bowl } = rig(llm, { minGapMs: 100 });
    for (let s = 1; s <= 6; s++) bowl(s);
    await worker.idle();
    expect(llm.calls).toHaveLength(2); // ball 1 at once, 2-6 together after the gap
    expect(out.map((m) => [m.seq, m.source])).toEqual([1, 2, 3, 4, 5, 6].map((s) => [s, 'llm']));
  });

  it('stops calling the provider for as long as a 429 asks, using templates', async () => {
    const llm = new FakeLlm(() => { throw new LlmRateLimitError('429', 60_000); });
    const { out, worker, bowl } = rig(llm);
    for (let s = 1; s <= 4; s++) { bowl(s); await worker.idle(); }
    expect(llm.calls).toHaveLength(1);
    expect(out.map((m) => m.source)).toEqual(Array(4).fill('template'));
  });

  it('spends no quota when nobody is watching', async () => {
    const llm = echo();
    const { out, worker, bowl } = rig(llm, { hasAudience: () => false });
    bowl(1); await worker.idle();
    expect(llm.calls).toHaveLength(0);
    expect(out[0].source).toBe('template');
  });
});

describe('AI on a live match', () => {
  let db: Db;
  let sim: Simulator;
  const bus = new MatchBus();
  const published: any[] = [];
  let llmMode: 'good' | 'invent' | 'fail' | 'slow' = 'good';
  const llm = new FakeLlm(async (req) => {
    if (llmMode === 'fail') throw new Error('503');
    if (llmMode === 'slow') await new Promise((r) => setTimeout(r, 300));
    return JSON.parse(req.user).map((b: any) => `${b.id}|${llmMode === 'invent' ? `${b.batter} brings up 100 in style!` : `${b.bowler} to ${b.batter}, ${b.wicket ? "OUT! " : ""}score now ${b.score_after}.`}`).join('\n');
  });
  let worker: CommentaryWorker;

  beforeAll(async () => {
    db = await createDb({ memory: true });
    sim = new Simulator(db, bus, { matchId: 'demo', intervalMs: 1000, overs: 2, breakTicks: 50 });
    await sim.init();
    bus.on('match', (_id, m) => published.push(m));
    worker = new CommentaryWorker(db, bus, llm);
  }, 30000);
  afterAll(async () => { await worker.idle(); await db.close(); });

  it('commentary never blocks the feed: the ball is published before the LLM answers', async () => {
    llmMode = 'slow';
    const t = performance.now();
    const b = await sim.step();
    expect(performance.now() - t).toBeLessThan(250);
    const ballIdx = published.findIndex((m) => m.type === 'ball' && m.seq === b!.seq);
    expect(published.findIndex((m) => m.type === 'commentary' && m.seq === b!.seq)).toBe(-1); // not yet
    await worker.idle();
    const cIdx = published.findIndex((m) => m.type === 'commentary' && m.seq === b!.seq);
    expect(cIdx).toBeGreaterThan(ballIdx);
    expect(published[cIdx].source).toBe('llm');
  });

  it('stores one grounded line per ball; invented numbers and failures fall back to the template', async () => {
    llmMode = 'invent';
    const invented = await sim.step();
    await worker.idle();
    llmMode = 'fail';
    const failed = await sim.step();
    await worker.idle();
    llmMode = 'good';
    for (let i = 0; i < 5; i++) await sim.step();
    await worker.idle();
    const { rows } = await db.query('SELECT seq, commentary FROM balls ORDER BY seq');
    rows.forEach((r: any) => expect(r.commentary).toBeTruthy());
    const bySeq = (s: number) => published.find((m) => m.type === 'commentary' && m.seq === s);
    expect(bySeq(invented!.seq).source).toBe('template');
    expect(bySeq(invented!.seq).text).not.toMatch(/100/);
    expect(bySeq(failed!.seq).source).toBe('template');
    // exactly one commentary per ball
    const seqs = published.filter((m) => m.type === 'commentary').map((m) => m.seq);
    expect(new Set(seqs).size).toBe(seqs.length);
    // replay carries the stored line
    const replayed = (await db.query('SELECT commentary FROM balls WHERE seq = $1', [invented!.seq])).rows[0];
    expect(replayed.commentary).toBe(bySeq(invented!.seq).text);
  });

  it('answers common questions from the data with rules (no LLM)', async () => {
    const facts = (await loadFacts(db, 'demo'))!;
    const inn = facts.innings[0];
    const top = [...inn.batters].sort((a, b) => b.runs - a.runs || a.balls - b.balls)[0];
    const ask = new AskService(db, null);
    expect((await ask.ask('demo', 'Who is the top scorer?'))!).toMatchObject({ source: 'rules' });
    expect((await ask.ask('demo', 'Who is the top scorer?'))!.answer).toContain(`${top.name} with ${top.runs} off ${top.balls}`);
    expect((await ask.ask('demo', "what's the score"))!.answer).toContain(`${inn.runs}/${inn.wickets} after ${inn.overs} overs`);
    const iyer = inn.batters.find((b) => b.name === 'R. Iyer')!;
    expect((await ask.ask('demo', 'How many runs has Iyer scored?'))!.answer).toContain(`R. Iyer has ${iyer.runs} off ${iyer.balls}`);
    for (const q of ['who is the best bowler', 'how many sixes', 'extras?', 'run rate', 'who is batting', 'partnership', 'biggest over'])
      expect(answerByRules(q, facts), q).not.toBeNull();
    expect(answerByRules('describe how the batting side is doing overall', facts) ?? '').not.toMatch(/at the crease/);
  });

  it('rules never answer a different question than the one asked', async () => {
    const ask = new AskService(db, null);
    // Seen live: these got the team score and a count of sixes
    for (const q of ['How many runs did Virat Kohli score?', 'how many runs did kohli score', 'Who hit the longest six in metres?', 'How fast was the last ball in km/h?', 'How many wickets has Bumrah taken?'])
      expect((await ask.ask('demo', q))!, q).toEqual({ answer: REFUSAL, source: 'refusal' });
    for (const q of ["What's the score?", 'What is the current run rate?', 'Who has the most wickets?', 'how many wickets have fallen?', 'How many runs has R. Iyer scored?', 'Who is the best bowler in the first innings?', "What's the required rate?", 'how many fours have been hit?', 'What is the target?', 'who got out last?', 'Who won the match?', 'Which bowler has bowled the most dot balls?', 'How many extras have been given?'])
      expect((await ask.ask('demo', q))!.source, q).toBe('rules');
  });

  it('refuses the future and anything the data cannot answer', async () => {
    const ask = new AskService(db, null);
    expect((await ask.ask('demo', 'Who will win?'))!.source).toBe('refusal');
    expect((await ask.ask('demo', "What's the weather in Mumbai?"))!.source).toBe('refusal');
    expect((await ask.ask('demo', "How many centuries does Iyer have in his career?"))!.answer).not.toMatch(/\d/);
    expect((await ask.ask('demo', 'What did the captain eat for breakfast?'))!).toEqual({ answer: REFUSAL, source: 'refusal' });
  });

  it('uses the LLM for other questions but rejects invented numbers and names', async () => {
    const facts = (await loadFacts(db, 'demo'))!;
    const good = new FakeLlm(() => JSON.stringify({ answerable: true, answer: `${facts.innings[0].battingTeam} have ${facts.innings[0].runs} runs.` }));
    expect((await new AskService(db, good).ask('demo', 'how are mumbai doing overall?'))!.source).toBe('llm');
    expect(good.calls[0].user).toContain('<question>how are mumbai doing overall?</question>');
    const inventsNumber = new FakeLlm(() => JSON.stringify({ answerable: true, answer: 'They have scored 9999 runs.' }));
    expect((await new AskService(db, inventsNumber).ask('demo', 'how are mumbai doing overall?'))!.source).toBe('refusal');
    const inventsName = new FakeLlm(() => JSON.stringify({ answerable: true, answer: 'V. Kohli is batting well.' }));
    expect((await new AskService(db, inventsName).ask('demo', 'how are mumbai doing overall?'))!.source).toBe('refusal');
    const declines = new FakeLlm(() => JSON.stringify({ answerable: false, answer: '' }));
    expect((await new AskService(db, declines).ask('demo', 'what is the stadium capacity'))!.source).toBe('refusal');
  });

  it('POST /ask follows the contract', async () => {
    const app = createApp(db, new Map([['demo', sim]]), { ask: { service: new AskService(db, null), limiter: new SlidingWindowLimiter(3, 60_000) } });
    const res = await request(app).post('/api/matches/demo/ask').send({ question: 'who is the top scorer?' });
    expect(res.status).toBe(200);
    expect(res.body.answer).toEqual(expect.any(String));
    expect((await request(app).post('/api/matches/demo/ask').send({ question: '' })).status).toBe(400);
    expect((await request(app).post('/api/matches/nope/ask').send({ question: 'score?' })).status).toBe(404);
    expect((await request(app).post('/api/matches/demo/ask').send({ question: 'score?' })).status).toBe(200); // 3rd counted
    expect((await request(app).post('/api/matches/demo/ask').send({ question: 'score?' })).status).toBe(429); // 4th in a minute
  });

  it('writes an innings summary with 3 grounded highlights when an innings ends', async () => {
    llmMode = 'good';
    const summaryLlm = new FakeLlm(() => 'They scored 777 runs.'); // invented: must fall back to the template
    const svc = new InningsSummaryService(db, bus, summaryLlm);
    for (let i = 0; i < 200 && !published.some((m) => m.type === 'innings_end'); i++) await sim.step();
    await new Promise((r) => setTimeout(r, 100));
    const ev = published.find((m) => m.type === 'innings_summary' && m.innings === 1);
    expect(ev).toBeTruthy();
    expect(ev.highlights).toHaveLength(3);
    expect(ev.source).toBe('template');
    expect(ev.summary).not.toContain('777');
    const facts = (await loadFacts(db, 'demo'))!;
    expect(ev.highlights).toEqual(highlightsFor(facts.innings[0]));
    expect(await svc.summarize('demo', 1, 1)).toBeNull(); // idempotent
    const app = createApp(db, new Map([['demo', sim]]));
    expect((await request(app).get('/api/matches/demo/summaries')).body.summaries[0]).toMatchObject({ innings: 1, cycle: 1 });
    await worker.idle();
  });

  it('innings summaries spend no quota when nobody is watching', async () => {
    const llm = new FakeLlm(() => 'A fine innings.');
    const complete = vi.spyOn(llm, 'complete');
    await db.query("DELETE FROM innings_summaries WHERE match_id = 'demo'");
    const out = await new InningsSummaryService(db, new MatchBus(), llm, () => false).summarize('demo', 1, 1);
    expect(out).toMatchObject({ source: 'template' });
    expect(complete).not.toHaveBeenCalled();
  });
});
