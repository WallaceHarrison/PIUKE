import 'dotenv/config';
import express, { type Request, type Response, type NextFunction } from 'express';
import crypto from 'crypto';
import fs from 'fs';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import QRCode from 'qrcode';
import { GoogleGenAI } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const ADMIN_USER = (process.env.PIUKE_ADMIN_USER || 'wallaceadmin').trim().toLowerCase();
const ENV_ADMIN_PASS = (process.env.PIUKE_ADMIN_PASS || '').trim();
const MP_ACCESS_TOKEN = (process.env.MERCADOPAGO_ACCESS_TOKEN || '').trim();
const PIX_WEBHOOK_SECRET = (process.env.PIX_WEBHOOK_SECRET || '').trim();
const CHECKOUT_URL_MONTHLY = (process.env.CHECKOUT_URL_MONTHLY || '').trim();
const CHECKOUT_URL_ANNUAL = (process.env.CHECKOUT_URL_ANNUAL || '').trim();
const RESEND_API_KEY = (process.env.RESEND_API_KEY || '').trim();
const EMAIL_FROM = (process.env.EMAIL_FROM || 'PiuKê Karaokê <no-reply@piuke.app>').trim();
const YOUTUBE_API_KEY = (process.env.YOUTUBE_API_KEY || '').trim();
const DEFAULT_FREE_TRIAL = Math.min(5, Math.max(2, Number(process.env.PIUKE_FREE_TRIAL_SONGS || 5)));
const DEFAULT_PRICE_BRL = Math.max(1, Number(process.env.PIUKE_PRICE_BRL || 50.0));
const DEFAULT_ANNUAL_PRICE_BRL = Math.max(12, Number(process.env.PIUKE_ANNUAL_PRICE_BRL || 420.0));

type PlanStatus = 'admin' | 'trial' | 'active' | 'expired';
type PlanType = 'monthly' | 'annual' | null;
type PlanId = 'monthly_pix' | 'annual_card';

interface StoredUser {
  username: string;
  email: string;
  emailVerified: boolean;
  passwordHash: string;
  role: 'admin' | 'user';
  planStatus: PlanStatus;
  planType: PlanType;
  trialSongsRemaining: number;
  validUntil: string | null;
  verificationCodeHash?: string | null;
  verificationExpiresAt?: number | null;
  verificationAttempts?: number;
  resetCodeHash?: string | null;
  resetExpiresAt?: number | null;
  resetAttempts?: number;
  tokenVersion?: number;
  createdAt: string;
}

interface StoredPixCharge {
  chargeId: string;
  username: string;
  email: string;
  planId: PlanId;
  durationDays: number;
  externalId: string;
  pixCopyPaste: string;
  amountBrl: number;
  status: 'pending' | 'paid';
  createdAt: string;
  paidAt?: string;
}

interface AppSettings {
  freeTrialSongs: number;
  subscriptionPriceBrl: number;
  annualPriceBrl: number;
}

interface StoredOffsetVote {
  trackSignature: string;
  offsetSec: number;
  hasBurnedLyrics: boolean;
  username?: string;
  createdAt: string;
}

interface DatabaseSchema {
  adminClaimedHash: string | null;
  settings: AppSettings;
  users: Record<string, StoredUser>;
  pixCharges: Record<string, StoredPixCharge>;
  youtubeOffsetVotes: Record<string, StoredOffsetVote[]>;
}

interface ActiveSession {
  username: string;
  createdAt: number;
  sessionSongs: Set<string>;
}

const DATA_DIR = path.resolve(__dirname, '.data');
const DB_FILE = path.resolve(DATA_DIR, 'piuke-db.json');

function createDefaultDb(): DatabaseSchema {
  return {
    adminClaimedHash: null,
    settings: {
      freeTrialSongs: DEFAULT_FREE_TRIAL,
      subscriptionPriceBrl: DEFAULT_PRICE_BRL,
      annualPriceBrl: DEFAULT_ANNUAL_PRICE_BRL,
    },
    users: {},
    pixCharges: {},
    youtubeOffsetVotes: {},
  };
}

function loadDb(): DatabaseSchema {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    if (!fs.existsSync(DB_FILE)) {
      const initial = createDefaultDb();
      fs.writeFileSync(DB_FILE, JSON.stringify(initial, null, 2), 'utf8');
      return initial;
    }
    const raw = fs.readFileSync(DB_FILE, 'utf8');
    const parsed = JSON.parse(raw) as Partial<DatabaseSchema>;
    const normalizedUsers: Record<string, StoredUser> = {};
    for (const [k, u] of Object.entries(parsed.users ?? {})) {
      normalizedUsers[k] = {
        ...u,
        email: u.email || `${u.username}@piuke.local`,
        emailVerified: u.emailVerified ?? true,
        planType: u.planType ?? null,
        tokenVersion:
          typeof u.tokenVersion === 'number' && u.tokenVersion >= 1
            ? Math.floor(u.tokenVersion)
            : 1,
      };
    }
    return {
      adminClaimedHash: parsed.adminClaimedHash ?? null,
      settings: {
        freeTrialSongs: Math.min(5, Math.max(2, Number(parsed.settings?.freeTrialSongs ?? DEFAULT_FREE_TRIAL))),
        subscriptionPriceBrl: Math.max(1, Number(parsed.settings?.subscriptionPriceBrl ?? DEFAULT_PRICE_BRL)),
        annualPriceBrl: Math.max(12, Number(parsed.settings?.annualPriceBrl ?? DEFAULT_ANNUAL_PRICE_BRL)),
      },
      users: normalizedUsers,
      pixCharges: parsed.pixCharges ?? {},
      youtubeOffsetVotes: parsed.youtubeOffsetVotes ?? {},
    };
  } catch {
    return createDefaultDb();
  }
}

function saveDb(db: DatabaseSchema): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  const tmpFile = `${DB_FILE}.${crypto.randomBytes(6).toString('hex')}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(db, null, 2), 'utf8');
  fs.renameSync(tmpFile, DB_FILE);
}

const db: DatabaseSchema = loadDb();
// Controle de replay gratuito por usuário na sessão em RAM (nunca bloqueia autenticação após restart do Render)
const sessionSongsByUser = new Map<string, Set<string>>();

function getSessionSecret(): string {
  return (
    (process.env.PIUKE_SESSION_SECRET || '').trim() ||
    ENV_ADMIN_PASS ||
    db.adminClaimedHash ||
    'piuke-fallback-secret'
  );
}

interface SignedTokenPayload {
  u: string;
  r: 'admin' | 'user';
  v: number;
  iat: number;
}

function signSessionToken(payload: SignedTokenPayload): string {
  const payloadB64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sigB64 = crypto
    .createHmac('sha256', getSessionSecret())
    .update(payloadB64)
    .digest('base64url');
  return `${payloadB64}.${sigB64}`;
}

function verifySessionToken(token: string): SignedTokenPayload | null {
  if (!token || typeof token !== 'string' || token.length > 1024) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payloadB64, sigB64] = parts;
  if (!payloadB64 || !sigB64) return null;

  const expectedSig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(payloadB64)
    .digest('base64url');
  const providedBuf = Buffer.from(sigB64, 'utf8');
  const expectedBuf = Buffer.from(expectedSig, 'utf8');
  if (providedBuf.length !== expectedBuf.length) return null;
  if (!crypto.timingSafeEqual(providedBuf, expectedBuf)) return null;

  try {
    const parsed = JSON.parse(
      Buffer.from(payloadB64, 'base64url').toString('utf8')
    ) as Partial<SignedTokenPayload>;
    if (
      typeof parsed.u !== 'string' ||
      !parsed.u ||
      (parsed.r !== 'admin' && parsed.r !== 'user') ||
      typeof parsed.v !== 'number' ||
      !Number.isFinite(parsed.v) ||
      parsed.v < 1 ||
      typeof parsed.iat !== 'number' ||
      !Number.isFinite(parsed.iat)
    ) {
      return null;
    }
    return {
      u: parsed.u,
      r: parsed.r,
      v: Math.floor(parsed.v),
      iat: parsed.iat,
    };
  } catch {
    return null;
  }
}

function hashSecret(value: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(value, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifySecretHash(value: string, storedHash: string): boolean {
  if (!storedHash || typeof storedHash !== 'string') return false;
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  if (!salt || !keyHex) return false;
  try {
    const derived = crypto.scryptSync(value, salt, 64);
    const keyBuf = Buffer.from(keyHex, 'hex');
    if (derived.length !== keyBuf.length) return false;
    return crypto.timingSafeEqual(derived, keyBuf);
  } catch {
    return false;
  }
}

function timingSafeStringEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function generateSixDigitCode(): string {
  return String(crypto.randomInt(100000, 1000000));
}

function normalizeUsername(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const cleaned = raw.trim().toLowerCase();
  if (!/^[a-z0-9._-]{3,32}$/.test(cleaned)) return null;
  return cleaned;
}

function normalizeEmail(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const cleaned = raw.trim().toLowerCase();
  if (cleaned.length > 120 || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(cleaned)) return null;
  return cleaned;
}

function findUserByEmail(email: string): StoredUser | undefined {
  const lower = email.toLowerCase();
  return Object.values(db.users).find((u) => u.email.toLowerCase() === lower);
}

function findUserByIdentifier(identifier: string): StoredUser | undefined {
  const lower = identifier.trim().toLowerCase();
  if (db.users[lower]) return db.users[lower];
  return findUserByEmail(lower);
}

function revokeAllUserSessions(username: string): void {
  const user = username === ADMIN_USER ? ensureAdminRecord() : db.users[username];
  if (user) {
    user.tokenVersion = (user.tokenVersion ?? 1) + 1;
    saveDb(db);
  }
  sessionSongsByUser.delete(username);
}

function computeEffectivePlanStatus(user: StoredUser): PlanStatus {
  if (user.role === 'admin') return 'admin';
  if (user.planStatus === 'active' && user.validUntil) {
    if (new Date(user.validUntil).getTime() < Date.now()) {
      user.planStatus = 'expired';
      user.planType = null;
      saveDb(db);
    }
  }
  return user.planStatus;
}

function serializeUserSession(user: StoredUser, token: string) {
  return {
    username: user.username,
    email: user.email,
    emailVerified: user.emailVerified,
    role: user.role,
    planStatus: computeEffectivePlanStatus(user),
    planType: user.planType,
    trialSongsRemaining: user.role === 'admin' ? 999999 : user.trialSongsRemaining,
    validUntil: user.validUntil,
    token,
  };
}

function issueSession(username: string): string {
  const user = username === ADMIN_USER ? ensureAdminRecord() : db.users[username];
  const role: 'admin' | 'user' = user?.role === 'admin' ? 'admin' : 'user';
  const tokenVersion =
    typeof user?.tokenVersion === 'number' && user.tokenVersion >= 1
      ? Math.floor(user.tokenVersion)
      : 1;
  if (user && user.tokenVersion !== tokenVersion) {
    user.tokenVersion = tokenVersion;
    saveDb(db);
  }
  if (!sessionSongsByUser.has(username)) {
    sessionSongsByUser.set(username, new Set<string>());
  }
  return signSessionToken({
    u: username,
    r: role,
    v: tokenVersion,
    iat: Date.now(),
  });
}

function getAdminConfiguredState(): { hasEnvPass: boolean; needsClaim: boolean } {
  const hasEnvPass = ENV_ADMIN_PASS.length > 0;
  const needsClaim = !hasEnvPass && !db.adminClaimedHash;
  return { hasEnvPass, needsClaim };
}

function ensureAdminRecord(): StoredUser {
  if (!db.users[ADMIN_USER]) {
    db.users[ADMIN_USER] = {
      username: ADMIN_USER,
      email: `${ADMIN_USER}@piuke.app`,
      emailVerified: true,
      passwordHash: db.adminClaimedHash || '',
      role: 'admin',
      planStatus: 'admin',
      planType: null,
      trialSongsRemaining: 999999,
      validUntil: null,
      tokenVersion: 1,
      createdAt: new Date().toISOString(),
    };
    saveDb(db);
  } else if (typeof db.users[ADMIN_USER].tokenVersion !== 'number') {
    db.users[ADMIN_USER].tokenVersion = 1;
  }
  return db.users[ADMIN_USER];
}

function getPlansConfig() {
  const monthly = db.settings.subscriptionPriceBrl;
  const annual = db.settings.annualPriceBrl;
  return {
    monthly_pix: {
      id: 'monthly_pix' as PlanId,
      name: 'PiuKê Mensal (Pix)',
      amountBrl: monthly,
      monthlyEquivalentBrl: monthly,
      durationDays: 30,
      planType: 'monthly' as const,
      checkoutUrl: CHECKOUT_URL_MONTHLY,
    },
    annual_card: {
      id: 'annual_card' as PlanId,
      name: 'PiuKê Anual (12x)',
      amountBrl: annual,
      monthlyEquivalentBrl: Math.round((annual / 12) * 100) / 100,
      durationDays: 365,
      planType: 'annual' as const,
      checkoutUrl: CHECKOUT_URL_ANNUAL,
    },
  };
}

function buildSafeHostedCheckoutUrl(baseUrl: string, email: string, username: string): string | null {
  try {
    const parsed = new URL(baseUrl);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    parsed.searchParams.set('email', email);
    parsed.searchParams.set('s1', username);
    return parsed.toString();
  } catch {
    return null;
  }
}

async function sendOtpEmail(
  to: string,
  subject: string,
  code: string,
  purposeLabel: string
): Promise<{ delivered: boolean; previewCode?: string }> {
  if (!RESEND_API_KEY) {
    return { delivered: false, previewCode: code };
  }
  try {
    const resp = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${RESEND_API_KEY}`,
      },
      body: JSON.stringify({
        from: EMAIL_FROM,
        to: [to],
        subject,
        text: `Olá! Seu código de 6 dígitos para ${purposeLabel} no PiuKê é: ${code}. Ele expira em 15 minutos.`,
      }),
    });
    if (resp.ok) {
      return { delivered: true };
    }
    return { delivered: false, previewCode: code };
  } catch {
    return { delivered: false, previewCode: code };
  }
}

