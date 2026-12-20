import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import fs from 'node:fs';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { HttpError } from '../errors.js';
import type { Db } from '../persistence/db.js';
import { verifyPassword } from './password.js';

const ADMIN_COOKIE = 'hf_admin';

interface AdminSession {
  csrf: string;
  createdAt: number;
  lastSeen: number;
  ip: string;
}

export interface AdminAuthOptions {
  credentialFile: string;
  envHash: string | null;
  idleMs: number;
  absoluteMs?: number;
  /** Fallos permitidos por IP en la ventana antes de bloquear. */
  maxFailures?: number;
  windowMs?: number;
  db: Db;
  onEvent?: (level: 'info' | 'warn', message: string, ctx?: Record<string, unknown>) => void;
}

declare module 'express-serve-static-core' {
  interface Request {
    admin?: { csrf: string; ip: string };
  }
}

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of (header ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

function safeEqual(a: string, b: string): boolean {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  return ba.length === bb.length && timingSafeEqual(ba, bb);
}

/**
 * Autenticación local del Control Center: contraseña única (hash scrypt), sesión en cookie HttpOnly + SameSite=Strict,
 * token CSRF por sesión (cabecera X-CSRF-Token) y comprobación de Origin, límite de intentos por IP y auditoría.
 * La IP del cliente es SIEMPRE la del socket: no se confía en X-Forwarded-For.
 */
export class AdminAuth {
  private readonly sessions = new Map<string, AdminSession>();
  private readonly failures = new Map<string, number[]>();
  private readonly maxFailures: number;
  private readonly windowMs: number;
  private readonly absoluteMs: number;

  constructor(private readonly opts: AdminAuthOptions) {
    this.maxFailures = opts.maxFailures ?? 5;
    this.windowMs = opts.windowMs ?? 10 * 60_000;
    this.absoluteMs = opts.absoluteMs ?? 12 * 3_600_000;
  }

  /** Hash configurado (variable de entorno o data/admin.json). Se relee: configurar no exige reiniciar. */
  private credential(): string | null {
    if (this.opts.envHash) return this.opts.envHash;
    try {
      const j = JSON.parse(fs.readFileSync(this.opts.credentialFile, 'utf8')) as { hash?: unknown };
      return typeof j.hash === 'string' && j.hash.startsWith('scrypt$') ? j.hash : null;
    } catch {
      return null;
    }
  }

  get configured(): boolean {
    return this.credential() !== null;
  }

  clientIp(req: Request): string {
    return req.socket.remoteAddress ?? 'desconocida';
  }

  audit(ip: string, action: string, ok: boolean, target?: string, detail?: string): void {
    try {
      this.opts.db.run('INSERT INTO audit (ts, ip, action, target, ok, detail) VALUES (?,?,?,?,?,?)', Date.now(), ip, action, target ?? null, ok ? 1 : 0, detail?.slice(0, 300) ?? null);
    } catch {
      /* la auditoría no debe romper la petición */
    }
  }

  auditLog(limit = 100): Array<{ ts: number; ip: string; action: string; target: string | null; ok: boolean; detail: string | null }> {
    return this.opts.db
      .all<{ ts: number; ip: string; action: string; target: string | null; ok: number; detail: string | null }>('SELECT ts, ip, action, target, ok, detail FROM audit ORDER BY id DESC LIMIT ?', limit)
      .map((r) => ({ ...r, ok: r.ok === 1 }));
  }

  private retryAfterSeconds(ip: string, now: number): number {
    const list = (this.failures.get(ip) ?? []).filter((t) => now - t < this.windowMs);
    this.failures.set(ip, list);
    if (list.length < this.maxFailures) return 0;
    return Math.ceil((list[0]! + this.windowMs - now) / 1000);
  }

  /** Devuelve la cookie y el token CSRF, o lanza HttpError (400/401/429/503). */
  async login(req: Request, password: unknown): Promise<{ token: string; csrf: string }> {
    const ip = this.clientIp(req);
    const now = Date.now();
    const stored = this.credential();
    if (!stored) throw new HttpError(503, 'ADMIN_NOT_CONFIGURED', 'El acceso de administrador no está configurado. Ejecuta: npm run admin:set-password');
    const wait = this.retryAfterSeconds(ip, now);
    if (wait > 0) {
      this.audit(ip, 'login', false, undefined, 'bloqueado por exceso de intentos');
      throw new HttpError(429, 'TOO_MANY_ATTEMPTS', `Demasiados intentos. Reintenta en ${wait} s.`, { retryAfter: wait });
    }
    if (typeof password !== 'string' || password.length === 0 || password.length > 256) throw new HttpError(400, 'INVALID_INPUT', 'Contraseña requerida.');
    const ok = await verifyPassword(password, stored);
    if (!ok) {
      this.failures.set(ip, [...(this.failures.get(ip) ?? []), now]);
      this.audit(ip, 'login', false, undefined, 'contraseña incorrecta');
      this.opts.onEvent?.('warn', 'Intento de acceso de administrador fallido', { ip });
      throw new HttpError(401, 'INVALID_CREDENTIALS', 'Contraseña incorrecta.');
    }
    this.failures.delete(ip);
    const token = randomBytes(32).toString('base64url');
    const csrf = randomBytes(24).toString('base64url');
    this.sessions.set(sha256(token), { csrf, createdAt: now, lastSeen: now, ip });
    this.audit(ip, 'login', true);
    this.opts.onEvent?.('info', 'Sesión de administrador iniciada', { ip });
    return { token, csrf };
  }

  private lookup(req: Request, now = Date.now()): { key: string; s: AdminSession } | null {
    const token = parseCookies(req.headers.cookie)[ADMIN_COOKIE];
    if (!token) return null;
    const key = sha256(token);
    const s = this.sessions.get(key);
    if (!s) return null;
    if (now - s.lastSeen > this.opts.idleMs || now - s.createdAt > this.absoluteMs) {
      this.sessions.delete(key);
      return null;
    }
    return { key, s };
  }

  status(req: Request): { configured: boolean; authenticated: boolean; csrfToken?: string } {
    const found = this.lookup(req);
    const out: { configured: boolean; authenticated: boolean; csrfToken?: string } = { configured: this.configured, authenticated: !!found };
    if (found) out.csrfToken = found.s.csrf;
    return out;
  }

  logout(req: Request): void {
    const found = this.lookup(req);
    if (found) {
      this.sessions.delete(found.key);
      this.audit(found.s.ip, 'logout', true);
    }
  }

  cookieHeader(req: Request, token: string | null): string {
    const secure = req.secure ? '; Secure' : '';
    if (token === null) return `${ADMIN_COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${secure}`;
    return `${ADMIN_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${Math.floor(this.absoluteMs / 1000)}${secure}`;
  }

  /** Origin (si viene) debe coincidir con Host: frena peticiones entre sitios aunque la cookie viajara. */
  originOk(req: Request): boolean {
    const origin = req.headers.origin;
    if (!origin) return true;
    try {
      return new URL(origin).host === req.headers.host;
    } catch {
      return false;
    }
  }

  /** Middleware para TODAS las rutas /api/admin/* salvo las de /auth. */
  readonly require: RequestHandler = (req: Request, _res: Response, next: NextFunction) => {
    const found = this.lookup(req);
    if (!found) return next(new HttpError(401, 'UNAUTHORIZED', 'Inicia sesión como administrador.'));
    const safeMethod = req.method === 'GET' || req.method === 'HEAD';
    if (!safeMethod) {
      const header = req.headers['x-csrf-token'];
      if (!this.originOk(req)) return next(new HttpError(403, 'BAD_ORIGIN', 'Origen no permitido.'));
      if (typeof header !== 'string' || !safeEqual(header, found.s.csrf)) return next(new HttpError(403, 'CSRF', 'Token CSRF inválido o ausente.'));
    }
    found.s.lastSeen = Date.now();
    req.admin = { csrf: found.s.csrf, ip: found.s.ip };
    next();
  };

  sweep(now = Date.now()): void {
    for (const [k, s] of this.sessions) if (now - s.lastSeen > this.opts.idleMs || now - s.createdAt > this.absoluteMs) this.sessions.delete(k);
    for (const [ip, list] of this.failures) {
      const live = list.filter((t) => now - t < this.windowMs);
      if (live.length) this.failures.set(ip, live);
      else this.failures.delete(ip);
    }
  }

  get activeSessions(): number {
    return this.sessions.size;
  }
}
