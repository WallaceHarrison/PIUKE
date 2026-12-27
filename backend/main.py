import hashlib
import hmac
import json
import os
import secrets
import sqlite3
from datetime import datetime, timedelta
from typing import Optional
from urllib.parse import urlencode, urlparse, parse_qsl, urlunparse

import httpx
from fastapi import FastAPI, Header, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
from sync_routes import router as sync_router

app = FastAPI(title="PiuKê Backend API", version="2.0.0")
app.include_router(sync_router)

ALLOWED_ORIGINS = [
    origin.strip()
    for origin in os.getenv("PIUKE_CORS_ORIGINS", "http://localhost:3000").split(",")
    if origin.strip()
]

app.add_middleware(
    CORSMiddleware,
    allow_origins=ALLOWED_ORIGINS,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Variáveis de ambiente (configure no servidor / backend/.env — nunca coloque senhas fixas no código)
ADMIN_USER = os.getenv("PIUKE_ADMIN_USER", "wallaceadmin").strip().lower()
ADMIN_PASS = os.getenv("PIUKE_ADMIN_PASS", "").strip()
FREE_TRIAL_LIMIT = max(2, min(5, int(os.getenv("PIUKE_FREE_TRIAL_SONGS", "5"))))
SUBSCRIPTION_PRICE = float(os.getenv("PIUKE_PRICE_BRL", "50.00"))
ANNUAL_PRICE = float(os.getenv("PIUKE_ANNUAL_PRICE_BRL", "420.00"))
GEMINI_API_KEY = os.getenv("GEMINI_API_KEY", "").strip()
MP_ACCESS_TOKEN = os.getenv("MERCADOPAGO_ACCESS_TOKEN", "").strip()
WEBHOOK_SECRET = os.getenv("PIX_WEBHOOK_SECRET", "").strip()
RESEND_API_KEY = os.getenv("RESEND_API_KEY", "").strip()
EMAIL_FROM = os.getenv("EMAIL_FROM", "PiuKê Karaokê <no-reply@piuke.app>").strip()
DB_PATH = os.getenv("PIUKE_DB_PATH", "piuke.db")

PLANS = {
    "monthly_pix": {
        "name": "PiuKê Mensal (Pix)",
        "amount_brl": SUBSCRIPTION_PRICE,
        "duration_days": 30,
        "plan_type": "monthly",
        "methods": ["pix"],
        "checkout_url": os.getenv("CHECKOUT_URL_MONTHLY", "").strip(),
    },
    "annual_card": {
        "name": "PiuKê Anual (12x R$ 35,00)",
        "amount_brl": ANNUAL_PRICE,
        "monthly_equivalent": round(ANNUAL_PRICE / 12, 2),
        "duration_days": 365,
        "plan_type": "annual",
        "methods": ["credit_card", "pix"],
        "checkout_url": os.getenv("CHECKOUT_URL_ANNUAL", "").strip(),
    },
}


def hash_secret(value: str) -> str:
    salt = secrets.token_bytes(16)
    derived = hashlib.scrypt(value.encode("utf-8"), salt=salt, n=16384, r=8, p=1, dklen=64)
    return f"{salt.hex()}:{derived.hex()}"


def verify_secret(value: str, stored_hash: str) -> bool:
    parts = stored_hash.split(":")
    if len(parts) != 2:
        return False
    salt = bytes.fromhex(parts[0])
    expected = bytes.fromhex(parts[1])
    derived = hashlib.scrypt(value.encode("utf-8"), salt=salt, n=16384, r=8, p=1, dklen=64)
    return hmac.compare_digest(derived, expected)


def init_db():
    conn = sqlite3.connect(DB_PATH)
    cur = conn.cursor()
    cur.execute(
        """
        CREATE TABLE IF NOT EXISTS users (
            username TEXT PRIMARY KEY,
            email TEXT UNIQUE NOT NULL,
            email_verified INTEGER NOT NULL DEFAULT 0,
            password_hash TEXT NOT NULL,
            role TEXT NOT NULL DEFAULT 'user',
            plan_status TEXT NOT NULL DEFAULT 'trial',
            plan_type TEXT,
            trial_remaining INTEGER NOT NULL DEFAULT 5,
            valid_until TEXT,
            otp_hash TEXT,
            otp_expires_at TEXT,
            reset_hash TEXT,
            reset_expires_at TEXT,
            token TEXT
        )
        """
    )
    cur.execute(
        """
        CREATE TABLE IF NOT EXISTS pix_charges (
            charge_id TEXT PRIMARY KEY,
            username TEXT NOT NULL,
            plan_id TEXT NOT NULL DEFAULT 'monthly_pix',
            duration_days INTEGER NOT NULL DEFAULT 30,
            external_id TEXT,
            pix_code TEXT NOT NULL,
            amount REAL NOT NULL,
            status TEXT NOT NULL DEFAULT 'pending',
            created_at TEXT NOT NULL
        )
        """
    )
    conn.commit()
    conn.close()


def ensure_admin():
    if not ADMIN_PASS:
        return
    conn = sqlite3.connect(DB_PATH)
    cur = conn.cursor()
    cur.execute("SELECT username FROM users WHERE username = ?", (ADMIN_USER,))
    if not cur.fetchone():
        cur.execute(
            """INSERT INTO users (username, email, email_verified, password_hash, role, plan_status, trial_remaining)
               VALUES (?, ?, 1, ?, 'admin', 'admin', 999999)""",
            (ADMIN_USER, f"{ADMIN_USER}@piuke.app", hash_secret(ADMIN_PASS)),
        )
        conn.commit()
    conn.close()


init_db()
ensure_admin()


class LoginRequest(BaseModel):
    identifier: Optional[str] = None
    username: Optional[str] = None
    password: str


class RegisterRequest(BaseModel):
    username: str
    email: str
    password: str


class VerifyEmailRequest(BaseModel):
    email: str
    code: str


class ForgotPasswordRequest(BaseModel):
    email: str


class ResetPasswordRequest(BaseModel):
    email: str
    code: str
    newPassword: str


class CreateCheckoutRequest(BaseModel):
    planId: str = "monthly_pix"


class CleanTitleRequest(BaseModel):
    filename: str


class JudgeRequest(BaseModel):
    songTitle: str
    total: int
    pitchAccuracy: int
    rhythmPresence: int
    stability: int


def get_user_by_token(authorization: Optional[str]):
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="Token ausente")
    token = authorization.split(" ", 1)[1].strip()
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    cur = conn.cursor()
    cur.execute("SELECT * FROM users WHERE token = ?", (token,))
    user = cur.fetchone()
    conn.close()
    if not user:
        raise HTTPException(status_code=401, detail="Sessão inválida")
    return dict(user)


