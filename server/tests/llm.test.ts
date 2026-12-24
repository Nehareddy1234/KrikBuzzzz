import { afterEach, describe, expect, it, vi } from 'vitest';
import { FallbackLlm, LlmRateLimitError, OpenAiCompatibleLlm, createLlms, type Llm } from '../src/llm.js';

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
});