// Compute CRC16-CCITT for valid Brazilian Pix EMV payload structure
function crc16Ccitt(payload: string): string {
  let crc = 0xffff;
  for (let i = 0; i < payload.length; i++) {
    crc ^= payload.charCodeAt(i) << 8;
    for (let j = 0; j < 8; j++) {
      if ((crc & 0x8000) !== 0) {
        crc = ((crc << 1) ^ 0x1021) & 0xffff;
      } else {
        crc = (crc << 1) & 0xffff;
      }
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

function buildPixCopyPastePayload(chargeId: string, amountBrl: number): string {
  const emvField = (id: string, value: string) =>
    `${id}${String(value.length).padStart(2, '0')}${value}`;
  const merchantAccount =
    emvField('00', 'BR.GOV.BCB.PIX') +
    emvField('01', 'pagamentos@piuke.app') +
    emvField('02', chargeId.slice(0, 25));
  const amountStr = amountBrl.toFixed(2);
  const additional = emvField('05', chargeId.replace(/[^a-zA-Z0-9]/g, '').slice(0, 20));
  const base =
    emvField('00', '01') +
    emvField('26', merchantAccount) +
    emvField('52', '0000') +
    emvField('53', '986') +
    emvField('54', amountStr) +
    emvField('58', 'BR') +
    emvField('59', 'PIUKE KARAOKE') +
    emvField('60', 'RIO DE JANEIRO') +
    emvField('62', additional) +
    '6304';
  return base + crc16Ccitt(base);
}

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

interface AuthenticatedRequest extends Request {
  authUser?: StoredUser;
  authSession?: ActiveSession;
  authToken?: string;
}

function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Sessão não autenticada.' });
    return;
  }
  const token = authHeader.slice(7).trim();
  const payload = verifySessionToken(token);
  if (!payload) {
    res.status(401).json({ error: 'Sessão inválida ou expirada. Faça login novamente.' });
    return;
  }

  // Após restart/hibernação do Render, garante o registro admin automaticamente
  const user =
    payload.r === 'admin' && payload.u === ADMIN_USER
      ? ensureAdminRecord()
      : db.users[payload.u];
  if (!user) {
    res.status(401).json({ error: 'Conta não encontrada.' });
    return;
  }

  const currentVersion =
    typeof user.tokenVersion === 'number' && user.tokenVersion >= 1
      ? Math.floor(user.tokenVersion)
      : 1;
  if (payload.v !== currentVersion) {
    res.status(401).json({ error: 'Sessão encerrada. Faça login novamente.' });
    return;
  }

  let sessionSongs = sessionSongsByUser.get(user.username);
  if (!sessionSongs) {
    sessionSongs = new Set<string>();
    sessionSongsByUser.set(user.username, sessionSongs);
  }

  req.authUser = user;
  req.authSession = {
    username: user.username,
    createdAt: payload.iat,
    sessionSongs,
  };
  req.authToken = token;
  next();
}

function requireAdmin(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  if (!req.authUser || req.authUser.role !== 'admin') {
    res.status(403).json({ error: 'Acesso restrito ao administrador.' });
    return;
  }
  next();
}

interface RateLimitBucket {
  count: number;
  resetAt: number;
}

function createRateLimiter(options: { windowMs: number; max: number; message: string }) {
  const buckets = new Map<string, RateLimitBucket>();
  return (req: Request, res: Response, next: NextFunction): void => {
    const now = Date.now();
    if (buckets.size > 2000) {
      for (const [k, b] of buckets.entries()) {
        if (now > b.resetAt) buckets.delete(k);
      }
    }
    const clientIp = req.ip || req.socket.remoteAddress || 'unknown';
    const key = `${clientIp}:${req.path}`;
    const existing = buckets.get(key);
    if (!existing || now > existing.resetAt) {
      buckets.set(key, { count: 1, resetAt: now + options.windowMs });
      next();
      return;
    }
    if (existing.count >= options.max) {
      res.status(429).json({ error: options.message });
      return;
    }
    existing.count += 1;
    next();
  };
}

const authAttemptLimiter = createRateLimiter({
  windowMs: 5 * 60 * 1000,
  max: 20,
  message: 'Muitas tentativas em sequência. Aguarde alguns minutos e tente novamente.',
});

const otpDispatchLimiter = createRateLimiter({
  windowMs: 10 * 60 * 1000,
  max: 10,
  message: 'Muitas solicitações de código em sequência. Aguarde alguns minutos.',
});

const checkoutLimiter = createRateLimiter({
  windowMs: 10 * 60 * 1000,
  max: 25,
  message: 'Muitas cobranças iniciadas em sequência. Aguarde alguns minutos.',
});

const apiUtilityLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  max: 60,
  message: 'Limite temporário de consultas atingido. Tente novamente em instantes.',
});

const lyricsAiLimiter = createRateLimiter({
  windowMs: 10 * 60 * 1000,
  max: 15,
  message: 'Muitas gerações de letra com IA em sequência. Aguarde alguns minutos.',
});

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);

const ALLOWED_CORS_ORIGINS = new Set<string>(
  [
    'https://localhost',
    'http://localhost',
    'capacitor://localhost',
    'http://localhost:3000',
    process.env.APP_URL || '',
    process.env.RENDER_EXTERNAL_URL || '',
  ]
    .map((o) => o.trim().replace(/\/+$/, ''))
    .filter((o) => /^https?:\/\/|^capacitor:\/\//i.test(o))
);

app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'microphone=(self)');

  const origin = typeof req.headers.origin === 'string' ? req.headers.origin.replace(/\/+$/, '') : '';
  if (origin && ALLOWED_CORS_ORIGINS.has(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, OPTIONS');
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
  }
  next();
});

const defaultJsonParser = express.json({ limit: '1mb' });
const lyricsJsonParser = express.json({ limit: '15mb' });