async def send_email_otp(to_email: str, subject: str, code: str) -> bool:
    if not RESEND_API_KEY:
        return False
    async with httpx.AsyncClient(timeout=10) as client:
        r = await client.post(
            "https://api.resend.com/emails",
            headers={"Authorization": f"Bearer {RESEND_API_KEY}"},
            json={
                "from": EMAIL_FROM,
                "to": [to_email],
                "subject": subject,
                "text": f"Seu código de 6 dígitos no PiuKê é: {code}. Válido por 15 minutos.",
            },
        )
        return r.status_code in (200, 201)


@app.post("/api/auth/register")
async def register(payload: RegisterRequest):
    username = payload.username.strip().lower()
    email = payload.email.strip().lower()
    if len(username) < 3 or "@" not in email or len(payload.password) < 6:
        raise HTTPException(status_code=400, detail="Dados de cadastro inválidos")
    code = f"{secrets.randbelow(900000) + 100000}"
    expires = (datetime.utcnow() + timedelta(minutes=15)).isoformat()
    conn = sqlite3.connect(DB_PATH)
    try:
        conn.execute(
            """INSERT INTO users (username, email, email_verified, password_hash, role, plan_status, trial_remaining, otp_hash, otp_expires_at)
               VALUES (?, ?, 0, ?, 'user', 'trial', ?, ?, ?)""",
            (username, email, hash_secret(payload.password), FREE_TRIAL_LIMIT, hash_secret(code), expires),
        )
        conn.commit()
    except sqlite3.IntegrityError:
        conn.close()
        raise HTTPException(status_code=409, detail="Usuário ou e-mail já cadastrado")
    conn.close()
    delivered = await send_email_otp(email, "Confirme seu e-mail no PiuKê", code)
    return {"ok": True, "email": email, "requiresVerification": True, "deliveredByEmail": delivered}


