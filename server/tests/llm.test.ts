import { afterEach, describe, expect, it, vi } from 'vitest';
import { OpenAiCompatibleLlm } from '../src/llm.js';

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