app.use((req, res, next) => {
  if (req.path === '/api/ai/generate-lyrics') {
    next();
    return;
  }
  defaultJsonParser(req, res, next);
});
app.use((err: unknown, _req: Request, res: Response, next: NextFunction) => {
  if (err && typeof err === 'object' && 'type' in err) {
    const errType = (err as { type?: string }).type;
    if (errType === 'entity.parse.failed') {
      res.status(400).json({ error: 'Formato JSON inválido.' });
      return;
    }
    if (errType === 'entity.too.large') {
      res.status(413).json({ error: 'Arquivo de áudio muito grande para transcrição (máx. ~4 min em 8 kHz).' });
      return;
    }
  }
  next(err);
});

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, app: 'PiuKê', timestamp: new Date().toISOString() });
});

// --- Auth, Email Verification & Password Recovery Routes ---
app.get('/api/auth/bootstrap-status', (_req, res) => {
  const { needsClaim } = getAdminConfiguredState();
  const plans = getPlansConfig();
  res.json({
    adminUsername: ADMIN_USER,
    adminNeedsClaim: needsClaim,
    freeTrialSongs: db.settings.freeTrialSongs,
    subscriptionPriceBrl: plans.monthly_pix.amountBrl,
    annualPriceBrl: plans.annual_card.amountBrl,
    annualMonthlyBrl: plans.annual_card.monthlyEquivalentBrl,
    pixTestMode: !MP_ACCESS_TOKEN && !CHECKOUT_URL_MONTHLY && !CHECKOUT_URL_ANNUAL,
    emailPreviewMode: !RESEND_API_KEY,
  });
});

app.post('/api/auth/claim-admin', authAttemptLimiter, (req, res) => {
  const { hasEnvPass, needsClaim } = getAdminConfiguredState();
  if (hasEnvPass || !needsClaim) {
    res.status(409).json({ error: 'A senha do administrador já foi configurada.' });
    return;
  }
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  if (password.length < 6 || password.length > 128) {
    res.status(400).json({ error: 'Defina uma senha de administrador com pelo menos 6 caracteres.' });
    return;
  }
  const hashed = hashSecret(password);
  db.adminClaimedHash = hashed;
  const adminUser = ensureAdminRecord();
  adminUser.passwordHash = hashed;
  saveDb(db);

  const token = issueSession(adminUser.username);
  res.json(serializeUserSession(adminUser, token));
});

app.post('/api/auth/register', otpDispatchLimiter, async (req, res) => {
  const username = normalizeUsername(req.body?.username);
  const email = normalizeEmail(req.body?.email);
  const password = typeof req.body?.password === 'string' ? req.body.password : '';

  if (!username) {
    res.status(400).json({
      error: 'Usuário inválido. Use 3 a 32 caracteres (letras, números, ponto, traço ou underline).',
    });
    return;
  }
  if (username === ADMIN_USER) {
    res.status(400).json({ error: 'Este nome de usuário é reservado.' });
    return;
  }
  if (!email) {
    res.status(400).json({ error: 'Informe um endereço de e-mail válido.' });
    return;
  }
  if (password.length < 6 || password.length > 128) {
    res.status(400).json({ error: 'A senha deve ter no mínimo 6 caracteres.' });
    return;
  }
  if (db.users[username]) {
    res.status(409).json({ error: 'Este nome de usuário já está em uso.' });
    return;
  }
  if (findUserByEmail(email)) {
    res.status(409).json({
      error: 'Este e-mail já possui conta cadastrada. Faça login ou recupere a senha.',
    });
    return;
  }

  const code = generateSixDigitCode();
  const newUser: StoredUser = {
    username,
    email,
    emailVerified: false,
    passwordHash: hashSecret(password),
    role: 'user',
    planStatus: 'trial',
    planType: null,
    trialSongsRemaining: db.settings.freeTrialSongs,
    validUntil: null,
    verificationCodeHash: hashSecret(code),
    verificationExpiresAt: Date.now() + 15 * 60 * 1000,
    verificationAttempts: 0,
    createdAt: new Date().toISOString(),
  };
  db.users[username] = newUser;
  saveDb(db);

  const delivery = await sendOtpEmail(
    email,
    'Confirme seu e-mail no PiuKê',
    code,
    'confirmar seu cadastro'
  );

  res.status(201).json({
    ok: true,
    email,
    username,
    requiresVerification: true,
    deliveredByEmail: delivery.delivered,
    previewCode: delivery.previewCode,
  });
});

app.post('/api/auth/verify-email', authAttemptLimiter, (req, res) => {
  const email = normalizeEmail(req.body?.email);
  const code = typeof req.body?.code === 'string' ? req.body.code.replace(/\D/g, '') : '';

  if (!email || code.length !== 6) {
    res.status(400).json({ error: 'Informe o e-mail e o código de 6 dígitos.' });
    return;
  }

  const user = findUserByEmail(email);
  if (!user) {
    res.status(404).json({ error: 'Conta não encontrada para este e-mail.' });
    return;
  }
  if (user.emailVerified) {
    const token = issueSession(user.username);
    res.json(serializeUserSession(user, token));
    return;
  }
  if ((user.verificationAttempts ?? 0) >= 5) {
    res.status(429).json({ error: 'Muitas tentativas. Solicite um novo código.' });
    return;
  }
  if (!user.verificationCodeHash || !user.verificationExpiresAt || Date.now() > user.verificationExpiresAt) {
    res.status(400).json({ error: 'Código expirado. Clique em Reenviar código.' });
    return;
  }

  if (!verifySecretHash(code, user.verificationCodeHash)) {
    user.verificationAttempts = (user.verificationAttempts ?? 0) + 1;
    saveDb(db);
    res.status(400).json({ error: 'Código incorreto. Confira os 6 dígitos.' });
    return;
  }

  user.emailVerified = true;
  user.verificationCodeHash = null;
  user.verificationExpiresAt = null;
  user.verificationAttempts = 0;
  saveDb(db);

  const token = issueSession(user.username);
  res.json(serializeUserSession(user, token));
});

app.post('/api/auth/resend-code', otpDispatchLimiter, async (req, res) => {
  const email = normalizeEmail(req.body?.email);
  if (!email) {
    res.status(400).json({ error: 'Informe um e-mail válido.' });
    return;
  }
  const user = findUserByEmail(email);
  if (!user) {
    res.json({ ok: true });
    return;
  }
  if (user.emailVerified) {
    res.status(400).json({ error: 'Este e-mail já foi confirmado. Faça login.' });
    return;
  }

  const code = generateSixDigitCode();
  user.verificationCodeHash = hashSecret(code);
  user.verificationExpiresAt = Date.now() + 15 * 60 * 1000;
  user.verificationAttempts = 0;
  saveDb(db);

  const delivery = await sendOtpEmail(
    email,
    'Novo código de verificação — PiuKê',
    code,
    'confirmar seu cadastro'
  );

  res.json({
    ok: true,
    deliveredByEmail: delivery.delivered,
    previewCode: delivery.previewCode,
  });
});

app.post('/api/auth/forgot-password', otpDispatchLimiter, async (req, res) => {
  const email = normalizeEmail(req.body?.email);
  if (!email) {
    res.status(400).json({ error: 'Informe um e-mail válido.' });
    return;
  }
  const user = findUserByEmail(email);
  if (!user || user.role === 'admin') {
    // Evita enumeração de contas quando o serviço real de e-mail está ativo
    res.json({
      ok: true,
      deliveredByEmail: Boolean(RESEND_API_KEY),
    });
    return;
  }

  const code = generateSixDigitCode();
  user.resetCodeHash = hashSecret(code);
  user.resetExpiresAt = Date.now() + 15 * 60 * 1000;
  user.resetAttempts = 0;
  saveDb(db);

  const delivery = await sendOtpEmail(
    email,
    'Código para redefinir sua senha no PiuKê',
    code,
    'redefinir sua senha'
  );

  res.json({
    ok: true,
    deliveredByEmail: delivery.delivered,
    previewCode: delivery.previewCode,
  });
});

app.post('/api/auth/reset-password', authAttemptLimiter, (req, res) => {
  const email = normalizeEmail(req.body?.email);
  const code = typeof req.body?.code === 'string' ? req.body.code.replace(/\D/g, '') : '';
  const newPassword = typeof req.body?.newPassword === 'string' ? req.body.newPassword : '';

  if (!email || code.length !== 6) {
    res.status(400).json({ error: 'Informe o e-mail e o código de 6 dígitos.' });
    return;
  }
  if (newPassword.length < 6 || newPassword.length > 128) {
    res.status(400).json({ error: 'A nova senha deve ter pelo menos 6 caracteres.' });
    return;
  }

  const user = findUserByEmail(email);
  if (!user || user.role === 'admin') {
    res.status(400).json({ error: 'Código inválido ou expirado.' });
    return;
  }
  if ((user.resetAttempts ?? 0) >= 5) {
    res.status(429).json({ error: 'Muitas tentativas. Solicite um novo código.' });
    return;
  }
  if (!user.resetCodeHash || !user.resetExpiresAt || Date.now() > user.resetExpiresAt) {
    res.status(400).json({ error: 'Código expirado. Peça um novo código de recuperação.' });
    return;
  }
  if (!verifySecretHash(code, user.resetCodeHash)) {
    user.resetAttempts = (user.resetAttempts ?? 0) + 1;
    saveDb(db);
    res.status(400).json({ error: 'Código incorreto.' });
    return;
  }

  user.passwordHash = hashSecret(newPassword);
  user.emailVerified = true;
  user.resetCodeHash = null;
  user.resetExpiresAt = null;
  user.resetAttempts = 0;
  revokeAllUserSessions(user.username);
  saveDb(db);

  res.json({ ok: true });
});