@app.post("/api/auth/verify-email")
def verify_email(payload: VerifyEmailRequest):
    email = payload.email.strip().lower()
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    cur = conn.cursor()
    cur.execute("SELECT * FROM users WHERE LOWER(email) = LOWER(?)", (email,))
    row = cur.fetchone()
    if not row or not row["otp_hash"] or not row["otp_expires_at"]:
        conn.close()
        raise HTTPException(status_code=400, detail="Código inválido ou expirado")
    if datetime.fromisoformat(row["otp_expires_at"]) < datetime.utcnow():
        conn.close()
        raise HTTPException(status_code=400, detail="Código expirado")
    if not verify_secret(payload.code.strip(), row["otp_hash"]):
        conn.close()
        raise HTTPException(status_code=400, detail="Código incorreto")
    token = secrets.token_urlsafe(32)
    cur.execute(
        "UPDATE users SET email_verified = 1, otp_hash = NULL, otp_expires_at = NULL, token = ? WHERE username = ?",
        (token, row["username"]),
    )
    conn.commit()
    conn.close()
    return {
        "username": row["username"],
        "email": row["email"],
        "role": row["role"],
        "planStatus": row["plan_status"],
        "planType": row["plan_type"],
        "trialSongsRemaining": row["trial_remaining"],
        "validUntil": row["valid_until"],
        "token": token,
    }


@app.post("/api/auth/forgot-password")
async def forgot_password(payload: ForgotPasswordRequest):
    email = payload.email.strip().lower()
    code = f"{secrets.randbelow(900000) + 100000}"
    expires = (datetime.utcnow() + timedelta(minutes=15)).isoformat()
    conn = sqlite3.connect(DB_PATH)
    cur = conn.cursor()
    cur.execute("SELECT username FROM users WHERE LOWER(email) = LOWER(?) AND role != 'admin'", (email,))
    row = cur.fetchone()
    if row:
        cur.execute(
            "UPDATE users SET reset_hash = ?, reset_expires_at = ? WHERE username = ?",
            (hash_secret(code), expires, row[0]),
        )
        conn.commit()
        await send_email_otp(email, "Recuperação de senha — PiuKê", code)
    conn.close()
    return {"ok": True}


@app.post("/api/auth/reset-password")
def reset_password(payload: ResetPasswordRequest):
    if len(payload.newPassword) < 6:
        raise HTTPException(status_code=400, detail="A nova senha deve ter pelo menos 6 caracteres")
    email = payload.email.strip().lower()
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    cur = conn.cursor()
    cur.execute("SELECT * FROM users WHERE LOWER(email) = LOWER(?) AND role != 'admin'", (email,))
    row = cur.fetchone()
    if not row or not row["reset_hash"] or not row["reset_expires_at"]:
        conn.close()
        raise HTTPException(status_code=400, detail="Código inválido ou expirado")
    if datetime.fromisoformat(row["reset_expires_at"]) < datetime.utcnow():
        conn.close()
        raise HTTPException(status_code=400, detail="Código expirado")
    if not verify_secret(payload.code.strip(), row["reset_hash"]):
        conn.close()
        raise HTTPException(status_code=400, detail="Código incorreto")
    cur.execute(
        "UPDATE users SET password_hash = ?, email_verified = 1, reset_hash = NULL, reset_expires_at = NULL, token = NULL WHERE username = ?",
        (hash_secret(payload.newPassword), row["username"]),
    )
    conn.commit()
    conn.close()
    return {"ok": True}


