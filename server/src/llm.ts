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
  constructor(
    private baseUrl = config.llm.baseUrl,
    private apiKey = config.llm.apiKey,
    private model = config.llm.model,
  ) {}

  get enabled() { return Boolean(this.apiKey); }

  async complete({ system, user, json, maxTokens = 200, temperature = 0, timeoutMs = 4000 }: LlmRequest) {
    if (!this.enabled) throw new Error('LLM not configured');
    // gpt-oss models reason before answering, and that counts against max_tokens: keep it short
    // and leave headroom, or the visible answer comes back empty.
    const reasoning = /gpt-oss/.test(this.model);
    const res = await fetch(`${this.baseUrl.replace(/\/$/, '')}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${this.apiKey}` },
      body: JSON.stringify({
        model: this.model,
        temperature,
        max_tokens: reasoning ? maxTokens + 600 : maxTokens,
        ...(reasoning ? { reasoning_effort: 'low' } : {}),
        messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
        ...(json ? { response_format: { type: 'json_object' } } : {}),
      }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (res.status === 429) {
      const secs = Number(res.headers.get('retry-after'));
      throw new LlmRateLimitError(`LLM HTTP 429: ${(await res.text()).slice(0, 400)}`, secs > 0 ? secs * 1000 : 30_000);
    }
    if (!res.ok) throw new Error(`LLM HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
    const body: any = await res.json();
    const text = body?.choices?.[0]?.message?.content;
    if (typeof text !== 'string' || !text.trim()) throw new Error('LLM returned no content');
    return text.trim();
  }
}

/** Pulls the first JSON object out of a model reply (models sometimes wrap it in prose or fences). */
export function parseJsonObject(text: string): any | null {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try { return JSON.parse(text.slice(start, end + 1)); } catch { return null; }
}