app.post('/api/auth/login', authAttemptLimiter, async (req, res) => {
  const rawIdentifier =
    typeof req.body?.identifier === 'string'
      ? req.body.identifier
      : typeof req.body?.username === 'string'
        ? req.body.username
        : '';
  const identifier = rawIdentifier.trim().toLowerCase();
  const password = typeof req.body?.password === 'string' ? req.body.password : '';

  if (identifier.length < 3 || identifier.length > 120) {
    res.status(400).json({ error: 'Informe seu usuário ou e-mail.' });
    return;
  }
  if (password.length < 4 || password.length > 128) {
    res.status(400).json({ error: 'Informe sua senha.' });
    return;
  }

  // Admin login
  if (identifier === ADMIN_USER || identifier === `${ADMIN_USER}@piuke.app`) {
    const { hasEnvPass, needsClaim } = getAdminConfiguredState();
    if (needsClaim) {
      res.status(409).json({
        needsAdminClaim: true,
        error: 'Primeiro acesso do administrador: defina a senha de admin agora.',
      });
      return;
    }

    const valid = hasEnvPass
      ? timingSafeStringEqual(password, ENV_ADMIN_PASS)
      : Boolean(db.adminClaimedHash && verifySecretHash(password, db.adminClaimedHash));

    if (!valid) {
      res.status(401).json({ error: 'Usuário ou senha inválidos.' });
      return;
    }

    const adminUser = ensureAdminRecord();
    const token = issueSession(adminUser.username);
    res.json(serializeUserSession(adminUser, token));
    return;
  }

  const existing = findUserByIdentifier(identifier);
  if (!existing || !verifySecretHash(password, existing.passwordHash)) {
    res.status(401).json({ error: 'Usuário/e-mail ou senha inválidos.' });
    return;
  }

  if (!existing.emailVerified) {
    const code = generateSixDigitCode();
    existing.verificationCodeHash = hashSecret(code);
    existing.verificationExpiresAt = Date.now() + 15 * 60 * 1000;
    existing.verificationAttempts = 0;
    saveDb(db);
    const delivery = await sendOtpEmail(
      existing.email,
      'Confirme seu e-mail no PiuKê',
      code,
      'confirmar seu cadastro'
    );
    res.status(403).json({
      needsEmailVerification: true,
      email: existing.email,
      previewCode: delivery.previewCode,
      error: 'Confirme seu e-mail com o código de 6 dígitos antes de entrar.',
    });
    return;
  }

  const token = issueSession(existing.username);
  res.json(serializeUserSession(existing, token));
});

app.get('/api/auth/me', requireAuth, (req: AuthenticatedRequest, res) => {
  res.json(serializeUserSession(req.authUser!, req.authToken!));
});

app.post('/api/auth/logout', requireAuth, (req: AuthenticatedRequest, res) => {
  if (req.authUser) {
    revokeAllUserSessions(req.authUser.username);
  }
  res.json({ ok: true });
});

// --- Usage & Trial Credits (Free Replay per Session) ---
app.post('/api/usage/consume', requireAuth, (req: AuthenticatedRequest, res) => {
  const user = req.authUser!;
  const session = req.authSession!;
  const songKey = typeof req.body?.songKey === 'string' ? req.body.songKey.trim().slice(0, 160) : '';
  const status = computeEffectivePlanStatus(user);

  if (user.role === 'admin' || status === 'active') {
    res.json({
      allowed: true,
      replayedFree: false,
      trialSongsRemaining: user.role === 'admin' ? 999999 : user.trialSongsRemaining,
      planStatus: status,
    });
    return;
  }

  if (songKey && session.sessionSongs.has(songKey)) {
    res.json({
      allowed: true,
      replayedFree: true,
      trialSongsRemaining: user.trialSongsRemaining,
      planStatus: status,
    });
    return;
  }

  if (user.trialSongsRemaining <= 0) {
    user.planStatus = 'expired';
    saveDb(db);
    res.json({
      allowed: false,
      replayedFree: false,
      trialSongsRemaining: 0,
      planStatus: 'expired',
    });
    return;
  }

  user.trialSongsRemaining -= 1;
  if (user.trialSongsRemaining <= 0) {
    user.planStatus = 'expired';
  }
  if (songKey) {
    session.sessionSongs.add(songKey);
  }
  saveDb(db);

  res.json({
    allowed: true,
    replayedFree: false,
    trialSongsRemaining: user.trialSongsRemaining,
    planStatus: user.planStatus,
  });
});

// --- Dual-Plan Checkout (Monthly Pix + Annual Card/Pix via Intermediary or Direct Pix) ---
async function createDirectPixCharge(user: StoredUser, planId: PlanId) {
  const plans = getPlansConfig();
  const plan = plans[planId];
  const chargeId = `piuke_${crypto.randomBytes(8).toString('hex')}`;
  let pixCopyPaste = buildPixCopyPastePayload(chargeId, plan.amountBrl);
  let externalId = chargeId;
  let qrCodeDataUrl: string | undefined;

  if (MP_ACCESS_TOKEN) {
    try {
      const mpResp = await fetch('https://api.mercadopago.com/v1/payments', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${MP_ACCESS_TOKEN}`,
          'X-Idempotency-Key': chargeId,
        },
        body: JSON.stringify({
          transaction_amount: plan.amountBrl,
          description: `${plan.name} - ${user.username}`,
          payment_method_id: 'pix',
          external_reference: chargeId,
          payer: { email: user.email },
        }),
      });
      if (mpResp.ok) {
        const mpData = (await mpResp.json()) as {
          id?: string | number;
          point_of_interaction?: {
            transaction_data?: {
              qr_code?: string;
              qr_code_base64?: string;
            };
          };
        };
        if (mpData.id) externalId = String(mpData.id);
        const txData = mpData.point_of_interaction?.transaction_data;
        if (txData?.qr_code) pixCopyPaste = txData.qr_code;
        if (txData?.qr_code_base64) qrCodeDataUrl = `data:image/png;base64,${txData.qr_code_base64}`;
      }
    } catch {
      // Fallback to local EMV Pix QR
    }
  }

  if (!qrCodeDataUrl) {
    qrCodeDataUrl = await QRCode.toDataURL(pixCopyPaste, {
      width: 240,
      margin: 2,
      color: { dark: '#0F172A', light: '#FFFFFF' },
    });
  }

  const charge: StoredPixCharge = {
    chargeId,
    username: user.username,
    email: user.email,
    planId,
    durationDays: plan.durationDays,
    externalId,
    pixCopyPaste,
    amountBrl: plan.amountBrl,
    status: 'pending',
    createdAt: new Date().toISOString(),
  };
  db.pixCharges[chargeId] = charge;
  saveDb(db);

  return {
    mode: 'direct_pix' as const,
    planId,
    durationDays: plan.durationDays,
    chargeId: charge.chargeId,
    pixCopyPaste: charge.pixCopyPaste,
    qrCodeDataUrl,
    amountBrl: charge.amountBrl,
    status: charge.status,
    testMode: !MP_ACCESS_TOKEN && !plan.checkoutUrl,
  };
}

app.post('/api/checkout/start', requireAuth, checkoutLimiter, async (req: AuthenticatedRequest, res) => {
  const user = req.authUser!;
  const planId = req.body?.planId === 'annual_card' ? 'annual_card' : 'monthly_pix';
  const plans = getPlansConfig();
  const plan = plans[planId];

  // Modo 1: Plataforma intermediadora (Kiwify / Cakto / Hotmart) - não expõe CPF
  if (plan.checkoutUrl) {
    const safeUrl = buildSafeHostedCheckoutUrl(plan.checkoutUrl, user.email, user.username);
    if (safeUrl) {
      res.json({
        mode: 'hosted_checkout',
        planId,
        durationDays: plan.durationDays,
        amountBrl: plan.amountBrl,
        checkoutUrl: safeUrl,
        testMode: false,
      });
      return;
    }
  }

  // Modo 2: Pix Dinâmico direto (ou modo teste no preview)
  const chargePayload = await createDirectPixCharge(user, planId);
  res.json(chargePayload);
});

app.post('/api/pix/create', requireAuth, checkoutLimiter, async (req: AuthenticatedRequest, res) => {
  const planId = req.body?.planId === 'annual_card' ? 'annual_card' : 'monthly_pix';
  const payload = await createDirectPixCharge(req.authUser!, planId);
  res.json(payload);
});

app.get('/api/pix/status/:chargeId', requireAuth, (req: AuthenticatedRequest, res) => {
  const chargeId = String(req.params.chargeId || '');
  const charge = db.pixCharges[chargeId];
  if (!charge) {
    res.status(404).json({ error: 'Cobrança não encontrada.' });
    return;
  }
  if (charge.username !== req.authUser!.username && req.authUser!.role !== 'admin') {
    res.status(403).json({ error: 'Sem permissão para consultar esta cobrança.' });
    return;
  }
  const owner = db.users[charge.username];
  res.json({
    status: charge.status,
    planStatus: owner ? computeEffectivePlanStatus(owner) : 'expired',
    planType: owner?.planType ?? null,
    validUntil: owner?.validUntil ?? null,
  });
});

function activateUserSubscription(user: StoredUser, days: number, planType: 'monthly' | 'annual'): void {
  if (user.role === 'admin') return;
  user.planStatus = 'active';
  user.planType = planType;
  const baseMs =
    user.validUntil && new Date(user.validUntil).getTime() > Date.now()
      ? new Date(user.validUntil).getTime()
      : Date.now();
  user.validUntil = new Date(baseMs + days * 24 * 60 * 60 * 1000).toISOString();
}

function approveChargeById(charge: StoredPixCharge): void {
  if (charge.status === 'paid') return;
  charge.status = 'paid';
  charge.paidAt = new Date().toISOString();
  const user = db.users[charge.username];
  if (user) {
    const days = charge.durationDays || (charge.planId === 'annual_card' ? 365 : 30);
    const planType = charge.planId === 'annual_card' || days >= 300 ? 'annual' : 'monthly';
    activateUserSubscription(user, days, planType);
  }
  saveDb(db);
}

app.post('/api/pix/simulate-approve', requireAuth, (req: AuthenticatedRequest, res) => {
  const isLiveGateway = Boolean(MP_ACCESS_TOKEN || CHECKOUT_URL_MONTHLY || CHECKOUT_URL_ANNUAL);
  if (isLiveGateway) {
    res.status(403).json({ error: 'Simulação desabilitada quando um gateway real está ativo.' });
    return;
  }

  const chargeId = typeof req.body?.chargeId === 'string' ? req.body.chargeId : '';
  const planId: PlanId = req.body?.planId === 'annual_card' ? 'annual_card' : 'monthly_pix';

  if (chargeId && db.pixCharges[chargeId]) {
    const charge = db.pixCharges[chargeId];
    if (charge.username !== req.authUser!.username && req.authUser!.role !== 'admin') {
      res.status(403).json({ error: 'Sem permissão para aprovar esta cobrança.' });
      return;
    }
    approveChargeById(charge);
  } else {
    const days = planId === 'annual_card' ? 365 : 30;
    const planType = planId === 'annual_card' ? 'annual' : 'monthly';
    activateUserSubscription(req.authUser!, days, planType);
    saveDb(db);
  }

  const owner = db.users[req.authUser!.username];
  res.json({
    ok: true,
    status: 'paid',
    planStatus: owner ? computeEffectivePlanStatus(owner) : 'active',
    planType: owner?.planType ?? null,
    validUntil: owner?.validUntil ?? null,
  });
});

// Webhook Mercado Pago direto
app.post('/api/pix/webhook', async (req, res) => {
  const paymentId = String(
    req.body?.data?.id || req.query?.['data.id'] || req.query?.id || req.body?.chargeId || ''
  ).trim();
  if (!paymentId) {
    res.json({ ok: true });
    return;
  }

  let approved = false;
  let mpExternalRef = '';
  let mpAmount = 0;
  let mpCurrency = 'BRL';

  if (MP_ACCESS_TOKEN && /^\d+$/.test(paymentId)) {
    try {
      const mpCheck = await fetch(`https://api.mercadopago.com/v1/payments/${paymentId}`, {
        headers: { Authorization: `Bearer ${MP_ACCESS_TOKEN}` },
      });
      if (mpCheck.ok) {
        const data = (await mpCheck.json()) as {
          status?: string;
          external_reference?: string;
          transaction_amount?: number;
          currency_id?: string;
        };
        if (data.status === 'approved') {
          approved = true;
          mpExternalRef = String(data.external_reference || '').trim();
          mpAmount = Number(data.transaction_amount ?? 0);
          mpCurrency = String(data.currency_id || 'BRL').toUpperCase();
        }
      }
    } catch {
      approved = false;
    }
  } else if (
    PIX_WEBHOOK_SECRET &&
    typeof req.body?.secret === 'string' &&
    timingSafeStringEqual(req.body.secret, PIX_WEBHOOK_SECRET) &&
    req.body?.status === 'approved'
  ) {
    approved = true;
  }

  if (approved) {
    const match = Object.values(db.pixCharges).find(
      (c) =>
        c.externalId === paymentId ||
        c.chargeId === paymentId ||
        (mpExternalRef && c.chargeId === mpExternalRef)
    );
    if (match && match.status !== 'paid') {
      const amountValid = mpAmount === 0 || (mpAmount >= match.amountBrl - 0.01 && mpCurrency === 'BRL');
      if (amountValid) {
        approveChargeById(match);
      }
    }
  }

  res.json({ ok: true });
});