@app.post("/api/auth/login")
def login(payload: LoginRequest):
    ident = (payload.identifier or payload.username or "").strip().lower()
    if len(ident) < 3 or len(payload.password) < 4:
        raise HTTPException(status_code=400, detail="Usuário ou senha inválidos")
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    cur = conn.cursor()
    cur.execute(
        "SELECT * FROM users WHERE LOWER(username) = LOWER(?) OR LOWER(email) = LOWER(?)",
        (ident, ident),
    )
    row = cur.fetchone()
    if not row or not verify_secret(payload.password, row["password_hash"]):
        conn.close()
        raise HTTPException(status_code=401, detail="Usuário/e-mail ou senha incorretos")
    if not row["email_verified"] and row["role"] != "admin":
        conn.close()
        raise HTTPException(status_code=403, detail="Confirme seu e-mail antes de entrar")

    plan_status = row["plan_status"]
    if plan_status == "active" and row["valid_until"]:
        if datetime.fromisoformat(row["valid_until"]) < datetime.utcnow():
            plan_status = "expired"
    token = secrets.token_urlsafe(32)
    cur.execute(
        "UPDATE users SET token = ?, plan_status = ? WHERE username = ?",
        (token, plan_status, row["username"]),
    )
    conn.commit()
    conn.close()
    return {
        "username": row["username"],
        "email": row["email"],
        "role": row["role"],
        "planStatus": plan_status,
        "planType": row["plan_type"],
        "trialSongsRemaining": row["trial_remaining"],
        "validUntil": row["valid_until"],
        "token": token,
    }


@app.get("/api/auth/me")
def me(authorization: Optional[str] = Header(None)):
    user = get_user_by_token(authorization)
    return {
        "username": user["username"],
        "email": user["email"],
        "role": user["role"],
        "planStatus": user["plan_status"],
        "planType": user["plan_type"],
        "trialSongsRemaining": user["trial_remaining"],
        "validUntil": user["valid_until"],
    }


@app.post("/api/usage/consume")
def consume_credit(authorization: Optional[str] = Header(None)):
    user = get_user_by_token(authorization)
    if user["role"] == "admin" or user["plan_status"] == "active":
        return {
            "allowed": True,
            "trialSongsRemaining": user["trial_remaining"],
            "planStatus": user["plan_status"],
        }
    if user["trial_remaining"] <= 0:
        return {"allowed": False, "trialSongsRemaining": 0, "planStatus": "expired"}
    new_rem = user["trial_remaining"] - 1
    new_status = "trial" if new_rem > 0 else "expired"
    conn = sqlite3.connect(DB_PATH)
    conn.execute(
        "UPDATE users SET trial_remaining = ?, plan_status = ? WHERE username = ?",
        (new_rem, new_status, user["username"]),
    )
    conn.commit()
    conn.close()
    return {
        "allowed": True,
        "trialSongsRemaining": new_rem,
        "planStatus": new_status,
    }


@app.post("/api/checkout/start")
async def start_checkout(
    payload: CreateCheckoutRequest, authorization: Optional[str] = Header(None)
):
    user = get_user_by_token(authorization)
    plan = PLANS.get(payload.planId)
    if not plan:
        raise HTTPException(status_code=400, detail="Plano inválido")

    if plan["checkout_url"]:
        parsed = urlparse(plan["checkout_url"])
        query = dict(parse_qsl(parsed.query))
        query["email"] = user["email"]
        query["s1"] = user["username"]
        url_with_user = urlunparse(parsed._replace(query=urlencode(query)))
        return {
            "mode": "hosted_checkout",
            "planId": payload.planId,
            "durationDays": plan["duration_days"],
            "amountBrl": plan["amount_brl"],
            "checkoutUrl": url_with_user,
        }

    return {
        "mode": "direct_pix",
        "planId": payload.planId,
        "durationDays": plan["duration_days"],
        "amountBrl": plan["amount_brl"],
    }


