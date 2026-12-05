import os
import io
import ast
import logging
import operator
import random
import sqlite3
import string
from datetime import datetime, timedelta, timezone
from pathlib import Path

import httpx
import qrcode
from telegram import (
    LabeledPrice,
    Update,
    InlineKeyboardButton,
    InlineKeyboardMarkup,
)
from telegram.constants import ParseMode
from telegram.ext import (
    Application,
    CommandHandler,
    CallbackQueryHandler,
    MessageHandler,
    ConversationHandler,
    ContextTypes,
    PreCheckoutQueryHandler,
    filters,
)

logging.basicConfig(
    format="%(asctime)s %(levelname)s %(name)s %(message)s", level=logging.INFO
)
logger = logging.getLogger(__name__)

BOT_TOKEN = os.environ["BOT_TOKEN"]
ADMIN_CHAT_ID = int(os.environ.get("ADMIN_CHAT_ID", "0"))
DB_PATH = os.environ.get("DB_PATH", "tools.db")
ASSETS = Path(__file__).parent / "assets"
PREMIUM_PRICE_STARS = 25
FREE_REMINDER_LIMIT = 5
PREMIUM_REMINDER_LIMIT = 50

MAIN_TEXT = (
    "👋 <b>Привет! Это Мультибот</b>\n\n"
    "Всё полезное — в одном месте:\n\n"
    "🕐 <b>Напоминания</b> — вовремя не даст забыть\n"
    "💱 <b>Курсы валют</b> — ЦБ РФ + конвертер\n"
    "🌤 <b>Погода</b> — любой город мира\n"
    "🔳 <b>QR-коды</b> — из любой ссылки или текста\n"
    "🧮 <b>Калькулятор</b> — быстрые вычисления\n"
    "🔑 <b>Пароли</b> — надёжные и мгновенно\n\n"
    "⭐ <b>Премиум</b> — до 50 напоминаний вместо 5.\n\n"
    "Выбирайте инструмент кнопкой 👇"
)

main_kb = InlineKeyboardMarkup(
    [
        [
            InlineKeyboardButton("🕐 Напоминания", callback_data="tools:rem"),
            InlineKeyboardButton("💱 Валюты", callback_data="tools:rates"),
        ],
        [
            InlineKeyboardButton("🌤 Погода", callback_data="tools:weather"),
            InlineKeyboardButton("🧮 Калькулятор", callback_data="tools:calc"),
        ],
        [
            InlineKeyboardButton("🔳 QR-код", callback_data="tools:qr"),
            InlineKeyboardButton("🔑 Пароль", callback_data="tools:pass"),
        ],
        [InlineKeyboardButton("⭐ Премиум", callback_data="tools:premium")],
    ]
)

back_kb = InlineKeyboardMarkup(
    [[InlineKeyboardButton("⬅️ В меню", callback_data="tools:menu")]]
)

rem_kb = InlineKeyboardMarkup(
    [
        [InlineKeyboardButton("➕ Новое напоминание", callback_data="rem:new")],
        [InlineKeyboardButton("📋 Мои напоминания", callback_data="rem:list")],
        [InlineKeyboardButton("🌍 Часовой пояс", callback_data="rem:tz")],
        [InlineKeyboardButton("⬅️ В меню", callback_data="tools:menu")],
    ]
)

password_kb = InlineKeyboardMarkup(
    [
        [InlineKeyboardButton("12 символов", callback_data="pass:12")],
        [InlineKeyboardButton("16 символов", callback_data="pass:16")],
        [InlineKeyboardButton("24 символа", callback_data="pass:24")],
        [InlineKeyboardButton("⬅️ В меню", callback_data="tools:menu")],
    ]
)

premium_kb = InlineKeyboardMarkup(
    [
        [
            InlineKeyboardButton(
                f"⭐ Оплатить {PREMIUM_PRICE_STARS} Stars / 30 дней",
                callback_data="premium:buy",
            )
        ],
        [InlineKeyboardButton("⬅️ В меню", callback_data="tools:menu")],
    ]
)

CURRENCY_ALIASES = {
    "usd": "USD", "доллар": "USD", "долларов": "USD", "$": "USD",
    "eur": "EUR", "евро": "EUR", "€": "EUR",
    "cny": "CNY", "юань": "CNY", "юаней": "CNY",
    "gbp": "GBP", "фунт": "GBP",
}