// Webhook universal para intermediadoras (Kiwify / Cakto / Hotmart)
app.post('/api/webhooks/platform', (req, res) => {
  if (!PIX_WEBHOOK_SECRET) {
    res.status(503).json({ error: 'PIX_WEBHOOK_SECRET não configurado no servidor.' });
    return;
  }

  const tokenReceived = String(
    req.headers['x-webhook-token'] || req.body?.signature || req.body?.token || ''
  ).trim();
  if (!tokenReceived || !timingSafeStringEqual(tokenReceived, PIX_WEBHOOK_SECRET)) {
    res.status(403).json({ error: 'Assinatura de webhook inválida.' });
    return;
  }

  const orderStatus = String(req.body?.order_status || req.body?.status || '').toLowerCase();
  if (!['paid', 'approved', 'order_approved'].includes(orderStatus)) {
    res.json({ ignored: true });
    return;
  }

  const rawEmail =
    req.body?.Customer?.email ||
    req.body?.customer?.email ||
    req.body?.email ||
    '';
  const rawUsername = req.body?.TrackingParameters?.s1 || req.body?.s1 || '';
  const plans = getPlansConfig();
  const amount = Number(
    req.body?.Commissions?.charge_amount || req.body?.amount || plans.monthly_pix.amountBrl
  );

  const user =
    (typeof rawEmail === 'string' && rawEmail ? findUserByEmail(rawEmail) : undefined) ||
    (typeof rawUsername === 'string' && rawUsername ? db.users[rawUsername.toLowerCase()] : undefined);

  if (!user) {
    res.status(404).json({ error: 'Usuário não localizado para liberação.' });
    return;
  }

  const days = Number.isFinite(amount) && amount >= plans.annual_card.amountBrl * 0.9 ? 365 : 30;
  const planType = days >= 300 ? 'annual' : 'monthly';
  activateUserSubscription(user, days, planType);
  saveDb(db);

  res.json({ ok: true, unlockedDays: days, planType });
});

// --- Admin Management Routes ---
app.get('/api/admin/overview', requireAuth, requireAdmin, (_req, res) => {
  const users = Object.values(db.users)
    .map((u) => ({
      username: u.username,
      email: u.email,
      emailVerified: u.emailVerified,
      role: u.role,
      planStatus: computeEffectivePlanStatus(u),
      planType: u.planType,
      trialSongsRemaining: u.trialSongsRemaining,
      validUntil: u.validUntil,
      createdAt: u.createdAt,
    }))
    .sort((a, b) => (a.role === 'admin' ? -1 : b.createdAt.localeCompare(a.createdAt)));

  const charges = Object.values(db.pixCharges)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, 30);

  res.json({
    settings: db.settings,
    pixTestMode: !MP_ACCESS_TOKEN && !CHECKOUT_URL_MONTHLY && !CHECKOUT_URL_ANNUAL,
    users,
    charges,
  });
});

app.patch('/api/admin/settings', requireAuth, requireAdmin, (req, res) => {
  const trialRaw = Number(req.body?.freeTrialSongs);
  const priceRaw = Number(req.body?.subscriptionPriceBrl);
  const annualRaw =
    req.body?.annualPriceBrl !== undefined
      ? Number(req.body.annualPriceBrl)
      : db.settings.annualPriceBrl;

  if (!Number.isFinite(trialRaw) || trialRaw < 2 || trialRaw > 5) {
    res.status(400).json({ error: 'O teste grátis deve ficar entre 2 e 5 músicas.' });
    return;
  }
  if (!Number.isFinite(priceRaw) || priceRaw < 1 || priceRaw > 9999) {
    res.status(400).json({ error: 'Informe um valor mensal válido em reais.' });
    return;
  }
  if (!Number.isFinite(annualRaw) || annualRaw < 12 || annualRaw > 99999) {
    res.status(400).json({ error: 'Informe um valor anual válido em reais.' });
    return;
  }

  db.settings.freeTrialSongs = Math.round(trialRaw);
  db.settings.subscriptionPriceBrl = Math.round(priceRaw * 100) / 100;
  db.settings.annualPriceBrl = Math.round(annualRaw * 100) / 100;
  saveDb(db);
  res.json({ settings: db.settings });
});

app.post('/api/admin/users/:username/plan', requireAuth, requireAdmin, (req, res) => {
  const username = normalizeUsername(req.params.username);
  if (!username || !db.users[username]) {
    res.status(404).json({ error: 'Usuário não encontrado.' });
    return;
  }
  const target = db.users[username];
  if (target.role === 'admin') {
    res.status(400).json({ error: 'A conta admin já possui acesso ilimitado.' });
    return;
  }
  const action = String(req.body?.action || '');
  if (action === 'activate') {
    activateUserSubscription(target, 30, 'monthly');
  } else if (action === 'activate_annual') {
    activateUserSubscription(target, 365, 'annual');
  } else if (action === 'reset_trial') {
    target.planStatus = 'trial';
    target.planType = null;
    target.trialSongsRemaining = db.settings.freeTrialSongs;
    target.validUntil = null;
  } else if (action === 'expire') {
    target.planStatus = 'expired';
    target.planType = null;
    target.trialSongsRemaining = 0;
    target.validUntil = null;
  } else {
    res.status(400).json({ error: 'Ação inválida.' });
    return;
  }
  saveDb(db);
  res.json({ ok: true });
});

app.post('/api/admin/charges/:chargeId/approve', requireAuth, requireAdmin, (req, res) => {
  const chargeId = String(req.params.chargeId || '');
  const charge = db.pixCharges[chargeId];
  if (!charge) {
    res.status(404).json({ error: 'Cobrança não encontrada.' });
    return;
  }
  approveChargeById(charge);
  res.json({ ok: true });
});

// --- Server-Side Gemini 3.5 Flash-Lite Proxy Routes ---
app.post('/api/ai/clean-title', requireAuth, apiUtilityLimiter, async (req, res) => {
  const filename = typeof req.body?.filename === 'string' ? req.body.filename.trim().slice(0, 200) : '';
  if (!filename) {
    res.status(400).json({ error: 'Nome do arquivo ausente.' });
    return;
  }
  const ai = getGeminiClient();
  if (!ai) {
    res.status(503).json({ error: 'Gemini não configurado no servidor.' });
    return;
  }

  try {
    const interaction = await ai.interactions.create({
      model: 'gemini-3.5-flash-lite',
      input: `Extraia apenas o artista original e o título limpo da música (removendo extensão, bitrate, "karaoke", "karaokê", "playback", "instrumental", "com letra", "oficial", "HD", "4K" ou nomes de canais do YouTube) a partir de "${filename}".`,
      store: false,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            artist: { type: 'string', description: 'Nome limpo do artista ou banda (vazio se desconhecido).' },
            title: { type: 'string', description: 'Título limpo da música.' },
          },
          required: ['artist', 'title'],
        },
      },
    });
    const text = interaction.output_text?.trim();
    if (!text) {
      res.status(502).json({ error: 'Resposta vazia do Gemini.' });
      return;
    }
    const parsed = JSON.parse(text) as { artist?: string; title?: string };
    res.json({
      artist: String(parsed.artist || '').trim(),
      title: String(parsed.title || filename).trim(),
    });
  } catch (err) {
    console.error('[Gemini clean-title error]', err);
    res.status(502).json({ error: 'Falha ao consultar Gemini.' });
  }
});

