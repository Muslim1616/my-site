"""FitBot — фитнес-помощник с мини-приложением внутри Telegram.

Запуск:
  - Render: BOT_TOKEN, GEMINI_API_KEY, RENDER_EXTERNAL_URL (даёт Render)
  - Локально: BOT_TOKEN, GEMINI_API_KEY, APP_URL=https://<туннель>/app/
"""
import asyncio
import hashlib
import hmac
import json
import logging
import os
import sqlite3
import time
from datetime import date, datetime, timedelta, timezone
from urllib.parse import parse_qsl

import httpx
from aiohttp import web
from aiogram import Bot, Dispatcher, F
from aiogram.client.default import DefaultBotProperties
from aiogram.enums import ParseMode
from aiogram.filters import Command, CommandStart
from aiogram.types import (
    BotCommand,
    InlineKeyboardButton,
    InlineKeyboardMarkup,
    LabeledPrice,
    MenuButtonWebApp,
    Message,
    PreCheckoutQuery,
    WebAppInfo,
)

logging.basicConfig(
    format="%(asctime)s %(levelname)s %(name)s %(message)s", level=logging.INFO
)
logger = logging.getLogger("fitbot")

BOT_TOKEN = os.environ["BOT_TOKEN"]
GEMINI_API_KEY = os.environ.get("GEMINI_API_KEY", "")
RENDER_URL = os.environ.get("RENDER_EXTERNAL_URL", "").rstrip("/")
APP_URL = (
    os.environ.get("APP_URL", "").rstrip("/")
    or (RENDER_URL + "/app" if RENDER_URL else "")
)
DB_PATH = os.environ.get("DB_PATH", "fitness.db")
PORT = int(os.environ.get("PORT", "10000"))
WEBHOOK_PATH = f"/{BOT_TOKEN}"
TRIAL_DAYS = 7
PREMIUM_DAYS = 30
PRO_PRICE_STARS = 150

bot = Bot(BOT_TOKEN, default=DefaultBotProperties(parse_mode=ParseMode.HTML))
dp = Dispatcher()

WELCOME = (
    "💪 <b>Fitness Coach</b> — твой личный тренер в Telegram.\n\n"
    "Внутри приложения:\n"
    "🔥 Личный план калорий и БЖУ\n"
    "🏋️ Тренировки под твою цель — с таймером\n"
    "🍽 Питание: ИИ посчитает калории по фото или описанию\n"
    "💧 Трекер воды\n"
    "📈 График веса и стрик\n"
    "🤖 ИИ-тренер отвечает на вопросы 24/7\n"
"⭐ 7 дней PRO бесплатно: ИИ-тренер и калории по фото\n\n"
    "Жми кнопку ниже — и погнали!"
)

START_KB = None


def db() -> sqlite3.Connection:
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL")
    return conn