def db() -> sqlite3.Connection:
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL")
    return conn


def init_db() -> None:
    with db() as conn:
        conn.execute(
            "CREATE TABLE IF NOT EXISTS users ("
            "user_id INTEGER PRIMARY KEY, "
            "username TEXT, "
            "tz INTEGER NOT NULL DEFAULT 3, "
            "premium_until TEXT)"
        )
        conn.execute(
            "CREATE TABLE IF NOT EXISTS reminders ("
            "id INTEGER PRIMARY KEY AUTOINCREMENT, "
            "user_id INTEGER NOT NULL, "
            "at_utc TEXT NOT NULL, "
            "text TEXT NOT NULL)"
        )


def get_user(user_id: int, username: str = "") -> sqlite3.Row:
    with db() as conn:
        row = conn.execute(
            "SELECT * FROM users WHERE user_id = ?", (user_id,)
        ).fetchone()
        if row is None:
            conn.execute(
                "INSERT INTO users (user_id, username) VALUES (?, ?)",
                (user_id, username),
            )
            row = conn.execute(
                "SELECT * FROM users WHERE user_id = ?", (user_id,)
            ).fetchone()
        elif username and row["username"] != username:
            conn.execute(
                "UPDATE users SET username = ? WHERE user_id = ?",
                (username, user_id),
            )
    return row


def is_premium(user: sqlite3.Row) -> bool:
    until = user["premium_until"]
    if not until:
        return False
    try:
        return datetime.fromisoformat(until) > datetime.now(timezone.utc)
    except ValueError:
        return False


def reminder_limit(user: sqlite3.Row) -> int:
    return PREMIUM_REMINDER_LIMIT if is_premium(user) else FREE_REMINDER_LIMIT


async def send_menu(update_or_query, context: ContextTypes.DEFAULT_TYPE) -> None:
    if hasattr(update_or_query, "message") and update_or_query.message:
        try:
            await update_or_query.message.delete()
        except Exception:
            pass
    chat_id = update_or_query.effective_chat.id if hasattr(update_or_query, "effective_chat") else update_or_query.from_user.id
    with open(ASSETS / "banner.png", "rb") as f:
        await context.bot.send_photo(
            chat_id, photo=f, caption=MAIN_TEXT,
            parse_mode=ParseMode.HTML, reply_markup=main_kb,
        )


