import 'dotenv/config';

const num = (v: string | undefined, d: number) => (v && !Number.isNaN(Number(v)) ? Number(v) : d);

const llmBaseUrl = process.env.LLM_BASE_URL || 'https://api.groq.com/openai/v1';

export const config = {
  port: num(process.env.PORT, 4000),
  databaseUrl: process.env.DATABASE_URL || '',
  pgliteDir: process.env.PGLITE_DIR || './.pgdata',
  jwtSecret: process.env.JWT_SECRET || 'dev-secret-change-me',
  jwtTtl: '7d' as const,
  adminEmail: (process.env.ADMIN_EMAIL || 'admin@krikbuzz.dev').toLowerCase(),
  adminPassword: process.env.ADMIN_PASSWORD || 'admin12345',
  ballIntervalMs: num(process.env.BALL_INTERVAL_MS, 2500),
  matchOvers: num(process.env.MATCH_OVERS, 20),
  webDist: process.env.WEB_DIST || new URL('../../web/dist', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'),
  redisUrl: process.env.REDIS_URL || '',
  simulatorEnabled: process.env.SIMULATOR_ENABLED !== 'false',
  llm: {
    // Any OpenAI-compatible endpoint. Default: Groq. Gemini: https://generativelanguage.googleapis.com/v1beta/openai
    baseUrl: llmBaseUrl,
    apiKey: process.env.LLM_API_KEY || '',
    model: process.env.LLM_MODEL || 'openai/gpt-oss-20b',
    // Ask, moderation and summaries try this model first: Groq's limits are per model.
    askModel: process.env.LLM_ASK_MODEL ?? (llmBaseUrl.includes('groq.com') ? 'openai/gpt-oss-120b' : ''),
    // Optional second provider. With a key, it takes over commentary and backs up Ask and moderation.
    second: {
      baseUrl: process.env.LLM2_BASE_URL || 'https://generativelanguage.googleapis.com/v1beta/openai',
      apiKey: process.env.LLM2_API_KEY || '',
      model: process.env.LLM2_MODEL || 'gemini-3.1-flash-lite',
    },
    // Commentary's share of the provider's requests-per-minute limit; the rest is left for Ask and moderation.
    commentaryRpm: Math.max(0.1, num(process.env.LLM_COMMENTARY_RPM, 4)),
  },
  chat: {
    rateLimit: num(process.env.CHAT_RATE_LIMIT, 5),
    rateWindowMs: num(process.env.CHAT_RATE_WINDOW_MS, 10_000),
    maxLength: 280,
  },
};