def init_db() -> None:
    with db() as conn:
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS profile (
                user_id INTEGER PRIMARY KEY,
                data TEXT NOT NULL,
                targets TEXT NOT NULL,
                updated TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS meals (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                user_id INTEGER NOT NULL,
                day TEXT NOT NULL,
                name TEXT NOT NULL,
                kcal REAL NOT NULL,
                prot REAL DEFAULT 0,
                fat REAL DEFAULT 0,
                carb REAL DEFAULT 0
            );
            CREATE TABLE IF NOT EXISTS water (
                user_id INTEGER NOT NULL,
                day TEXT NOT NULL,
                ml REAL NOT NULL DEFAULT 0,
                PRIMARY KEY (user_id, day)
            );
            CREATE TABLE IF NOT EXISTS workouts (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                user_id INTEGER NOT NULL,
                day TEXT NOT NULL,
                wid TEXT NOT NULL,
                minutes REAL NOT NULL DEFAULT 0
            );
            CREATE TABLE IF NOT EXISTS weights (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                user_id INTEGER NOT NULL,
                day TEXT NOT NULL,
                kg REAL NOT NULL
            );
            """
        )
        for col in ("agreed_at", "premium_until"):
            try:
                conn.execute("ALTER TABLE profile ADD COLUMN " + col + " INTEGER")
            except sqlite3.OperationalError:
                pass


def today_str() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%d")


def compute_targets(p: dict) -> dict:
    weight = float(p.get("weight", 70))
    height = float(p.get("height", 175))
    age = int(p.get("age", 25))
    sex = p.get("sex", "male")
    goal = p.get("goal", "keep")
    activity = float(p.get("activity", 1.375))

    bmr = 10 * weight + 6.25 * height - 5 * age + (5 if sex == "male" else -161)
    kcal = bmr * activity
    if goal == "lose":
        kcal *= 0.82
    elif goal == "gain":
        kcal *= 1.12
    kcal = round(kcal)

    prot_mult = 2.0 if goal == "lose" else 1.6 if goal == "gain" else 1.8
    protein = round(weight * prot_mult)
    fat = round(weight * (0.9 if goal == "lose" else 1.0))
    carbs = max(50, round((kcal - protein * 4 - fat * 9) / 4))
    water = round(weight * 32) + (350 if activity >= 1.55 else 0)
    bmi = round(weight / ((height / 100) ** 2), 1)

    return {
        "kcal": kcal, "protein": protein, "fat": fat, "carbs": carbs,
        "water": water, "bmi": bmi, "bmr": round(bmr),
    }


def validate_init_data(init_data: str):
    try:
        pairs = dict(parse_qsl(init_data, keep_blank_values=True))
    except Exception:
        return None
    hash_value = pairs.pop("hash", None)
    if not hash_value:
        return None
    check_string = "\n".join(f"{k}={pairs[k]}" for k in sorted(pairs))
    secret = hmac.new(b"WebAppData", BOT_TOKEN.encode(), hashlib.sha256).digest()
    calc = hmac.new(secret, check_string.encode(), hashlib.sha256).hexdigest()
    if not hmac.compare_digest(calc, hash_value):
        return None
    try:
        user = json.loads(pairs.get("user", "{}"))
        return int(user.get("id"))
    except Exception:
        return None


def auth(request) -> int:
    init_data = request.headers.get("X-Init-Data", "")
    user_id = validate_init_data(init_data)
    if not user_id:
        raise web.HTTPUnauthorized(text="unauthorized")
    return user_id


def json_error(status: int, msg: str) -> web.Response:
    return web.json_response({"error": msg}, status=status)


GEMINI_MODEL = "gemini-flash-latest"

MEAL_PROMPT = (
    "Ты — нутрициолог. Оцени еду и верни СТРОГО JSON без markdown:\n"
    '{"name": "короткое название блюда", "kcal": число, '
    '"protein": число г, "fat": число г, "carb": число г}\n'
    "Оценивай по типичной порции. Только JSON."
)

COACH_SYSTEM = (
    "Ты — дружелюбный фитнес-тренер и нутрициолог в мини-приложении Telegram. "
    "Отвечай на русском, коротко (до 120 слов), по делу, с конкретикой. "
    "Давай безопасные советы; при медицинских красных флагах советуй врача. "
    "Не пропагандируй расстройства питания и экстремальные диеты."
)


async def gemini_text(prompt: str) -> str:
    url = (
        "https://generativelanguage.googleapis.com/v1beta/models/"
        f"{GEMINI_MODEL}:generateContent?key={GEMINI_API_KEY}"
    )
    payload = {"contents": [{"parts": [{"text": prompt}]}]}
    async with httpx.AsyncClient(timeout=60) as client:
        resp = await client.post(url, json=payload)
        resp.raise_for_status()
        data = resp.json()
    return data["candidates"][0]["content"]["parts"][0]["text"].strip()


async def gemini_vision(image_bytes: bytes, prompt: str) -> str:
    import base64

    url = (
        "https://generativelanguage.googleapis.com/v1beta/models/"
        f"{GEMINI_MODEL}:generateContent?key={GEMINI_API_KEY}"
    )
    payload = {
        "contents": [{
            "parts": [
                {"text": prompt},
                {"inline_data": {
                    "mime_type": "image/jpeg",
                    "data": base64.b64encode(image_bytes).decode(),
                }},
            ]
        }]
    }
    async with httpx.AsyncClient(timeout=60) as client:
        resp = await client.post(url, json=payload)
        resp.raise_for_status()
        data = resp.json()
    return data["candidates"][0]["content"]["parts"][0]["text"].strip()


def parse_meal_json(raw: str):
    raw = raw.strip()
    if raw.startswith("```"):
        raw = raw.strip("`")
        if raw.startswith("json"):
            raw = raw[4:]
    start, end = raw.find("{"), raw.rfind("}")
    if start == -1 or end == -1:
        return None
    try:
        meal = json.loads(raw[start:end + 1])
        meal["kcal"] = float(meal.get("kcal", 0))
        for k in ("protein", "fat", "carb"):
            meal[k] = float(meal.get(k, 0))
        meal["name"] = str(meal.get("name", "Еда"))[:80]
        return meal
    except Exception:
        return None


def get_profile_row(user_id: int):
    with db() as conn:
        return conn.execute(
            "SELECT * FROM profile WHERE user_id = ?", (user_id,)
        ).fetchone()


def plan_info(user_id: int) -> dict:
    row = get_profile_row(user_id)
    now = int(time.time())
    until = int(row["premium_until"] or 0) if row else 0
    return {
        "agreed": bool(row and row["agreed_at"]),
        "premium_until": until,
        "is_premium": until > now,
        "price_stars": PRO_PRICE_STARS,
    }


def require_premium(user_id: int):
    if not plan_info(user_id)["is_premium"]:
        return web.json_response(
            {"error": "Эта функция доступна по подписке PRO",
             "code": "premium_required"},
            status=402,
        )
    return None


def today_totals(user_id: int) -> dict:
    day = today_str()
    with db() as conn:
        meals = conn.execute(
            "SELECT * FROM meals WHERE user_id = ? AND day = ?", (user_id, day)
        ).fetchall()
        wrow = conn.execute(
            "SELECT ml FROM water WHERE user_id = ? AND day = ?", (user_id, day)
        ).fetchone()
    totals = {
        "kcal": sum(m["kcal"] for m in meals),
        "protein": sum(m["prot"] for m in meals),
        "fat": sum(m["fat"] for m in meals),
        "carb": sum(m["carb"] for m in meals),
        "water_ml": wrow["ml"] if wrow else 0,
        "meals": [
            {"id": m["id"], "name": m["name"], "kcal": m["kcal"],
             "protein": m["prot"], "fat": m["fat"], "carb": m["carb"]}
            for m in meals
        ],
    }
    for k in ("kcal", "protein", "fat", "carb"):
        totals[k] = round(totals[k])
    return totals


def workout_streak(user_id: int) -> int:
    with db() as conn:
        days = [
            r["day"] for r in conn.execute(
                "SELECT DISTINCT day FROM workouts WHERE user_id = ? "
                "ORDER BY day DESC LIMIT 60", (user_id,)
            )
        ]
    streak = 0
    d = date.today()
    dayset = set(days)
    if d.isoformat() not in dayset:
        d -= timedelta(days=1)
    while d.isoformat() in dayset:
        streak += 1
        d -= timedelta(days=1)
    return streak


async def handle_state(request: web.Request) -> web.Response:
    user_id = auth(request)
    row = get_profile_row(user_id)
    prof = None
    if row:
        try:
            prof = json.loads(row["data"])
        except Exception:
            prof = None
    if not prof:
        return web.json_response({"profile": None, "plan": plan_info(user_id)})
    with db() as conn:
        weights = [
            {"day": r["day"], "kg": r["kg"]}
            for r in conn.execute(
                "SELECT day, kg FROM weights WHERE user_id = ? "
                "ORDER BY day DESC LIMIT 30", (user_id,)
            )
        ]
        workout_days = [
            r["day"] for r in conn.execute(
                "SELECT DISTINCT day FROM workouts WHERE user_id = ? "
                "ORDER BY day DESC LIMIT 30", (user_id,)
            )
        ]
    return web.json_response({
        "profile": prof,
        "plan": plan_info(user_id),
        "targets": json.loads(row["targets"]),
        "today": today_totals(user_id),
        "streak": workout_streak(user_id),
        "weights": weights,
        "workout_days": workout_days,
    })


async def handle_profile(request: web.Request) -> web.Response:
    user_id = auth(request)
    body = await request.json()
    try:
        p = {
            "sex": "male" if body.get("sex") == "male" else "female",
            "age": max(10, min(90, int(body.get("age", 25)))),
            "height": max(120, min(230, float(body.get("height", 175)))),
            "weight": max(30, min(300, float(body.get("weight", 70)))),
            "goal": body.get("goal") if body.get("goal") in ("lose", "keep", "gain") else "keep",
            "activity": float(body.get("activity", 1.375)),
        }
    except (TypeError, ValueError):
        return json_error(400, "bad profile")
    targets = compute_targets(p)
    with db() as conn:
        conn.execute(
            "INSERT INTO profile (user_id, data, targets, updated) VALUES (?, ?, ?, ?) "
            "ON CONFLICT(user_id) DO UPDATE SET data=?, targets=?, updated=?",
            (user_id, json.dumps(p), json.dumps(targets), today_str(),
             json.dumps(p), json.dumps(targets), today_str()),
        )
        conn.execute(
            "INSERT INTO weights (user_id, day, kg) VALUES (?, ?, ?)",
            (user_id, today_str(), p["weight"]),
        )
    return web.json_response({
        "profile": p, "targets": targets, "today": today_totals(user_id),
        "streak": workout_streak(user_id), "weights": [{"day": today_str(), "kg": p["weight"]}],
        "workout_days": [],
    })


async def handle_meal(request: web.Request) -> web.Response:
    user_id = auth(request)
    body = await request.json()
    try:
        meal = {
            "name": str(body.get("name", "Еда"))[:80],
            "kcal": max(0, float(body.get("kcal", 0))),
            "protein": max(0, float(body.get("protein", 0))),
            "fat": max(0, float(body.get("fat", 0))),
            "carb": max(0, float(body.get("carb", 0))),
        }
    except (TypeError, ValueError):
        return json_error(400, "bad meal")
    with db() as conn:
        conn.execute(
            "INSERT INTO meals (user_id, day, name, kcal, prot, fat, carb) "
            "VALUES (?, ?, ?, ?, ?, ?, ?)",
            (user_id, today_str(), meal["name"], meal["kcal"],
             meal["protein"], meal["fat"], meal["carb"]),
        )
    return web.json_response({"meal": meal, "today": today_totals(user_id)})


async def handle_agree(request: web.Request) -> web.Response:
    user_id = auth(request)
    now = int(time.time())
    with db() as conn:
        conn.execute(
            "INSERT INTO profile (user_id, data, targets, updated, agreed_at, premium_until) "
            "VALUES (?, '', '{}', ?, ?, ?) "
            "ON CONFLICT(user_id) DO UPDATE SET "
            "agreed_at = COALESCE(agreed_at, excluded.agreed_at), "
            "premium_until = CASE WHEN COALESCE(premium_until, 0) = 0 "
            "THEN excluded.premium_until ELSE premium_until END",
            (user_id, today_str(), now, now + TRIAL_DAYS * 86400),
        )
    return web.json_response({"ok": True, "plan": plan_info(user_id)})


async def send_pro_invoice(chat_id: int) -> None:
    await bot.send_invoice(
        chat_id=chat_id,
        title="Fitness Coach PRO",
        description=(
            "ИИ-тренер, калории по фото и описанию, "
            f"ИИ-дневник питания. {PREMIUM_DAYS} дней."
        ),
        payload="pro_month",
        provider_token="",
        currency="XTR",
        prices=[LabeledPrice(
            label=f"PRO на {PREMIUM_DAYS} дней",
            amount=PRO_PRICE_STARS,
        )],
    )


async def handle_subscribe(request: web.Request) -> web.Response:
    user_id = auth(request)
    try:
        await send_pro_invoice(user_id)
    except Exception:
        logger.exception("subscribe invoice failed")
        return json_error(502, "Не удалось создать счёт — отправь боту команду /subscribe")
    return web.json_response({"ok": True})


async def handle_meal_delete(request: web.Request) -> web.Response:
    user_id = auth(request)
    body = await request.json()
    try:
        meal_id = int(body.get("id"))
    except (TypeError, ValueError):
        return json_error(400, "bad id")
    with db() as conn:
        conn.execute("DELETE FROM meals WHERE id = ? AND user_id = ?", (meal_id, user_id))
    return web.json_response({"today": today_totals(user_id)})


async def handle_meal_ai(request: web.Request) -> web.Response:
    user_id = auth(request)
    gate = require_premium(user_id)
    if gate is not None:
        return gate
    user_id = auth(request)
    if not GEMINI_API_KEY:
        return json_error(503, "ИИ не подключён — добавь ключ GEMINI_API_KEY в Render (Environment Variables)")
    body = await request.json()
    desc = str(body.get("desc", ""))[:300]
    if not desc.strip():
        return json_error(400, "empty")
    try:
        raw = await gemini_text(MEAL_PROMPT + "\n\nЕда: " + desc)
        meal = parse_meal_json(raw)
    except Exception:
        logger.exception("meal_ai failed")
        return json_error(502, "Ошибка ИИ — попробуй ещё раз")
    if not meal:
        return json_error(422, "Не смог оценить блюдо, опиши по-другому")
    with db() as conn:
        conn.execute(
            "INSERT INTO meals (user_id, day, name, kcal, prot, fat, carb) "
            "VALUES (?, ?, ?, ?, ?, ?, ?)",
            (user_id, today_str(), meal["name"], meal["kcal"],
             meal["protein"], meal["fat"], meal["carb"]),
        )
    return web.json_response({"meal": meal, "today": today_totals(user_id)})


async def handle_meal_photo(request: web.Request) -> web.Response:
    user_id = auth(request)
    gate = require_premium(user_id)
    if gate is not None:
        return gate
    if not GEMINI_API_KEY:
        return json_error(503, "ИИ не подключён — добавь ключ GEMINI_API_KEY в Render (Environment Variables)")
    reader = await request.multipart()
    image_bytes = None
    while True:
        part = await reader.next()
        if part is None:
            break
        if part.name == "photo":
            image_bytes = await part.read(decode=False)
            break
    if not image_bytes:
        return json_error(400, "no photo")
    try:
        raw = await gemini_vision(image_bytes, MEAL_PROMPT)
        meal = parse_meal_json(raw)
    except Exception:
        logger.exception("meal_photo failed")
        return json_error(502, "Ошибка ИИ — попробуй ещё раз")
    if not meal:
        return json_error(422, "Не нашёл еду на фото")
    with db() as conn:
        conn.execute(
            "INSERT INTO meals (user_id, day, name, kcal, prot, fat, carb) "
            "VALUES (?, ?, ?, ?, ?, ?, ?)",
            (user_id, today_str(), meal["name"], meal["kcal"],
             meal["protein"], meal["fat"], meal["carb"]),
        )
    return web.json_response({"meal": meal, "today": today_totals(user_id)})


async def handle_water(request: web.Request) -> web.Response:
    user_id = auth(request)
    body = await request.json()
    try:
        ml = max(-2000, min(3000, float(body.get("ml", 250))))
    except (TypeError, ValueError):
        return json_error(400, "bad ml")
    with db() as conn:
        conn.execute(
            "INSERT INTO water (user_id, day, ml) VALUES (?, ?, ?) "
            "ON CONFLICT(user_id, day) DO UPDATE SET ml = MAX(0, ml + ?)",
            (user_id, today_str(), ml, ml),
        )
    return web.json_response({"today": today_totals(user_id)})


def workout_days_list(user_id: int):
    with db() as conn:
        return [
            r["day"] for r in conn.execute(
                "SELECT DISTINCT day FROM workouts WHERE user_id = ? "
                "ORDER BY day DESC LIMIT 30", (user_id,)
            )
        ]


async def handle_workout(request: web.Request) -> web.Response:
    user_id = auth(request)
    body = await request.json()
    wid = str(body.get("wid", "w1"))[:20]
    try:
        minutes = max(0, min(300, float(body.get("minutes", 0))))
    except (TypeError, ValueError):
        return json_error(400, "bad minutes")
    with db() as conn:
        conn.execute(
            "INSERT INTO workouts (user_id, day, wid, minutes) VALUES (?, ?, ?, ?)",
            (user_id, today_str(), wid, minutes),
        )
    return web.json_response({
        "streak": workout_streak(user_id),
        "workout_days": workout_days_list(user_id),
    })


async def handle_weight(request: web.Request) -> web.Response:
    user_id = auth(request)
    body = await request.json()
    try:
        kg = max(30, min(300, float(body.get("kg"))))
    except (TypeError, ValueError):
        return json_error(400, "bad kg")
    with db() as conn:
        conn.execute("DELETE FROM weights WHERE user_id = ? AND day = ?", (user_id, today_str()))
        conn.execute(
            "INSERT INTO weights (user_id, day, kg) VALUES (?, ?, ?)",
            (user_id, today_str(), kg),
        )
    return web.json_response({"weights": [
        {"day": r["day"], "kg": r["kg"]} for r in db().execute(
            "SELECT day, kg FROM weights WHERE user_id = ? ORDER BY day DESC LIMIT 30",
            (user_id,),
        )
    ]})


async def handle_coach(request: web.Request) -> web.Response:
    user_id = auth(request)
    gate = require_premium(user_id)
    if gate is not None:
        return gate
    if not GEMINI_API_KEY:
        return json_error(503, "ИИ не подключён — добавь ключ GEMINI_API_KEY в Render (Environment Variables)")
    body = await request.json()
    message = str(body.get("message", ""))[:1000]
    history = body.get("history", [])[-10:]
    if not message.strip():
        return json_error(400, "empty")

    row = get_profile_row(user_id)
    profile_line = ""
    if row:
        p = json.loads(row["data"])
        t = json.loads(row["targets"])
        profile_line = (
            f"Профиль: {'мужчина' if p['sex'] == 'male' else 'женщина'}, "
            f"{p['age']} лет, {p['height']} см, {p['weight']} кг, "
            f"цель: {p['goal']}. Норма: {t['kcal']} ккал, "
            f"Б {t['protein']}/Ж {t['fat']}/У {t['carbs']}.\n"
        )
    today = today_totals(user_id)
    today_line = (
        f"Сегодня съедено: {today['kcal']} ккал "
        f"(Б {today['protein']}/Ж {today['fat']}/У {today['carb']}), "
        f"вода: {today['water_ml']} мл.\n"
    )

    parts = [{"text": COACH_SYSTEM + "\n\n" + profile_line + today_line}]
    for h in history:
        role = "user" if h.get("role") == "user" else "model"
        prefix = "Пользователь: " if role == "user" else "Тренер: "
        parts.append({"text": prefix + str(h.get("content", ""))[:600]})
    parts.append({"text": "Пользователь: " + message})

    url = (
        "https://generativelanguage.googleapis.com/v1beta/models/"
        f"{GEMINI_MODEL}:generateContent?key={GEMINI_API_KEY}"
    )
    try:
        async with httpx.AsyncClient(timeout=60) as client:
            resp = await client.post(url, json={"contents": [{"parts": parts}]})
            resp.raise_for_status()
            data = resp.json()
        answer = data["candidates"][0]["content"]["parts"][0]["text"].strip()
    except Exception:
        logger.exception("coach failed")
        return json_error(502, "Ошибка ИИ — попробуй ещё раз")
    return web.json_response({"answer": answer})


async def handle_webhook(request: web.Request) -> web.Response:
    try:
        data = await request.json()
        await dp.feed_webhook_update(bot, data)
    except Exception:
        logger.exception("webhook error")
    return web.json_response({"ok": True})


def build_app() -> web.Application:
    app = web.Application(client_max_size=20 * 1024 * 1024)
    app.router.add_post("/api/state", handle_state)
    app.router.add_post("/api/profile", handle_profile)
    app.router.add_post("/api/meal", handle_meal)
    app.router.add_post("/api/agree", handle_agree)
    app.router.add_post("/api/subscribe", handle_subscribe)
    app.router.add_post("/api/meal_delete", handle_meal_delete)
    app.router.add_post("/api/meal_ai", handle_meal_ai)
    app.router.add_post("/api/meal_photo", handle_meal_photo)
    app.router.add_post("/api/water", handle_water)
    app.router.add_post("/api/workout", handle_workout)
    app.router.add_post("/api/weight", handle_weight)
    app.router.add_post("/api/coach", handle_coach)
    app.router.add_get("/health", lambda r: web.Response(text="ok"))
    static_dir = os.path.join(os.path.dirname(os.path.abspath(__file__)), "webapp")
    if os.path.isdir(static_dir):
        index_file = os.path.join(static_dir, "index.html")

        async def serve_index(_: web.Request) -> web.FileResponse:
            return web.FileResponse(index_file)

        async def redirect_app(_: web.Request) -> web.HTTPFound:
            raise web.HTTPFound("/app/")

        app.router.add_get("/app", redirect_app)
        app.router.add_get("/app/", serve_index)
        app.router.add_static("/app/", static_dir)
    app.router.add_post(WEBHOOK_PATH, handle_webhook)
    return app


@dp.pre_checkout_query()
async def on_pre_checkout(query: PreCheckoutQuery) -> None:
    await query.answer(ok=True)


@dp.message(F.successful_payment)
async def on_paid(message: Message) -> None:
    uid = message.from_user.id
    until = int(time.time()) + PREMIUM_DAYS * 86400
    with db() as conn:
        cur = conn.execute(
            "UPDATE profile SET premium_until = MAX(COALESCE(premium_until, 0), ?) "
            "WHERE user_id = ?",
            (until, uid),
        )
        if cur.rowcount == 0:
            p = {"sex": "male", "age": 25, "height": 175, "weight": 70,
                 "goal": "keep", "activity": 1.375}
            targets = compute_targets(p)
            conn.execute(
                "INSERT INTO profile (user_id, data, targets, updated, agreed_at, premium_until) "
                "VALUES (?, ?, ?, ?, ?, ?)",
                (uid, json.dumps(p), json.dumps(targets), today_str(),
                 int(time.time()), until),
            )
    await message.answer(
        "Оплата получена — PRO активен "
        f"на {PREMIUM_DAYS} дней.\n"
        "Открой приложение — ИИ-функции уже работают."
    )


@dp.message(Command("subscribe"))
async def cmd_subscribe(message: Message) -> None:
    try:
        await send_pro_invoice(message.from_user.id)
    except Exception:
        logger.exception("cmd_subscribe failed")
        await message.answer("Не удалось создать счёт, попробуй позже.")


@dp.message(CommandStart())
async def cmd_start(message: Message) -> None:
    kb = None
    if APP_URL:
        kb = InlineKeyboardMarkup(inline_keyboard=[[
            InlineKeyboardButton(
                text="💪 Открыть приложение",
                web_app=WebAppInfo(url=APP_URL),
            )
        ]])
    await message.answer(WELCOME, reply_markup=kb)


async def on_startup() -> None:
    await bot.set_my_commands([
        BotCommand(command="start", description="Открыть Fitness Coach"),
        BotCommand(command="subscribe", description="Оформить PRO"),
    ])
    if APP_URL:
        await bot.set_chat_menu_button(
            menu_button=MenuButtonWebApp(text="Открыть", web_app=WebAppInfo(url=APP_URL))
        )
    if RENDER_URL:
        await bot.set_webhook(RENDER_URL + WEBHOOK_PATH, drop_pending_updates=True)
        logger.info("webhook set: %s", RENDER_URL + WEBHOOK_PATH)


async def main() -> None:
    init_db()
    app = build_app()
    runner = web.AppRunner(app)
    await runner.setup()
    site = web.TCPSite(runner, "0.0.0.0", PORT)
    await site.start()
    logger.info("API + mini app served on port %s (app url: %s)", PORT, APP_URL or "NOT SET")

    await on_startup()

    if RENDER_URL:
        await asyncio.Event().wait()
    else:
        await dp.start_polling(bot)


if __name__ == "__main__":
    asyncio.run(main())