app.post('/api/ai/judge', requireAuth, apiUtilityLimiter, async (req, res) => {
  const songTitle = typeof req.body?.songTitle === 'string' ? req.body.songTitle.trim().slice(0, 120) : 'Música';
  const total = Math.max(0, Math.min(100, Math.round(Number(req.body?.total ?? 0))));
  const pitchAccuracy = Math.max(0, Math.min(100, Math.round(Number(req.body?.pitchAccuracy ?? 0))));
  const rhythmPresence = Math.max(0, Math.min(100, Math.round(Number(req.body?.rhythmPresence ?? 0))));
  const stability = Math.max(0, Math.min(100, Math.round(Number(req.body?.stability ?? 0))));

  const ai = getGeminiClient();
  if (!ai) {
    res.status(503).json({ error: 'Gemini não configurado no servidor.' });
    return;
  }

  try {
    const interaction = await ai.interactions.create({
      model: 'gemini-3.5-flash-lite',
      system_instruction:
        'Você é o PiuKê, um passarinho canário jurado bem-humorado e carismático de karaokê brasileiro. Escreva no máximo 2 frases curtas, criativas e divertidas em português do Brasil reagindo à nota sem usar hashtags ou markdown.',
      input: `Música: "${songTitle}". Nota final: ${total}/100 (Afinação: ${pitchAccuracy}%, Ritmo e presença: ${rhythmPresence}%, Firmeza vocal: ${stability}%).`,
      store: false,
    });
    const comment = interaction.output_text?.trim();
    if (!comment) {
      res.status(502).json({ error: 'Resposta vazia do jurado Gemini.' });
      return;
    }
    res.json({ comment, source: 'gemini' });
  } catch (err) {
    console.error('[Gemini judge error]', err);
    res.status(502).json({ error: 'Falha ao gerar comentário do jurado.' });
  }
});

const ALLOWED_LYRICS_AUDIO_MIMES = new Set([
  'audio/wav',
  'audio/mpeg',
  'audio/mp3',
  'audio/mp4',
  'audio/m4a',
  'audio/ogg',
  'audio/webm',
]);

function extractValidLrc(rawText: string): string | null {
  const cleaned = rawText
    .replace(/```(?:lrc|text)?/gi, '')
    .replace(/```/g, '')
    .trim();

  const validLines: string[] = [];
  const lineRegex = /^\[(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?\]\s*(.+)$/;

  for (const rawLine of cleaned.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    const match = trimmed.match(lineRegex);
    if (!match) continue;
    const min = String(parseInt(match[1], 10)).padStart(2, '0');
    const sec = String(Math.min(59, parseInt(match[2], 10))).padStart(2, '0');
    const frac = match[3] ? match[3].slice(0, 2).padEnd(2, '0') : '00';
    const text = match[4].trim();
    if (text && !/^\[.*\]$/.test(text)) {
      validLines.push(`[${min}:${sec}.${frac}] ${text}`);
    }
  }

  return validLines.length > 0 ? validLines.join('\n') : null;
}

// --- Rota Opcional: Gerar / Transcrever / Sincronizar Letra LRC com Google Gemini Grátis ---
app.post(
  '/api/ai/generate-lyrics',
  requireAuth,
  lyricsAiLimiter,
  lyricsJsonParser,
  async (req, res) => {
    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).json({
        error:
          'A chave gratuita GEMINI_API_KEY não está configurada no servidor (Render / variáveis de ambiente). Configure para ativar a geração de letras com IA.',
      });
      return;
    }

    const title =
      typeof req.body?.title === 'string' ? req.body.title.trim().slice(0, 160) : '';
    const artist =
      typeof req.body?.artist === 'string' ? req.body.artist.trim().slice(0, 120) : '';
    const plainLyrics =
      typeof req.body?.plainLyrics === 'string'
        ? req.body.plainLyrics.trim().slice(0, 12000)
        : '';
    const customPrompt =
      typeof req.body?.customPrompt === 'string'
        ? req.body.customPrompt.trim().slice(0, 600)
        : '';

    const rawDuration = Number(req.body?.durationSec);
    const durationSec =
      Number.isFinite(rawDuration) && rawDuration >= 15
        ? Math.min(1200, Math.round(rawDuration))
        : 180;

    const rawAudioBase64 =
      typeof req.body?.audioBase64 === 'string' ? req.body.audioBase64.trim() : '';
    const rawMimeType =
      typeof req.body?.mimeType === 'string'
        ? req.body.mimeType.trim().toLowerCase()
        : 'audio/wav';

    const hasAudio = rawAudioBase64.length > 0;
    let sanitizedAudioBase64 = '';

    if (hasAudio) {
      if (!ALLOWED_LYRICS_AUDIO_MIMES.has(rawMimeType)) {
        res.status(400).json({ error: 'Formato de áudio não suportado para transcrição.' });
        return;
      }
      sanitizedAudioBase64 = rawAudioBase64
        .replace(/^data:audio\/[a-z0-9.+-]+;base64,/i, '')
        .replace(/\s+/g, '');
      if (
        sanitizedAudioBase64.length < 100 ||
        sanitizedAudioBase64.length > 13_500_000 ||
        !/^[A-Za-z0-9+/=]+$/.test(sanitizedAudioBase64)
      ) {
        res.status(400).json({ error: 'Áudio inválido ou acima do limite para transcrição.' });
        return;
      }
    }

    if (!hasAudio && !plainLyrics && !customPrompt && !title) {
      res.status(400).json({
        error: 'Informe o áudio, o título da música, a letra ou um pedido para a IA.',
      });
      return;
    }

    const durMin = Math.floor(durationSec / 60);
    const durSecRem = durationSec % 60;
    const durationFormatted = `${String(durMin).padStart(2, '0')}:${String(durSecRem).padStart(2, '0')}`;

    const systemInstruction =
      'Você é um sincronizador profissional de karaokê LRC. Responda EXCLUSIVAMENTE com linhas no formato padrão LRC "[mm:ss.xx] texto do verso", uma linha por verso cantado, em ordem cronológica crescente, sem blocos markdown, sem explicações e sem cabeçalhos extras.';

    try {
      let rawOutput = '';

      if (hasAudio) {
        const audioPromptParts = [
          `Ouça o áudio desta música (duração aproximada ${durationFormatted} / ${durationSec}s) e transcreva fielmente a letra cantada sincronizada em formato LRC ([mm:ss.xx] verso).`,
          title ? `Título informado: "${title}".` : '',
          artist ? `Artista informado: "${artist}".` : '',
          plainLyrics
            ? `Referência da letra (use para grafia correta, mas respeite o tempo real ouvido no áudio):\n${plainLyrics}`
            : '',
          customPrompt ? `Instrução adicional do cantor: ${customPrompt}` : '',
          'Respeite introduções instrumentais, pausas e silêncios. Não invente versos fora do tempo nem passe da duração total.',
        ].filter(Boolean);

        const interaction = await ai.interactions.create({
          model: 'gemini-2.5-flash',
          system_instruction: systemInstruction,
          input: [
            {
              type: 'audio',
              mime_type: rawMimeType,
              data: sanitizedAudioBase64,
            },
            {
              type: 'text',
              text: audioPromptParts.join('\n'),
            },
          ],
          store: false,
        });
        rawOutput = interaction.output_text?.trim() || '';
      } else {
        const textPromptParts = [
          `Gere uma letra sincronizada em formato LRC ([mm:ss.xx] verso) distribuída naturalmente ao longo de ${durationFormatted} (${durationSec} segundos), respeitando uma introdução instrumental inicial e o encerramento antes de ${durationFormatted}.`,
          title ? `Música: "${title}".` : '',
          artist ? `Artista: "${artist}".` : '',
          plainLyrics
            ? `Sincronize exatamente os versos abaixo em timestamps [mm:ss.xx] realistas para karaokê:\n${plainLyrics}`
            : '',
          customPrompt
            ? `Pedido do usuário para criar ou adaptar a letra: ${customPrompt}`
            : !plainLyrics
              ? 'Crie/monte os versos no formato LRC para cantar em karaokê no idioma adequado à música informada.'
              : '',
        ].filter(Boolean);

        const textPrompt = textPromptParts.join('\n');

        try {
          const interaction = await ai.interactions.create({
            model: 'gemini-2.5-flash',
            system_instruction: systemInstruction,
            input: textPrompt,
            store: false,
          });
          rawOutput = interaction.output_text?.trim() || '';
        } catch (primaryErr) {
          console.warn(
            '[Gemini generate-lyrics] fallback para gemini-3.5-flash-lite:',
            (primaryErr as Error)?.message || primaryErr
          );
          const fallbackInteraction = await ai.interactions.create({
            model: 'gemini-3.5-flash-lite',
            system_instruction: systemInstruction,
            input: textPrompt,
            store: false,
          });
          rawOutput = fallbackInteraction.output_text?.trim() || '';
        }
      }

      const validLrc = extractValidLrc(rawOutput);
      if (!validLrc) {
        res.status(502).json({
          error:
            'A IA não retornou linhas LRC válidas desta vez. Tente novamente ou cole sua letra manualmente.',
        });
        return;
      }

      res.json({ lrc: validLrc, source: 'gemini' as const });
    } catch (err) {
      console.error('[Gemini generate-lyrics error]', err);
      res.status(502).json({
        error:
          'Não foi possível gerar a letra com o Gemini agora. Tente novamente em instantes ou cole a letra manualmente.',
      });
    }
  }
);

// --- Memória Coletiva de Offsets Determinísticos do YouTube (sem IA/Gemini) ---
const SYNC_VIDEO_ID_REGEX = /^[a-zA-Z0-9_-]{5,32}$/;

function computeMedian(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 0) {
    return (sorted[mid - 1] + sorted[mid]) / 2;
  }
  return sorted[mid];
}