async def start(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    u = update.effective_user
    get_user(u.id, u.username or "")
    with open(ASSETS / "banner.png", "rb") as f:
        await update.effective_message.reply_photo(
            photo=f, caption=MAIN_TEXT,
            parse_mode=ParseMode.HTML, reply_markup=main_kb,
        )


async def menu(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    query = update.callback_query
    await query.answer()
    await send_menu(query, context)


OPS = {
    ast.Add: operator.add,
    ast.Sub: operator.sub,
    ast.Mult: operator.mul,
    ast.Div: operator.truediv,
    ast.Mod: operator.mod,
    ast.Pow: operator.pow,
    ast.USub: operator.neg,
    ast.UAdd: operator.pos,
}


def safe_eval(expr: str) -> float:
    def _ev(node):
        if isinstance(node, ast.Expression):
            return _ev(node.body)
        if isinstance(node, ast.Constant) and isinstance(node.value, (int, float)):
            return node.value
        if isinstance(node, ast.BinOp) and type(node.op) in OPS:
            left, right = _ev(node.left), _ev(node.right)
            if isinstance(node.op, ast.Pow) and abs(right) > 100:
                raise ValueError("Слишком большая степень")
            return OPS[type(node.op)](left, right)
        if isinstance(node, ast.UnaryOp) and type(node.op) in OPS:
            return OPS[type(node.op)](_ev(node.operand))
        raise ValueError("Недопустимое выражение")

    result = _ev(ast.parse(expr, mode="eval"))
    if isinstance(result, float) and result == int(result) and abs(result) < 1e15:
        return int(result)
    return round(result, 6)


rates_cache: dict[str, tuple[str, dict]] = {}


async def fetch_rates() -> dict:
    today = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    if rates_cache.get("date", ("",))[0] == today:
        return rates_cache["date"][1]
    async with httpx.AsyncClient(timeout=15) as client:
        resp = await client.get("https://www.cbr-xml-daily.ru/daily_json.js")
        resp.raise_for_status()
        data = resp.json()
    rates_cache["date"] = (today, data)
    return data


def rub_rate(data: dict, code: str) -> float:
    v = data["Valute"][code]
    return v["Value"] / v["Nominal"]


async def rates_command(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    try:
        data = await fetch_rates()
    except Exception:
        await update.effective_message.reply_text(
            "Не удалось загрузить курсы. Попробуйте позже.", reply_markup=back_kb
        )
        return
    fmt = lambda c: f"{rub_rate(data, c):,.2f}".replace(",", " ")
    await update.effective_message.reply_text(
        "💱 <b>Курсы валют ЦБ РФ</b>\n\n"
        f"🇺🇸 USD — {fmt('USD')} ₽\n"
        f"🇪🇺 EUR — {fmt('EUR')} ₽\n"
        f"🇨🇳 CNY — {fmt('CNY')} ₽\n"
        f"🇬🇧 GBP — {fmt('GBP')} ₽\n\n"
        f"📅 На {data['Date'][:10]}\n\n"
        "💡 Перевести сумму: напишите <code>100 usd</code> или <code>5000 руб в eur</code>",
        parse_mode=ParseMode.HTML,
        reply_markup=back_kb,
    )


async def convert_command(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    if not context.args:
        await update.effective_message.reply_text(
            "Формат: <code>/conv 100 usd</code> или <code>/conv 5000 rub в eur</code>",
            parse_mode=ParseMode.HTML,
        )
        return
    raw = " ".join(context.args).lower().replace("в", " ").replace("to", " ").split()
    try:
        amount = float(raw[0].replace(",", "."))
        code = raw[1].strip("₽$€")
    except (IndexError, ValueError):
        await update.effective_message.reply_text("Не понял. Пример: <code>/conv 100 usd</code>", parse_mode=ParseMode.HTML)
        return
    code = CURRENCY_ALIASES.get(code, code.upper())
    try:
        data = await fetch_rates()
    except Exception:
        await update.effective_message.reply_text("Курсы временно недоступны.")
        return
    if code in ("rub", "руб", "рублей", "rur"):
        codes = [c for c in ("USD", "EUR", "CNY", "GBP") if c != code]
        lines = [f"{amount:,.0f} ₽ =\n".replace(",", " ")]
        for c in codes:
            lines.append(f"• {amount / rub_rate(data, c):,.2f} {c}".replace(",", " "))
        await update.effective_message.reply_text("\n".join(lines), reply_markup=back_kb)
        return
    if code not in ("USD", "EUR", "CNY", "GBP"):
        await update.effective_message.reply_text(
            "Поддерживаю: usd, eur, cny, gbp, rub."
        )
        return
    rub = amount * rub_rate(data, code)
    await update.effective_message.reply_text(
        f"{amount:,.2f} {code} = {rub:,.2f} ₽".replace(",", " "),
        reply_markup=back_kb,
    )


async def weather_command(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    if not context.args:
        await update.effective_message.reply_text(
            "Укажите город: <code>/weather Москва</code> или нажмите «🌤 Погода» и напишите город.",
            parse_mode=ParseMode.HTML,
        )
        return
    await send_weather(update, context, " ".join(context.args))


async def send_weather(update: Update, context: ContextTypes.DEFAULT_TYPE, city: str) -> None:
    city = city.strip()[:60]
    try:
        async with httpx.AsyncClient(timeout=15, follow_redirects=True) as client:
            from urllib.parse import quote
            resp = await client.get(
                f"https://wttr.in/{quote(city)}",
                params={"format": "j1", "lang": "ru"},
                headers={"User-Agent": "curl/8.0"},
            )
            resp.raise_for_status()
            data = resp.json()
        cur = data["current_condition"][0]
        desc = cur.get("lang_ru", [{}])
        desc = desc[0].get("value") if desc else cur["weatherDesc"][0]["value"]
        today = data["weather"][0]
        msg = (
            f"🌤 <b>Погода: {city.title()}</b>\n\n"
            f"🌡 Температура: {cur['temp_C']}°C (ощущается как {cur['FeelsLikeC']}°C)\n"
            f"☁️ {desc}\n"
            f"💧 Влажность: {cur['humidity']}%\n"
            f"💨 Ветер: {cur['windspeedKmph']} км/ч\n\n"
            f"📊 Сегодня: {today['mintempC']}°C … {today['maxtempC']}°C"
        )
        target = update.effective_message
        await target.reply_text(msg, parse_mode=ParseMode.HTML, reply_markup=back_kb)
    except Exception:
        await update.effective_message.reply_text(
            "Не нашёл такой город 😕 Попробуйте написать иначе, например: <code>/weather Москва</code>",
            parse_mode=ParseMode.HTML,
            reply_markup=back_kb,
        )


async def tools_router(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    query = update.callback_query
    await query.answer()
    action = query.data.split(":", 1)[1]

    if action == "rem":
        user = get_user(query.from_user.id)
        limit = reminder_limit(user)
        with db() as conn:
            active = conn.execute(
                "SELECT COUNT(*) FROM reminders WHERE user_id = ?",
                (query.from_user.id,),
            ).fetchone()[0]
        await query.edit_message_text(
            f"🕐 <b>Напоминания</b>\n\n"
            f"Активных: {active} из {limit}\n"
            f"Часовой пояс: UTC+{user['tz']}\n\n"
            f"Нажмите «Новое» и отправьте:\n"
            f"<code>09:30 Позвонить маме</code>",
            parse_mode=ParseMode.HTML,
            reply_markup=rem_kb,
        )
    elif action == "rates":
        await query.message.reply_text("Загружаю курсы…")
        await rates_command(update, context)
    elif action == "weather":
        context.user_data["mode"] = "weather"
        await query.edit_message_text(
            "🌤 <b>Погода</b>\n\nНапишите город, например: <code>Москва</code> или <code>Istanbul</code>",
            parse_mode=ParseMode.HTML,
            reply_markup=back_kb,
        )
    elif action == "calc":
        context.user_data["mode"] = "calc"
        await query.edit_message_text(
            "🧮 <b>Калькулятор</b>\n\nНапишите пример, например:\n"
            "<code>2+2*10</code>\n<code>(1500-300)/4</code>\n<code>2^10</code>",
            parse_mode=ParseMode.HTML,
            reply_markup=back_kb,
        )
    elif action == "qr":
        context.user_data["mode"] = "qr"
        await query.edit_message_text(
            "🔳 <b>QR-код</b>\n\nОтправьте текст или ссылку — верну QR-код картинкой.",
            parse_mode=ParseMode.HTML,
            reply_markup=back_kb,
        )
    elif action == "pass":
        await query.edit_message_text(
            "🔑 Какой длины нужен пароль?",
            reply_markup=password_kb,
        )
    elif action == "premium":
        user = get_user(query.from_user.id)
        if is_premium(user):
            await query.edit_message_text(
                f"⭐ У вас премиум до {user['premium_until'][:10]}.\n\n"
                f"Напоминаний: {PREMIUM_REMINDER_LIMIT}",
                reply_markup=back_kb,
            )
        else:
            await query.edit_message_text(
                f"⭐ <b>Премиум — {PREMIUM_PRICE_STARS} Stars / 30 дней</b>\n\n"
                f"• До {PREMIUM_REMINDER_LIMIT} активных напоминаний "
                f"(вместо {FREE_REMINDER_LIMIT})\n"
                f"• Поддержка развития бота ❤️\n\n"
                f"Оплата — Telegram Stars, встроенная в Telegram.",
                parse_mode=ParseMode.HTML,
                reply_markup=premium_kb,
            )


async def precheckout(update: Update, context: ContextTypes.DEFAULT_TYPE) -> bool:
    return update.pre_checkout_query.invoice_payload == "premium_30d"


async def successful_payment(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    user_id = update.effective_user.id
    with db() as conn:
        row = conn.execute(
            "SELECT premium_until FROM users WHERE user_id = ?", (user_id,)
        ).fetchone()
        base = datetime.now(timezone.utc)
        if row and row["premium_until"]:
            try:
                old = datetime.fromisoformat(row["premium_until"])
                if old > base:
                    base = old
            except ValueError:
                pass
        until = (base + timedelta(days=30)).isoformat()
        conn.execute(
            "UPDATE users SET premium_until = ? WHERE user_id = ?", (until, user_id)
        )
    if ADMIN_CHAT_ID:
        try:
            u = update.effective_user
            await context.bot.send_message(
                ADMIN_CHAT_ID,
                f"⭐ <b>Новая покупка премиума!</b>\n"
                f"👤 {u.first_name} @{u.username or '—'} ({u.id})\n"
                f"💰 {update.message.successful_payment.total_amount} Stars",
                parse_mode=ParseMode.HTML,
            )
        except Exception:
            logger.exception("Failed to notify admin about payment")
    await update.effective_message.reply_text(
        f"⭐ Спасибо! Премиум активен до {until[:10]}.\n"
        f"Лимит напоминаний: {PREMIUM_REMINDER_LIMIT}",
        reply_markup=main_kb,
    )


REM_TIME = 0


async def new_reminder(update: Update, context: ContextTypes.DEFAULT_TYPE) -> int:
    query = update.callback_query
    await query.answer()
    user = get_user(query.from_user.id)
    limit = reminder_limit(user)
    with db() as conn:
        active = conn.execute(
            "SELECT COUNT(*) FROM reminders WHERE user_id = ?",
            (query.from_user.id,),
        ).fetchone()[0]
    if active >= limit:
        await query.edit_message_text(
            f"⛔ Лимит: {limit} напоминаний.\n"
            f"Удалите старые в разделе «Мои напоминания» или оформите ⭐ Премиум.",
            reply_markup=rem_kb,
        )
        return ConversationHandler.END
    await query.edit_message_text(
        f"Отправьте напоминание в формате:\n"
        f"<code>09:30 Позвонить маме</code>\n\n"
        f"Ваш часовой пояс: UTC+{user['tz']} (сменить — кнопка 🌍).",
        parse_mode=ParseMode.HTML,
        reply_markup=InlineKeyboardMarkup(
            [[InlineKeyboardButton("❌ Отмена", callback_data="tools:rem")]]
        ),
    )
    return REM_TIME


async def save_reminder(update: Update, context: ContextTypes.DEFAULT_TYPE) -> int:
    user = get_user(update.effective_user.id)
    raw = update.message.text.strip()
    time_part, _, text = raw.partition(" ")
    text = text.strip()
    try:
        hh, mm = [int(p) for p in time_part.split(":")]
        assert 0 <= hh <= 23 and 0 <= mm <= 59
    except (ValueError, AssertionError):
        await update.message.reply_text(
            "Не понял время. Формат: <code>09:30 Позвонить маме</code>",
            parse_mode=ParseMode.HTML,
        )
        return REM_TIME
    if not text:
        await update.message.reply_text("Добавьте текст после времени.")
        return REM_TIME

    tz = user["tz"]
    now_local = datetime.now(timezone.utc) + timedelta(hours=tz)
    at_local = now_local.replace(hour=hh, minute=mm, second=0, microsecond=0)
    if at_local <= now_local:
        at_local += timedelta(days=1)
    at_utc = (at_local - timedelta(hours=tz)).astimezone(timezone.utc).isoformat()

    with db() as conn:
        conn.execute(
            "INSERT INTO reminders (user_id, at_utc, text) VALUES (?, ?, ?)",
            (update.effective_user.id, at_utc, text[:500]),
        )
    await update.message.reply_text(
        f"✅ Напомню {at_local.strftime('%d.%m в %H:%M')} (UTC+{tz}): {text}",
        reply_markup=rem_kb,
    )
    return ConversationHandler.END


async def list_reminders(update: Update, context: ContextTypes.DEFAULT_TYPE) -> int:
    query = update.callback_query
    await query.answer()
    user = get_user(query.from_user.id)
    with db() as conn:
        rows = conn.execute(
            "SELECT id, at_utc, text FROM reminders WHERE user_id = ? ORDER BY at_utc",
            (query.from_user.id,),
        ).fetchall()
    if not rows:
        await query.edit_message_text("Напоминаний нет.", reply_markup=rem_kb)
        return ConversationHandler.END
    buttons = []
    for r in rows:
        when = datetime.fromisoformat(r["at_utc"]).strftime("%d.%m %H:%M")
        buttons.append(
            [InlineKeyboardButton(f"❌ {when} — {r['text'][:30]}", callback_data=f"del:{r['id']}")]
        )
    buttons.append([InlineKeyboardButton("⬅️ Назад", callback_data="tools:rem")])
    await query.edit_message_text(
        "Нажмите на напоминание, чтобы удалить:",
        reply_markup=InlineKeyboardMarkup(buttons),
    )
    return ConversationHandler.END


async def delete_reminder(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    query = update.callback_query
    await query.answer()
    rid = int(query.data.split(":", 1)[1])
    with db() as conn:
        conn.execute(
            "DELETE FROM reminders WHERE id = ? AND user_id = ?",
            (rid, query.from_user.id),
        )
    await list_reminders(update, context)


async def tz_command(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    if not context.args or not context.args[0].lstrip("+-").isdigit():
        await update.message.reply_text(
            "Формат: /tz 3 — смещение от UTC.\n"
            "Примеры: <code>/tz 3</code> Москва, <code>/tz 5</code> Екатеринбург, <code>/tz 0</code> Лондон.",
            parse_mode=ParseMode.HTML,
        )
        return
    offset = int(context.args[0])
    if not -11 <= offset <= 12:
        await update.message.reply_text("Смещение должно быть от -11 до +12.")
        return
    with db() as conn:
        conn.execute(
            "UPDATE users SET tz = ? WHERE user_id = ?",
            (offset, update.effective_user.id),
        )
    await update.message.reply_text(f"🌍 Часовой пояс установлен: UTC{offset:+d}")


async def qr_text(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    if context.user_data.get("mode") != "qr":
        return
    context.user_data.pop("mode", None)
    text = update.message.text[:1000]
    img = qrcode.make(text, box_size=10, border=2).convert("RGB")
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    buf.seek(0)
    await update.message.reply_photo(photo=buf, caption=f"QR для: {text[:100]}")


async def calc_text(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    if context.user_data.get("mode") != "calc":
        return
    context.user_data.pop("mode", None)
    expr = update.message.text.strip().replace("^", "**").replace(",", ".")
    try:
        result = safe_eval(expr)
        await update.message.reply_text(
            f"🧮 <code>{update.message.text}</code>\n= <b>{result}</b>",
            parse_mode=ParseMode.HTML,
            reply_markup=back_kb,
        )
    except Exception:
        await update.message.reply_text(
            "Не смог вычислить 🤔 Проверьте пример. Доступно: + - * / ( ) ^ %",
            reply_markup=back_kb,
        )


async def weather_text(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    if context.user_data.get("mode") != "weather":
        return
    context.user_data.pop("mode", None)
    await send_weather(update, context, update.message.text)


async def convert_text(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    text = update.message.text.strip()
    parts = text.lower().replace("в", " ").replace("to", " ").split()
    if len(parts) != 2:
        return
    try:
        amount = float(parts[0].replace(",", "."))
    except ValueError:
        return
    code = parts[1].strip("₽$€")
    code = CURRENCY_ALIASES.get(code, code.upper())
    if code not in ("USD", "EUR", "CNY", "GBP", "RUB", "RUR", "РУБ", "РУБЛЕЙ"):
        return
    context.user_data.pop("mode", None)
    update.message.text = text
    context.args = [str(amount), code]
    await convert_command(update, context)


async def smart_text(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    text = update.message.text.strip()
    lowered = text.lower()
    has_digit = any(c.isdigit() for c in lowered)
    math_ops = any(op in lowered for op in "+-*/^")
    if has_digit and math_ops and not any(ch.isalpha() for ch in lowered.replace("^", "")):
        context.user_data["mode"] = "calc"
        await calc_text(update, context)
        return
    words = lowered.replace(" в ", " ").replace(" to ", " ").split()
    if len(words) == 2 and has_digit:
        await convert_text(update, context)
        return
    await update.message.reply_text(
        "Не понял 🤔 Выберите инструмент в меню или нажмите /start",
        reply_markup=main_kb,
    )


async def stats(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    if update.effective_user.id != ADMIN_CHAT_ID:
        return
    with db() as conn:
        users = conn.execute("SELECT COUNT(*) FROM users").fetchone()[0]
        premium = conn.execute(
            "SELECT COUNT(*) FROM users WHERE premium_until IS NOT NULL"
        ).fetchone()[0]
        rems = conn.execute("SELECT COUNT(*) FROM reminders").fetchone()[0]
    await update.message.reply_text(
        f"👥 Пользователей: {users}\n⭐ Премиум: {premium}\n🔔 Напоминаний: {rems}"
    )


async def reminders_command(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    await update.effective_message.reply_text(
        "🕐 Раздел напоминаний:", reply_markup=rem_kb
    )


async def premium_command(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    await update.effective_message.reply_text(
        f"⭐ <b>Премиум — {PREMIUM_PRICE_STARS} Stars / 30 дней</b>\n\n"
        f"• До {PREMIUM_REMINDER_LIMIT} активных напоминаний "
        f"(вместо {FREE_REMINDER_LIMIT})\n"
        f"• Поддержка развития бота ❤️",
        parse_mode=ParseMode.HTML,
        reply_markup=premium_kb,
    )


async def check_reminders(context: ContextTypes.DEFAULT_TYPE) -> None:
    now = datetime.now(timezone.utc).isoformat()
    with db() as conn:
        rows = conn.execute(
            "SELECT id, user_id, text FROM reminders WHERE at_utc <= ?",
            (now,),
        ).fetchall()
        if not rows:
            return
        conn.execute(
            "DELETE FROM reminders WHERE id IN (%s)" % ",".join("?" * len(rows)),
            [r["id"] for r in rows],
        )
    for r in rows:
        try:
            await context.bot.send_message(
                r["user_id"], f"🔔 Напоминание: {r['text']}"
            )
        except Exception:
            logger.warning("Could not deliver reminder %s", r["id"])


def main() -> None:
    init_db()
    app = Application.builder().token(BOT_TOKEN).build()

    rem_conv = ConversationHandler(
        entry_points=[
            CallbackQueryHandler(new_reminder, pattern=r"^rem:new$"),
            CallbackQueryHandler(list_reminders, pattern=r"^rem:list$"),
        ],
        states={REM_TIME: [MessageHandler(filters.TEXT & ~filters.COMMAND, save_reminder)]},
        fallbacks=[CommandHandler("start", start)],
        per_message=False,
    )

    app.add_handler(CommandHandler("start", start))
    app.add_handler(CommandHandler("reminders", reminders_command))
    app.add_handler(CommandHandler("rates", rates_command))
    app.add_handler(CommandHandler("weather", weather_command))
    app.add_handler(CommandHandler("premium", premium_command))
    app.add_handler(CommandHandler("conv", convert_command))
    app.add_handler(CommandHandler("tz", tz_command))
    app.add_handler(CommandHandler("stats", stats))
    app.add_handler(CallbackQueryHandler(menu, pattern=r"^tools:menu$"))
    app.add_handler(CallbackQueryHandler(tools_router, pattern=r"^tools:(rem|rates|weather|calc|qr|pass|premium)$"))
    app.add_handler(CallbackQueryHandler(make_password, pattern=r"^pass:\d+$"))
    app.add_handler(CallbackQueryHandler(delete_reminder, pattern=r"^del:\d+$"))
    app.add_handler(PreCheckoutQueryHandler(precheckout))
    app.add_handler(rem_conv)
    app.add_handler(MessageHandler(filters.TEXT & ~filters.COMMAND, smart_text))
    app.add_handler(MessageHandler(filters.SUCCESSFUL_PAYMENT, successful_payment))

    app.job_queue.run_repeating(check_reminders, interval=30, first=10)

    render_url = os.environ.get("RENDER_EXTERNAL_URL")
    if render_url:
        app.run_webhook(
            listen="0.0.0.0",
            port=int(os.environ.get("PORT", "10000")),
            url_path=BOT_TOKEN,
            webhook_url=f"{render_url}/{BOT_TOKEN}",
        )
    else:
        app.run_polling(allowed_updates=Update.ALL_TYPES)


async def make_password(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    query = update.callback_query
    await query.answer()
    length = int(query.data.split(":", 1)[1])
    alphabet = string.ascii_letters + string.digits + "!@#$%^&*"
    password = "".join(random.SystemRandom().choice(alphabet) for _ in range(length))
    await query.message.reply_text(
        f"🔑 <code>{password}</code>\n\nНажмите, чтобы скопировать. Не отправляйте его никому!",
        parse_mode=ParseMode.HTML,
        reply_markup=password_kb,
    )


if __name__ == "__main__":
    main()
