import { Router, type Request, type Response, type NextFunction } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import { config } from './config.js';
import type { Db } from './db.js';

export type Role = 'fan' | 'admin';
export interface AuthUser { id: number; email: string; name: string; role: Role }

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express { interface Request { user?: AuthUser } }
}

const publicUser = (r: any): AuthUser => ({ id: r.id, email: r.email, name: r.name, role: r.role });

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

  r.get('/me', requireAuth, (req, res) => res.json({ user: req.user }));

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