function buildOffsetSummary(videoId: string) {
  const votes = db.youtubeOffsetVotes[videoId] || [];
  if (votes.length === 0) {
    return {
      found: false,
      videoId,
      offsetSec: 0.0,
      confidenceSamples: 0,
      preferVideoNativeLyrics: false,
    };
  }
  const offsets = votes.map((v) => v.offsetSec);
  const burnedVotes = votes.reduce((acc, v) => acc + (v.hasBurnedLyrics ? 1 : 0), 0);
  return {
    found: true,
    videoId,
    offsetSec: Number(computeMedian(offsets).toFixed(3)),
    confidenceSamples: votes.length,
    preferVideoNativeLyrics: burnedVotes > votes.length / 2,
  };
}

app.get('/api/sync/offset/:videoId', (req, res) => {
  const videoId = String(req.params.videoId || '').trim();
  if (!SYNC_VIDEO_ID_REGEX.test(videoId)) {
    res.status(400).json({ error: 'Identificador de vídeo inválido.' });
    return;
  }
  res.json(buildOffsetSummary(videoId));
});

// Evita chamadas duplicadas simultâneas ao Gemini para o mesmo vídeo inédito
const inFlightAiYoutubeSync = new Map<
  string,
  Promise<{ found: boolean; offsetSec: number; source: 'cache' | 'gemini-cached' | 'unavailable'; confidence?: number }>
>();

// --- Sincronia Automática com Gemini 2.5 Flash em Cache (1 única chamada por vídeo do YouTube) ---
app.post('/api/ai/sync-youtube', requireAuth, lyricsAiLimiter, async (req: AuthenticatedRequest, res) => {
  const videoId = typeof req.body?.videoId === 'string' ? req.body.videoId.trim() : '';
  if (!SYNC_VIDEO_ID_REGEX.test(videoId)) {
    res.status(400).json({ error: 'Identificador de vídeo do YouTube inválido.' });
    return;
  }

  const firstLyricText =
    typeof req.body?.firstLyricText === 'string'
      ? req.body.firstLyricText.trim().slice(0, 200)
      : '';
  const rawFirstTime = Number(req.body?.firstLyricTimeSec);
  const firstLyricTimeSec =
    Number.isFinite(rawFirstTime) && rawFirstTime >= 0
      ? Math.min(600, rawFirstTime)
      : 0;
  const rawDuration = Number(req.body?.durationSec);
  const durationSec =
    Number.isFinite(rawDuration) && rawDuration >= 15
      ? Math.min(1200, Math.round(rawDuration))
      : 210;

  // 1) Cache instantâneo no banco (0 ms, sem gastar cota do Gemini)
  const existingSummary = buildOffsetSummary(videoId);
  if (existingSummary.found) {
    res.json({
      found: true,
      videoId,
      offsetSec: existingSummary.offsetSec,
      confidenceSamples: existingSummary.confidenceSamples,
      source: 'cache' as const,
    });
    return;
  }

  const ai = getGeminiClient();
  if (!ai) {
    res.json({
      found: false,
      videoId,
      offsetSec: 0,
      source: 'unavailable' as const,
    });
    return;
  }

  let pending = inFlightAiYoutubeSync.get(videoId);
  if (!pending) {
    pending = (async () => {
      try {
        const youtubeUrl = `https://www.youtube.com/watch?v=${videoId}`;
        const interaction = await ai.interactions.create({
          model: 'gemini-2.5-flash',
          input: [
            {
              type: 'video',
              uri: youtubeUrl,
            },
            {
              type: 'text',
              text: [
                `Analise este vídeo do YouTube (${youtubeUrl}, duração aproximada ${durationSec}s).`,
                firstLyricText
                  ? `Identifique o segundo exato (número decimal em segundos desde 0.0 do vídeo) em que a primeira frase da letra "${firstLyricText}" começa a ser cantada ou destacada para cantar.`
                  : 'Identifique o segundo exato (número decimal em segundos desde 0.0 do vídeo) em que o primeiro verso cantado começa.',
                'Conte incluindo qualquer vinheta ou introdução do vídeo a partir de 0.0.',
                'Responda exclusivamente em JSON válido.',
              ].join('\n'),
            },
          ],
          store: false,
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: {
              type: 'object',
              properties: {
                vocalStartSec: {
                  type: 'number',
                  description: 'Segundo exato no vídeo (desde 0.0) em que o primeiro verso começa.',
                },
                confidence: {
                  type: 'number',
                  description: 'Grau de confiança entre 0.0 e 1.0.',
                },
              },
              required: ['vocalStartSec', 'confidence'],
            },
          },
        });

        const rawText = interaction.output_text?.trim() || '';
        if (!rawText) {
          return { found: false, offsetSec: 0, source: 'unavailable' as const };
        }
        const parsed = JSON.parse(rawText) as {
          vocalStartSec?: number;
          confidence?: number;
        };
        const vocalStartSec = Number(parsed.vocalStartSec);
        const confidence = Number(parsed.confidence ?? 0);

        if (
          !Number.isFinite(vocalStartSec) ||
          vocalStartSec < 0 ||
          vocalStartSec > Math.min(durationSec, 300) ||
          !Number.isFinite(confidence) ||
          confidence < 0.35
        ) {
          return { found: false, offsetSec: 0, source: 'unavailable' as const };
        }

        const rawOffset = vocalStartSec - firstLyricTimeSec;
        const offsetSec = Number(Math.max(-20, Math.min(90, rawOffset)).toFixed(2));

        // Salva no banco para nunca mais precisar chamar o Gemini neste vídeo
        if (!db.youtubeOffsetVotes[videoId]) {
          db.youtubeOffsetVotes[videoId] = [];
        }
        db.youtubeOffsetVotes[videoId].push({
          trackSignature: firstLyricText.slice(0, 80) || videoId,
          offsetSec,
          hasBurnedLyrics: false,
          username: 'gemini-auto-sync',
          createdAt: new Date().toISOString(),
        });
        saveDb(db);

        return {
          found: true,
          offsetSec,
          confidence,
          source: 'gemini-cached' as const,
        };
      } catch (err) {
        console.warn('[Gemini sync-youtube fallback]', (err as Error)?.message || err);
        return { found: false, offsetSec: 0, source: 'unavailable' as const };
      } finally {
        inFlightAiYoutubeSync.delete(videoId);
      }
    })();
    inFlightAiYoutubeSync.set(videoId, pending);
  }

  const result = await pending;
  res.json({
    ...result,
    videoId,
    confidenceSamples: result.found ? 1 : 0,
  });
});

app.post('/api/sync/offset', requireAuth, apiUtilityLimiter, (req: AuthenticatedRequest, res) => {
  const videoId = typeof req.body?.videoId === 'string' ? req.body.videoId.trim() : '';
  const trackSignature =
    typeof req.body?.trackSignature === 'string'
      ? req.body.trackSignature.trim().slice(0, 200) || 'unknown'
      : 'unknown';
  const rawOffset = Number(req.body?.offsetSec);
  const hasBurnedLyrics = Boolean(req.body?.hasBurnedLyrics);
  const voterUsername = req.authUser!.username;

  if (!SYNC_VIDEO_ID_REGEX.test(videoId)) {
    res.status(400).json({ error: 'Identificador de vídeo inválido.' });
    return;
  }
  if (!Number.isFinite(rawOffset) || rawOffset < -60 || rawOffset > 120) {
    res.status(400).json({ error: 'Offset fora da faixa permitida (-60s a 120s).' });
    return;
  }

  const existingList = db.youtubeOffsetVotes[videoId] || [];
  const filtered = existingList.filter((v) => v.username !== voterUsername);
  filtered.push({
    trackSignature,
    offsetSec: Number(rawOffset.toFixed(3)),
    hasBurnedLyrics,
    username: voterUsername,
    createdAt: new Date().toISOString(),
  });
  // Mantém as últimas 200 amostras mais recentes por vídeo
  db.youtubeOffsetVotes[videoId] = filtered.slice(-200);
  saveDb(db);

  res.json(buildOffsetSummary(videoId));
});

// --- YouTube Online Search & Direct Link Resolver (SSRF-safe, 11-char videoId allowlist) ---
interface YouTubeSearchItem {
  videoId: string;
  title: string;
  channel: string;
  durationText: string;
  durationSec: number;
  thumbnail: string;
}

const YOUTUBE_ID_REGEX = /^[a-zA-Z0-9_-]{11}$/;
const ALLOWED_YOUTUBE_HOSTS = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'music.youtube.com',
  'youtu.be',
  'www.youtu.be',
]);

function extractYouTubeVideoId(rawInput: string): string | null {
  const trimmed = rawInput.trim();
  if (!trimmed) return null;
  if (YOUTUBE_ID_REGEX.test(trimmed)) return trimmed;

  const withProto = /^https?:\/\//i.test(trimmed)
    ? trimmed
    : /^(www\.|m\.|music\.)?(youtube\.com|youtu\.be)\//i.test(trimmed)
      ? `https://${trimmed}`
      : '';
  if (!withProto) return null;

  try {
    const parsed = new URL(withProto);
    if (!ALLOWED_YOUTUBE_HOSTS.has(parsed.hostname.toLowerCase())) return null;

    if (parsed.hostname.toLowerCase().includes('youtu.be')) {
      const seg = parsed.pathname.split('/').filter(Boolean)[0] || '';
      return YOUTUBE_ID_REGEX.test(seg) ? seg : null;
    }

    const vParam = parsed.searchParams.get('v') || '';
    if (YOUTUBE_ID_REGEX.test(vParam)) return vParam;

    const segments = parsed.pathname.split('/').filter(Boolean);
    if (segments.length >= 2 && ['shorts', 'embed', 'live', 'v'].includes(segments[0])) {
      return YOUTUBE_ID_REGEX.test(segments[1]) ? segments[1] : null;
    }
    return null;
  } catch {
    return null;
  }
}

