import { config } from './config.js';

/**
 * Thin client for any OpenAI-compatible chat API: Groq, OpenRouter, Gemini (OpenAI endpoint),
 * Together, a local Ollama... Configured by LLM_BASE_URL / LLM_API_KEY / LLM_MODEL.
 * Every call has a hard timeout so AI never blocks the live path.
 */
export interface LlmRequest {
  system: string;
  user: string;
  json?: boolean;
  maxTokens?: number;
  temperature?: number;
  timeoutMs?: number;
}

export interface Llm {
  readonly enabled: boolean;
  complete(req: LlmRequest): Promise<string>;
}

/** HTTP 429 from the provider. `retryAfterMs` is how long it asked us to wait. */
export class LlmRateLimitError extends Error {
  constructor(message: string, readonly retryAfterMs: number) { super(message); }
}

export class OpenAiCompatibleLlm implements Llm {
  private pausedUntil = 0;
  private limitedInARow = 0;

  constructor(
    private baseUrl = config.llm.baseUrl,
    private apiKey = config.llm.apiKey,
    private model = config.llm.model,
  ) {}

  get enabled() { return Boolean(this.apiKey); }

  async complete({ system, user, json, maxTokens = 200, temperature = 0, timeoutMs = 4000 }: LlmRequest) {
    if (!this.enabled) throw new Error('LLM not configured');
    // Still rate limited: fail at once, so a fallback provider can answer without a wasted round trip.
    const wait = this.pausedUntil - Date.now();
    if (wait > 0) throw new LlmRateLimitError(`${this.model} is rate limited for another ${Math.ceil(wait / 1000)} s`, wait);
    // gpt-oss and Gemini models reason before answering, and that counts against max_tokens: keep it short
    // and leave headroom, or the visible answer comes back empty.
    const reasoning = /gpt-oss|gemini/.test(this.model);
    // Gemini's OpenAI endpoint doesn't document json_object; our prompts ask for JSON and the parser copes.
    const jsonMode = json && !/gemini/.test(this.model);
    const res = await fetch(`${this.baseUrl.replace(/\/$/, '')}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${this.apiKey}` },
      body: JSON.stringify({
        model: this.model,
        temperature,
        max_tokens: reasoning ? maxTokens + 600 : maxTokens,
        ...(reasoning ? { reasoning_effort: 'low' } : {}),
        messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
        ...(jsonMode ? { response_format: { type: 'json_object' } } : {}),
      }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (res.status === 429) {
      // Not every provider says how long to wait (Gemini doesn't): then wait twice as long each time.
      const secs = Number(res.headers.get('retry-after'));
      const retryAfterMs = Math.min(secs > 0 ? secs * 1000 : 30_000 * 2 ** this.limitedInARow++, 15 * 60_000);
      this.pausedUntil = Date.now() + retryAfterMs;
      throw new LlmRateLimitError(`LLM HTTP 429: ${(await res.text()).slice(0, 400)}`, retryAfterMs);
    }
    if (!res.ok) throw new Error(`LLM HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
    this.limitedInARow = 0;
    const body: any = await res.json();
    const text = body?.choices?.[0]?.message?.content;
    if (typeof text !== 'string' || !text.trim()) throw new Error('LLM returned no content');
    return text.trim();
  }
}

/** Tries each provider in order until one answers, so one running out of quota doesn't stop the feature. */
export class FallbackLlm implements Llm {
  constructor(private providers: Llm[]) {}

  get enabled() { return this.providers.some((p) => p.enabled); }

  async complete(req: LlmRequest) {
    const errors: Error[] = [];
    for (const p of this.providers) {
      if (!p.enabled) continue;
      try { return await p.complete(req); } catch (e) { errors.push(e as Error); }
    }
    if (!errors.length) throw new Error('LLM not configured');
    const message = errors.map((e) => e.message).join(' | ');
    const waits = errors.map((e) => (e instanceof LlmRateLimitError ? e.retryAfterMs : null));
    // Rate limited only if every provider is; then wait for the first to come back.
    if (waits.every((w) => w !== null)) throw new LlmRateLimitError(message, Math.min(...(waits as number[])));
    throw new Error(message);
  }
}

/**
 * Commentary is the heavy user, so it gets its own quota and can never use up Ask's and moderation's.
 * Provider limits are per model: even with one key, the two run on different models. If the second provider
 * fails, commentary borrows `main`, which Ask only uses as a backup, and never touches Ask's first choice.
 */
export function createLlms(c = config.llm): { commentary: Llm; interactive: Llm } {
  const main = new OpenAiCompatibleLlm(c.baseUrl, c.apiKey, c.model);
  const ask = new OpenAiCompatibleLlm(c.baseUrl, c.askModel ? c.apiKey : '', c.askModel);
  const second = new OpenAiCompatibleLlm(c.second.baseUrl, c.second.apiKey, c.second.model);
  return {
    commentary: !second.enabled ? main : ask.enabled ? new FallbackLlm([second, main]) : second,
    interactive: new FallbackLlm(second.enabled ? [ask, main, second] : [ask, main]),
  };
}

/** Pulls the first JSON object out of a model reply (models sometimes wrap it in prose or fences). */
export function parseJsonObject(text: string): any | null {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try { return JSON.parse(text.slice(start, end + 1)); } catch { return null; }
}
