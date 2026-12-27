import { afterEach, describe, expect, it, vi } from 'vitest';
import { FallbackLlm, LlmRateLimitError, OpenAiCompatibleLlm, createLlms, type Llm } from '../src/llm.js';
import { failureReason } from '../src/commentary.js';

const reply = (content: string) => vi.fn(async (_url: string, _init: RequestInit) => new Response(JSON.stringify({ choices: [{ message: { content } }] })));
const sent = (f: ReturnType<typeof reply>) => JSON.parse(f.mock.calls[0][1].body as string);
afterEach(() => vi.unstubAllGlobals());

describe('LLM client', () => {
  it('gives reasoning models low effort and token headroom', async () => {
    const f = reply('ok'); vi.stubGlobal('fetch', f);
    await new OpenAiCompatibleLlm('http://llm.test/v1', 'k', 'openai/gpt-oss-20b').complete({ system: 's', user: 'u', maxTokens: 100 });
    expect(sent(f)).toMatchObject({ reasoning_effort: 'low', max_tokens: 700 });
  });
  it('sends no reasoning options to other models', async () => {
    const f = reply('ok'); vi.stubGlobal('fetch', f);
    await new OpenAiCompatibleLlm('http://llm.test/v1', 'k', 'other').complete({ system: 's', user: 'u', maxTokens: 100 });
    expect(sent(f).max_tokens).toBe(100);
    expect(sent(f)).not.toHaveProperty('reasoning_effort');
  });
  it('treats an empty reply as a failure so callers use their fallback', async () => {
    vi.stubGlobal('fetch', reply(''));
    await expect(new OpenAiCompatibleLlm('http://llm.test/v1', 'k', 'm').complete({ system: 's', user: 'u' })).rejects.toThrow('no content');
  });
});

describe('several providers', () => {
  const req = { system: 's', user: 'u' };
  const ok = (text: string): Llm => ({ enabled: true, complete: async () => text });
  const fails = (e: Error): Llm => ({ enabled: true, complete: async () => { throw e; } });
  const limited = (ms: number) => fails(new LlmRateLimitError('429', ms));

  it('falls through to the next provider, skipping ones with no key', async () => {
    const off: Llm = { enabled: false, complete: async () => 'never' };
    expect(await new FallbackLlm([off, limited(1000), fails(new Error('500')), ok('answer')]).complete(req)).toBe('answer');
    expect(new FallbackLlm([off]).enabled).toBe(false);
  });
  it('counts as rate limited only when every provider is, waiting for the soonest', async () => {
    await expect(new FallbackLlm([limited(9000), limited(4000)]).complete(req)).rejects.toMatchObject({ retryAfterMs: 4000 });
    const mixed = new FallbackLlm([limited(9000), fails(new Error('500'))]).complete(req);
    await expect(mixed).rejects.not.toBeInstanceOf(LlmRateLimitError);
  });
  it('does not call a rate-limited provider again until its wait is over', async () => {
    const f = vi.fn(async () => new Response('slow down', { status: 429, headers: { 'retry-after': '864' } }));
    vi.stubGlobal('fetch', f);
    const llm = new OpenAiCompatibleLlm('http://llm.test/v1', 'k', 'm');
    await expect(llm.complete(req)).rejects.toMatchObject({ retryAfterMs: 864_000 });
    await expect(llm.complete(req)).rejects.toBeInstanceOf(LlmRateLimitError);
    expect(f).toHaveBeenCalledTimes(1);
  });
  it('keeps commentary off the quota that Ask and moderation use first', async () => {
    const f = reply('ok'); vi.stubGlobal('fetch', f);
    const base = { baseUrl: 'http://groq.test', apiKey: 'k1', model: 'small', askModel: 'big', commentaryRpm: 4, second: { baseUrl: 'http://gem.test', apiKey: '', model: 'gemini-x' } };
    const used = async (c: typeof base) => {
      f.mockClear();
      const { commentary, interactive } = createLlms(c);
      await commentary.complete(req); await interactive.complete(req);
      return f.mock.calls.map((call) => JSON.parse(call[1].body as string).model);
    };
    expect(await used(base)).toEqual(['small', 'big']);
    expect(await used({ ...base, second: { ...base.second, apiKey: 'k2' } })).toEqual(['gemini-x', 'big']);
  });
  it('waits longer after each 429 when the provider gives no wait time', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('quota', { status: 429 })));
    const now = vi.spyOn(Date, 'now');
    try {
      const llm = new OpenAiCompatibleLlm('http://llm.test/v1', 'k', 'm');
      for (const [at, wait] of [[0, 30_000], [40_000, 60_000], [200_000, 120_000]]) {
        now.mockReturnValue(at);
        await expect(llm.complete(req)).rejects.toMatchObject({ retryAfterMs: wait });
      }
    } finally { now.mockRestore(); }
  });
  it('commentary falls back to the small model when the second provider fails', async () => {
    const f = vi.fn(async (url: any, _init?: any) => String(url).includes('gem')
      ? new Response('bad key AIza-secret', { status: 400 })
      : new Response(JSON.stringify({ choices: [{ message: { content: 'line' } }] })));
    vi.stubGlobal('fetch', f);
    const { commentary } = createLlms({ baseUrl: 'http://groq.test', apiKey: 'k1', model: 'small', askModel: 'big', commentaryRpm: 4, second: { baseUrl: 'http://gem.test', apiKey: 'k2', model: 'gemini-x' } });
    expect(await commentary.complete(req)).toBe('line');
    expect(f.mock.calls.map((c) => JSON.parse(c[1].body).model)).toEqual(['gemini-x', 'small']);
  });
  it('reports why commentary failed without leaking the provider message', () => {
    expect(failureReason(new Error('LLM HTTP 400: bad key AIza-secret'))).toBe('HTTP 400');
    expect(failureReason(new Error('secret account detail'))).toBe('request failed');
  });
});