@app.post("/api/webhooks/platform")
async def platform_webhook(request: Request):
    if not WEBHOOK_SECRET:
        raise HTTPException(status_code=503, detail="PIX_WEBHOOK_SECRET não configurado")
    body = await request.json()
    token_received = str(request.headers.get("X-Webhook-Token") or body.get("signature") or "")
    if not token_received or not hmac.compare_digest(token_received, WEBHOOK_SECRET):
        raise HTTPException(status_code=403, detail="Assinatura inválida")

    status = str(body.get("order_status") or body.get("status") or "").lower()
    if status not in ("paid", "approved", "order_approved"):
        return {"ignored": True}

    customer_email = (
        body.get("Customer", {}).get("email")
        or body.get("customer", {}).get("email")
        or body.get("email")
        or ""
    )
    amount = float(body.get("Commissions", {}).get("charge_amount", 0) or body.get("amount", SUBSCRIPTION_PRICE))
    days = 365 if amount >= 300 else 30
    plan_type = "annual" if days >= 300 else "monthly"
    valid_until = (datetime.utcnow() + timedelta(days=days)).isoformat()

    conn = sqlite3.connect(DB_PATH)
    conn.execute(
        """UPDATE users
           SET plan_status = 'active', plan_type = ?, valid_until = ?
           WHERE LOWER(email) = LOWER(?)""",
        (plan_type, valid_until, customer_email),
    )
    conn.commit()
    conn.close()
    return {"ok": True, "unlockedDays": days, "planType": plan_type}


@app.post("/api/ai/clean-title")
async def ai_clean_title(
    payload: CleanTitleRequest, authorization: Optional[str] = Header(None)
):
    get_user_by_token(authorization)
    if not GEMINI_API_KEY:
        raise HTTPException(status_code=503, detail="Gemini não configurado")
    url = "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent"
    prompt = (
        f'Extraia artista e título limpos do nome de arquivo "{payload.filename}". '
        'Responda APENAS JSON válido: {"artist": "...", "title": "..."}'
    )
    async with httpx.AsyncClient(timeout=10) as client:
        r = await client.post(
            url,
            headers={"x-goog-api-key": GEMINI_API_KEY},
            json={
                "contents": [{"parts": [{"text": prompt}]}],
                "generationConfig": {"responseMimeType": "application/json"},
            },
        )
        r.raise_for_status()
        data = r.json()
        text = data["candidates"][0]["content"]["parts"][0]["text"]
        return json.loads(text)


@app.post("/api/ai/judge")
async def ai_judge(payload: JudgeRequest, authorization: Optional[str] = Header(None)):
    get_user_by_token(authorization)
    if not GEMINI_API_KEY:
        raise HTTPException(status_code=503, detail="Gemini não configurado")
    url = "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent"
    prompt = (
        f"Você é o PiuKê, um passarinho jurado bem-humorado de karaokê brasileiro. "
        f"Música: {payload.songTitle}. Nota final: {payload.total}/100 "
        f"(Afinação: {payload.pitchAccuracy}%, Ritmo: {payload.rhythmPresence}%, Firmeza: {payload.stability}%). "
        f"Escreva 1 comentário curto e engraçado em português (máximo 2 frases)."
    )
    async with httpx.AsyncClient(timeout=10) as client:
        r = await client.post(
            url,
            headers={"x-goog-api-key": GEMINI_API_KEY},
            json={"contents": [{"parts": [{"text": prompt}]}]},
        )
        r.raise_for_status()
        data = r.json()
        comment = data["candidates"][0]["content"]["parts"][0]["text"].strip()
        return {"comment": comment}