function parseDurationToSec(raw: string): number {
  const trimmed = raw.trim();
  if (!trimmed) return 0;
  // ISO 8601 (YouTube Data API v3, e.g. PT3M45S)
  const isoMatch = /^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/i.exec(trimmed);
  if (isoMatch) {
    const h = Number(isoMatch[1] || 0);
    const m = Number(isoMatch[2] || 0);
    const s = Number(isoMatch[3] || 0);
    return h * 3600 + m * 60 + s;
  }
  const parts = trimmed.split(':').map((p) => Number(p));
  if (parts.some((n) => !Number.isFinite(n))) return 0;
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  return 0;
}

function formatDurationFromSec(sec: number): string {
  if (!sec || sec <= 0) return '';
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

async function resolveYouTubeByVideoId(videoId: string): Promise<YouTubeSearchItem | null> {
  if (!YOUTUBE_ID_REGEX.test(videoId)) return null;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 6000);
  try {
    const oembedUrl = `https://www.youtube.com/oembed?url=${encodeURIComponent(
      `https://www.youtube.com/watch?v=${videoId}`
    )}&format=json`;
    const resp = await fetch(oembedUrl, {
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });
    if (!resp.ok) return null;
    const data = (await resp.json()) as { title?: string; author_name?: string };
    return {
      videoId,
      title: String(data.title || `Vídeo YouTube (${videoId})`).trim(),
      channel: String(data.author_name || 'YouTube').trim(),
      durationText: '',
      durationSec: 0,
      thumbnail: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

function extractYtInitialDataJson(html: string): unknown | null {
  const markers = ['var ytInitialData = ', 'window["ytInitialData"] = ', 'ytInitialData = '];
  for (const marker of markers) {
    const startIdx = html.indexOf(marker);
    if (startIdx === -1) continue;
    const jsonStart = html.indexOf('{', startIdx + marker.length);
    if (jsonStart === -1) continue;

    let depth = 0;
    let inString = false;
    let escaped = false;
    for (let i = jsonStart; i < html.length; i++) {
      const ch = html[i];
      if (inString) {
        if (escaped) {
          escaped = false;
        } else if (ch === '\\') {
          escaped = true;
        } else if (ch === '"') {
          inString = false;
        }
      } else {
        if (ch === '"') {
          inString = true;
        } else if (ch === '{') {
          depth++;
        } else if (ch === '}') {
          depth--;
          if (depth === 0) {
            try {
              return JSON.parse(html.slice(jsonStart, i + 1));
            } catch {
              return null;
            }
          }
        }
      }
    }
  }
  return null;
}

function collectVideoRenderers(node: unknown, out: YouTubeSearchItem[], seen: Set<string>): void {
  if (!node || out.length >= 12) return;
  if (Array.isArray(node)) {
    for (const item of node) {
      if (out.length >= 12) break;
      collectVideoRenderers(item, out, seen);
    }
    return;
  }
  if (typeof node !== 'object') return;
  const obj = node as Record<string, unknown>;

  if (obj.videoRenderer && typeof obj.videoRenderer === 'object') {
    const vr = obj.videoRenderer as Record<string, unknown>;
    const videoId = typeof vr.videoId === 'string' ? vr.videoId.trim() : '';
    if (YOUTUBE_ID_REGEX.test(videoId) && !seen.has(videoId)) {
      const titleObj = vr.title as { simpleText?: string; runs?: Array<{ text?: string }> } | undefined;
      const title =
        titleObj?.simpleText ||
        (Array.isArray(titleObj?.runs) ? titleObj.runs.map((r) => r.text || '').join('') : '');

      const ownerObj = (vr.ownerText || vr.longBylineText || vr.shortBylineText) as
        | { simpleText?: string; runs?: Array<{ text?: string }> }
        | undefined;
      const channel =
        ownerObj?.simpleText ||
        (Array.isArray(ownerObj?.runs) ? ownerObj.runs.map((r) => r.text || '').join('') : 'YouTube');

      const lenObj = vr.lengthText as { simpleText?: string } | undefined;
      const durationText = typeof lenObj?.simpleText === 'string' ? lenObj.simpleText.trim() : '';
      const durationSec = parseDurationToSec(durationText);

      // Ignora transmissões ao vivo sem duração
      if (title.trim() && durationSec > 0 && durationSec <= 1800) {
        seen.add(videoId);
        out.push({
          videoId,
          title: title.trim(),
          channel: channel.trim() || 'YouTube',
          durationText,
          durationSec,
          thumbnail: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
        });
      }
    }
    return;
  }

  for (const val of Object.values(obj)) {
    if (out.length >= 12) break;
    if (val && typeof val === 'object') {
      collectVideoRenderers(val, out, seen);
    }
  }
}

async function searchYouTubeWithDataApi(searchQuery: string): Promise<YouTubeSearchItem[]> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 7000);
  try {
    const searchUrl = `https://www.googleapis.com/youtube/v3/search?part=snippet&type=video&videoEmbeddable=true&maxResults=10&q=${encodeURIComponent(
      searchQuery
    )}&key=${encodeURIComponent(YOUTUBE_API_KEY)}`;
    const resp = await fetch(searchUrl, { signal: controller.signal });
    if (!resp.ok) return [];
    const data = (await resp.json()) as {
      items?: Array<{
        id?: { videoId?: string };
        snippet?: { title?: string; channelTitle?: string };
      }>;
    };
    const items = data.items || [];
    const ids = items
      .map((it) => it.id?.videoId || '')
      .filter((id) => YOUTUBE_ID_REGEX.test(id));
    if (ids.length === 0) return [];

    const durMap = new Map<string, number>();
    try {
      const detailsUrl = `https://www.googleapis.com/youtube/v3/videos?part=contentDetails&id=${ids.join(
        ','
      )}&key=${encodeURIComponent(YOUTUBE_API_KEY)}`;
      const dResp = await fetch(detailsUrl, { signal: controller.signal });
      if (dResp.ok) {
        const dData = (await dResp.json()) as {
          items?: Array<{ id?: string; contentDetails?: { duration?: string } }>;
        };
        for (const it of dData.items || []) {
          if (it.id && it.contentDetails?.duration) {
            durMap.set(it.id, parseDurationToSec(it.contentDetails.duration));
          }
        }
      }
    } catch {
      // ignore duration lookup failure
    }

    return items
      .filter((it) => it.id?.videoId && YOUTUBE_ID_REGEX.test(it.id.videoId))
      .map((it) => {
        const videoId = it.id!.videoId!;
        const durationSec = durMap.get(videoId) || 0;
        return {
          videoId,
          title: String(it.snippet?.title || 'Vídeo YouTube').trim(),
          channel: String(it.snippet?.channelTitle || 'YouTube').trim(),
          durationSec,
          durationText: formatDurationFromSec(durationSec),
          thumbnail: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
        };
      });
  } catch {
    return [];
  } finally {
    clearTimeout(timeout);
  }
}

async function searchYouTubePublic(searchQuery: string): Promise<YouTubeSearchItem[]> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  try {
    const url = `https://www.youtube.com/results?search_query=${encodeURIComponent(searchQuery)}&hl=pt&gl=BR`;
    const resp = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
        'Accept-Language': 'pt-BR,pt;q=0.9,en;q=0.8',
      },
    });
    if (!resp.ok) return [];
    const html = await resp.text();
    const initialData = extractYtInitialDataJson(html);
    if (!initialData) return [];

    const results: YouTubeSearchItem[] = [];
    collectVideoRenderers(initialData, results, new Set<string>());
    return results.slice(0, 10);
  } catch {
    return [];
  } finally {
    clearTimeout(timeout);
  }
}

app.get('/api/youtube/search', requireAuth, apiUtilityLimiter, async (req, res) => {
  const rawQuery = typeof req.query?.q === 'string' ? req.query.q.trim().slice(0, 120) : '';
  const karaokeOnly = req.query?.karaokeOnly !== 'false';

  if (!rawQuery) {
    res.status(400).json({ error: 'Digite o nome de uma música, artista ou cole um link do YouTube.' });
    return;
  }

  // Se o usuário colou um link ou ID direto do YouTube na barra de busca, resolve imediatamente
  const directVideoId = extractYouTubeVideoId(rawQuery);
  if (directVideoId) {
    const resolved = await resolveYouTubeByVideoId(directVideoId);
    if (!resolved) {
      res.status(404).json({ error: 'Não foi possível carregar este vídeo do YouTube.' });
      return;
    }
    res.json({ results: [resolved], queryUsed: rawQuery, directLink: true });
    return;
  }

  const searchQuery =
    karaokeOnly && !/karaok[eê]|playback|instrumental/i.test(rawQuery)
      ? `${rawQuery} karaoke`
      : rawQuery;

  let results: YouTubeSearchItem[] = [];
  if (YOUTUBE_API_KEY) {
    results = await searchYouTubeWithDataApi(searchQuery);
  }
  if (results.length === 0) {
    results = await searchYouTubePublic(searchQuery);
  }

  res.json({
    results,
    queryUsed: searchQuery,
    directLink: false,
  });
});

app.post('/api/youtube/resolve', requireAuth, apiUtilityLimiter, async (req, res) => {
  const urlOrId = typeof req.body?.urlOrId === 'string' ? req.body.urlOrId.trim().slice(0, 240) : '';
  const videoId = extractYouTubeVideoId(urlOrId);
  if (!videoId) {
    res.status(400).json({ error: 'Link do YouTube inválido. Cole uma URL do YouTube ou ID de 11 caracteres.' });
    return;
  }
  const item = await resolveYouTubeByVideoId(videoId);
  if (!item) {
    res.status(404).json({ error: 'Vídeo não encontrado ou incorporação indisponível no YouTube.' });
    return;
  }
  res.json(item);
});

async function startServer() {
  const httpServer = http.createServer(app);
  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        ws: { server: httpServer },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(
      express.static(distPath, {
        setHeaders(res, filePath) {
          if (filePath.endsWith('.webmanifest')) {
            res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
          } else if (path.basename(filePath) === 'sw.js') {
            res.setHeader('Service-Worker-Allowed', '/');
            res.setHeader('Cache-Control', 'no-cache');
          }
        },
      })
    );
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`PiuKê server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer();
