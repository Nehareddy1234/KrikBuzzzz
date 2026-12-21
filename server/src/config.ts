import 'dotenv/config';

const num = (v: string | undefined, d: number) => (v && !Number.isNaN(Number(v)) ? Number(v) : d);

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
  simulatorEnabled: process.env.SIMULATOR_ENABLED !== 'false',
};
