import { Router, type Request, type Response, type NextFunction } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import { config } from './config.js';
import type { Db } from './db.js';
import { blocklistHit } from './moderation.js';
import { DEMO_TEAMS } from './cricket/teams.js';

export type Role = 'fan' | 'admin';
export interface AuthUser { id: number; email: string; name: string; role: Role }

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express { interface Request { user?: AuthUser } }
}

const publicUser = (r: any): AuthUser => ({ id: r.id, email: r.email, name: r.name, role: r.role });

/** What a fan sees about themselves. Never sent to anyone else. */
const profile = (r: any) => ({
  ...publicUser(r), city: r.city, favouriteTeam: r.favourite_team, about: r.about, createdAt: new Date(r.created_at).toISOString(),
});

export const signToken = (u: AuthUser) =>
  jwt.sign({ sub: String(u.id), email: u.email, name: u.name, role: u.role }, config.jwtSecret, {
    expiresIn: config.jwtTtl,
  });

export function verifyToken(token: string): AuthUser | null {
  try {
    const p = jwt.verify(token, config.jwtSecret) as jwt.JwtPayload;
    return { id: Number(p.sub), email: p.email, name: p.name, role: p.role };
  } catch {
    return null;
  }
}

/** Requires a valid Bearer token. Role always comes from the signed token, never the request body. */
export function requireAuth(req: Request, res: Response, next: NextFunction) {
  const h = req.headers.authorization || '';
  const user = h.startsWith('Bearer ') ? verifyToken(h.slice(7)) : null;
  if (!user) return res.status(401).json({ error: 'Authentication required' });
  req.user = user;
  next();
}

export const requireRole = (role: Role) => (req: Request, res: Response, next: NextFunction) => {
  if (!req.user) return res.status(401).json({ error: 'Authentication required' });
  if (req.user.role !== role) return res.status(403).json({ error: `Requires ${role} role` });
  next();
};

const signupSchema = z.object({
  email: z.string().trim().toLowerCase().email(),
  password: z.string().min(8, 'Password must be at least 8 characters').max(128),
  name: z.string().trim().min(1).max(60),
});
const loginSchema = z.object({ email: z.string().trim().toLowerCase().email(), password: z.string().min(1) });

const profileSchema = z.object({
  name: z.string().trim().min(1, 'Enter a name').max(60, 'Name: max 60 characters'),
  city: z.string().trim().max(60, 'City: max 60 characters'),
  favouriteTeam: z.enum(['', ...DEMO_TEAMS.map((t) => t.name)], 'Pick a team from the list'),
  about: z.string().trim().max(200, 'About you: max 200 characters'),
}).partial();

export function authRouter(db: Db) {
  const r = Router();

  r.post('/signup', async (req, res) => {
    const parsed = signupSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
    const { email, password, name } = parsed.data;
    const hash = await bcrypt.hash(password, 10);
    // Signup can only ever create fans; admins are seeded from env.
    const { rows } = await db.query(
      `INSERT INTO users (email, name, password_hash, role) VALUES ($1, $2, $3, 'fan')
       ON CONFLICT (email) DO NOTHING RETURNING id, email, name, role`,
      [email, name, hash],
    );
    if (!rows[0]) return res.status(409).json({ error: 'Email already registered' });
    const user = publicUser(rows[0]);
    res.status(201).json({ token: signToken(user), user });
  });

  r.post('/login', async (req, res) => {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Email and password are required' });
    const { rows } = await db.query('SELECT * FROM users WHERE email = $1', [parsed.data.email]);
    const row = rows[0];
    // Same message either way so the endpoint doesn't reveal which emails exist.
    if (!row || !(await bcrypt.compare(parsed.data.password, row.password_hash)))
      return res.status(401).json({ error: 'Invalid email or password' });
    const user = publicUser(row);
    res.json({ token: signToken(user), user });
  });

  r.get('/me', requireAuth, async (req, res) => {
    const { rows: [row] } = await db.query('SELECT * FROM users WHERE id = $1', [req.user!.id]);
    if (!row) return res.status(401).json({ error: 'This account no longer exists' });
    res.json({ user: profile(row) });
  });

  /** Edits the signed-in fan's own details. Email and role can't be changed here. The name is in the token, so a new one is sent. */
  r.patch('/me', requireAuth, async (req, res) => {
    const parsed = profileSchema.safeParse(req.body ?? {});
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
    const p = parsed.data;
    // Everyone sees the name, so it gets chat's word filter.
    if (p.name && blocklistHit(p.name)) return res.status(422).json({ error: 'Please choose a different name', code: 'MODERATION_BLOCKED' });
    const { rows: [row] } = await db.query(
      `UPDATE users SET name = COALESCE($2, name), city = COALESCE($3, city), favourite_team = COALESCE($4, favourite_team), about = COALESCE($5, about)
       WHERE id = $1 RETURNING *`,
      [req.user!.id, p.name ?? null, p.city ?? null, p.favouriteTeam ?? null, p.about ?? null]);
    if (!row) return res.status(401).json({ error: 'This account no longer exists' });
    res.json({ token: signToken(publicUser(row)), user: profile(row) });
  });

  return r;
}

export async function seedAdmin(db: Db) {
  if (process.env.NODE_ENV === 'production' && !process.env.ADMIN_PASSWORD) {
    console.warn('[auth] ADMIN_PASSWORD not set: no admin seeded (refusing the dev default in production)');
    return;
  }
  const hash = await bcrypt.hash(config.adminPassword, 10);
  await db.query(
    `INSERT INTO users (email, name, password_hash, role) VALUES ($1, 'Admin', $2, 'admin')
     ON CONFLICT (email) DO UPDATE SET role = 'admin'`,
    [config.adminEmail, hash],
  );
}

/** Public test logins, listed in the README so reviewers can try the app without signing up. Fans only: they have no special rights. */
export const DEMO_FANS = [
  { email: 'fan1@krikbuzz.dev', name: 'Demo Fan 1' },
  { email: 'fan2@krikbuzz.dev', name: 'Demo Fan 2' },
  { email: 'fan3@krikbuzz.dev', name: 'Demo Fan 3' },
];
export const DEMO_PASSWORD = 'krikbuzz-demo';

export async function seedDemoFans(db: Db) {
  const { rows } = await db.query('SELECT email FROM users WHERE email = ANY($1)', [DEMO_FANS.map((f) => f.email)]);
  const have = new Set(rows.map((r) => r.email));
  for (const f of DEMO_FANS) {
    if (have.has(f.email)) continue; // hashing is slow on purpose, so skip it on later starts
    await db.query(
      `INSERT INTO users (email, name, password_hash, role) VALUES ($1, $2, $3, 'fan') ON CONFLICT (email) DO NOTHING`,
      [f.email, f.name, await bcrypt.hash(DEMO_PASSWORD, 10)],
    );
  }
}
