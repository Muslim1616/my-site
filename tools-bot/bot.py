import os
import io
import ast
import logging
import operator
import random
import re
import sqlite3
import string
from datetime import datetime, timedelta, timezone
from pathlib import Path
from urllib.parse import quote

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
FREE_AI_LIMIT = 10
PREMIUM_AI_LIMIT = 200
TIKTOK_RE = re.compile(
    r"(https?://)?(www\.|vm\.|vt\.)?(tiktok\.com)/\S+", re.IGNORECASE
)

MAIN_TEXT = (
    "<b>Мультибот</b> — карманный комбайн на каждый день.\n\n"
    "🕐 <b>Напоминания</b> — вовремя напомнит, ничего не забудете\n"
    "💱 <b>Валюты</b> — курс ЦБ РФ и пересчёт сумм на лету\n"
    "🌤 <b>Погода</b> — по любому городу, коротко и по делу\n"
    "📷 <b>Фото в ответ</b> — пришлите фото с примерами, верну решения\n"
    "🔳 <b>QR-код</b> — из любой ссылки за секунду\n"
    "🧮 <b>Калькулятор</b> — со скобками и степенями\n"
    "🎬 <b>Видео без водяного знака</b> — кинь ссылку на TikTok, верну чистое видео\n"
    "🤖 <b>ИИ-чат</b> — спроси что угодно, отвечает нейросеть\n"
    "🔑 <b>Пароли</b> — взломостойкие, в один клик\n"
    "🍽 <b>Калории</b> — фото еды: блюдо, ккал, БЖУ\n\n"
    "⭐ Премиум: 50 напоминаний вместо 5 — и поддержка проекта.\n\n"
    "Жмите кнопку — работаем."
)

main_kb = InlineKeyboardMarkup(
    [
        [
            InlineKeyboardButton("Напоминания", callback_data="tools:rem"),
            InlineKeyboardButton("Валюты", callback_data="tools:rates"),
        ],
        [
            InlineKeyboardButton("Погода", callback_data="tools:weather"),
            InlineKeyboardButton("Калькулятор", callback_data="tools:calc"),
        ],
        [
            InlineKeyboardButton("QR-код", callback_data="tools:qr"),
            InlineKeyboardButton("Пароль", callback_data="tools:pass"),
        ],
        [
            InlineKeyboardButton("📥 Видео без знака", callback_data="tools:video"),
            InlineKeyboardButton("🤖 ИИ-чат", callback_data="tools:ai"),
        ],
        [
            InlineKeyboardButton("📷 Решить по фото", callback_data="tools:photo"),
            InlineKeyboardButton("🍽 Калории", callback_data="tools:calories"),
        ],
        [InlineKeyboardButton("⭐ Премиум", callback_data="tools:premium")],
    ]
)

back_kb = InlineKeyboardMarkup(
    [[InlineKeyboardButton("В меню", callback_data="tools:menu")]]
)

rem_kb = InlineKeyboardMarkup(
    [
        [InlineKeyboardButton("Добавить напоминание", callback_data="rem:new")],
        [InlineKeyboardButton("Мои напоминания", callback_data="rem:list")],
        [InlineKeyboardButton("Часовой пояс", callback_data="rem:tz")],
        [InlineKeyboardButton("В меню", callback_data="tools:menu")],
    ]
)

password_kb = InlineKeyboardMarkup(
    [
        [InlineKeyboardButton("12 символов", callback_data="pass:12")],
        [InlineKeyboardButton("16 символов", callback_data="pass:16")],
        [InlineKeyboardButton("24 символа", callback_data="pass:24")],
        [InlineKeyboardButton("В меню", callback_data="tools:menu")],
    ]
)

premium_kb = InlineKeyboardMarkup(
    [
        [
            InlineKeyboardButton(
                f"Оплатить {PREMIUM_PRICE_STARS} Stars — 30 дней",
                callback_data="premium:buy",
            )
        ],
        [InlineKeyboardButton("В меню", callback_data="tools:menu")],
    ]
)

CURRENCY_ALIASES = {
    "usd": "USD", "доллар": "USD", "долларов": "USD", "$": "USD",
    "eur": "EUR", "евро": "EUR", "€": "EUR",
    "cny": "CNY", "юань": "CNY", "юаней": "CNY",
    "gbp": "GBP", "фунт": "GBP",
}

RUB_WORDS = ("rub", "rur", "руб", "рублей", "рубля")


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
        conn.execute(
            "CREATE TABLE IF NOT EXISTS ai_usage ("
            "user_id INTEGER NOT NULL, "
            "day TEXT NOT NULL, "
            "count INTEGER NOT NULL DEFAULT 0, "
            "PRIMARY KEY (user_id, day))"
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


def ai_limit(user: sqlite3.Row) -> int:
    return PREMIUM_AI_LIMIT if is_premium(user) else FREE_AI_LIMIT


def ai_used_today(user_id: int) -> int:
    today = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    with db() as conn:
        row = conn.execute(
            "SELECT count FROM ai_usage WHERE user_id = ? AND day = ?",
            (user_id, today),
        ).fetchone()
    return row["count"] if row else 0


def ai_count_request(user_id: int) -> None:
    today = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    with db() as conn:
        conn.execute(
            "INSERT INTO ai_usage (user_id, day, count) VALUES (?, ?, 1) "
            "ON CONFLICT(user_id, day) DO UPDATE SET count = count + 1",
            (user_id, today),
        )


async def show(query, context: ContextTypes.DEFAULT_TYPE, text: str,
               reply_markup: InlineKeyboardMarkup | None = None) -> None:
    """Replace current message with a new text message (works for any message type)."""
    chat_id = query.message.chat_id
    try:
        await query.message.delete()
    except Exception:
        pass
    await context.bot.send_message(
        chat_id, text, parse_mode=ParseMode.HTML, reply_markup=reply_markup
    )


async def send_menu_photo(chat_id: int, context: ContextTypes.DEFAULT_TYPE) -> None:
    with open(ASSETS / "banner.png", "rb") as f:
        await context.bot.send_photo(
            chat_id, photo=f, caption=MAIN_TEXT,
            parse_mode=ParseMode.HTML, reply_markup=main_kb,
        )


async def start(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    u = update.effective_user
    get_user(u.id, u.username or "")
    await send_menu_photo(update.effective_chat.id, context)


async def menu(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    query = update.callback_query
    await query.answer()
    try:
        await query.message.delete()
    except Exception:
        pass
    await send_menu_photo(query.message.chat_id, context)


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
                raise ValueError("exponent too large")
            return OPS[type(node.op)](left, right)
        if isinstance(node, ast.UnaryOp) and type(node.op) in OPS:
            return OPS[type(node.op)](_ev(node.operand))
        raise ValueError("invalid expression")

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


def fmt_num(x) -> str:
    s = f"{x:,.2f}" if isinstance(x, float) else f"{x:,}"
    return s.replace(",", " ")


def rates_text(data: dict) -> str:
    return (
        "<b>Курсы валют ЦБ РФ</b>\n\n"
        f"Доллар США — {fmt_num(rub_rate(data, 'USD'))} руб\n"
        f"Евро — {fmt_num(rub_rate(data, 'EUR'))} руб\n"
        f"Юань — {fmt_num(rub_rate(data, 'CNY'))} руб\n"
        f"Фунт стерлингов — {fmt_num(rub_rate(data, 'GBP'))} руб\n\n"
        f"Данные на {data['Date'][:10]}.\n"
        "Перевод суммы: напишите, например, <code>100 usd</code> "
        "или <code>5000 руб в eur</code>."
    )


async def rates_command(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    try:
        data = await fetch_rates()
    except Exception:
        await update.effective_message.reply_text(
            "Курсы временно недоступны. Повторите позже.", reply_markup=back_kb
        )
        return
    await update.effective_message.reply_text(
        rates_text(data), parse_mode=ParseMode.HTML, reply_markup=back_kb
    )


async def convert_amount(amount: float, code: str) -> str:
    data = await fetch_rates()
    if code in RUB_WORDS:
        lines = [f"<b>{fmt_num(amount)} руб</b> — это:"]
        for c in ("USD", "EUR", "CNY", "GBP"):
            lines.append(f"— {fmt_num(round(amount / rub_rate(data, c), 2))} {c}")
        return "\n".join(lines)
    rub = amount * rub_rate(data, code)
    return f"<b>{fmt_num(amount)} {code}</b> = {fmt_num(round(rub, 2))} руб"


async def convert_command(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    if not context.args:
        await update.effective_message.reply_text(
            "Формат: <code>/conv 100 usd</code> или <code>/conv 5000 руб в eur</code>",
            parse_mode=ParseMode.HTML,
        )
        return
    try:
        result = await parse_convert(" ".join(context.args))
    except ValueError:
        await update.effective_message.reply_text(
            "Не удалось разобрать запрос. Пример: <code>/conv 100 usd</code>",
            parse_mode=ParseMode.HTML,
        )
        return
    await update.effective_message.reply_text(result, parse_mode=ParseMode.HTML, reply_markup=back_kb)


async def parse_convert(raw: str) -> str:
    parts = raw.lower().replace(" в ", " ").replace(" to ", " ").split()
    amount = float(parts[0].replace(",", "."))
    code = parts[1].strip("₽$€")
    code = CURRENCY_ALIASES.get(code, code.upper())
    if code not in ("USD", "EUR", "CNY", "GBP") + RUB_WORDS:
        raise ValueError("unsupported currency")
    return await convert_amount(amount, code)


async def weather_text_for(city: str) -> str:
    async with httpx.AsyncClient(timeout=15, follow_redirects=True) as client:
        resp = await client.get(
            f"https://wttr.in/{quote(city)}",
            params={"format": "j1", "lang": "ru"},
            headers={"User-Agent": "curl/8.0"},
        )
        resp.raise_for_status()
        data = resp.json()
    cur = data["current_condition"][0]
    ru_desc = cur.get("lang_ru") or [{}]
    desc = ru_desc[0].get("value") if ru_desc and ru_desc[0].get("value") else cur["weatherDesc"][0]["value"]
    today = data["weather"][0]
    return (
        f"<b>Погода — {city.title()}</b>\n\n"
        f"Температура: {cur['temp_C']}°C "
        f"(ощущается как {cur['FeelsLikeC']}°C)\n"
        f"Состояние: {desc}\n"
        f"Влажность: {cur['humidity']}%\n"
        f"Ветер: {cur['windspeedKmph']} км/ч\n\n"
        f"В течение дня: {today['mintempC']}…{today['maxtempC']}°C"
    )


async def send_weather(update: Update, context: ContextTypes.DEFAULT_TYPE, city: str) -> None:
    city = city.strip()[:60]
    try:
        text = await weather_text_for(city)
    except Exception:
        await update.effective_message.reply_text(
            "Город не найден. Уточните название, например: <code>/weather Москва</code>",
            parse_mode=ParseMode.HTML,
            reply_markup=back_kb,
        )
        return
    await update.effective_message.reply_text(text, parse_mode=ParseMode.HTML, reply_markup=back_kb)


async def weather_command(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    if not context.args:
        await update.effective_message.reply_text(
            "Укажите город: <code>/weather Москва</code>",
            parse_mode=ParseMode.HTML,
        )
        return
    await send_weather(update, context, " ".join(context.args))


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
        await show(query, context,
            f"<b>Напоминания</b>\n\n"
            f"Активных: {active} из {limit}\n"
            f"Часовой пояс: UTC+{user['tz']}\n\n"
            f"Нажмите «Добавить» и отправьте сообщение в формате:\n"
            f"<code>09:30 Позвонить маме</code>",
            rem_kb)
    elif action == "rates":
        await show(query, context, "Загружаю данные…")
        try:
            data = await fetch_rates()
            await context.bot.send_message(
                query.message.chat_id, rates_text(data),
                parse_mode=ParseMode.HTML, reply_markup=back_kb,
            )
        except Exception:
            await context.bot.send_message(
                query.message.chat_id, "Курсы временно недоступны. Повторите позже.",
                reply_markup=back_kb,
            )
    elif action == "weather":
        context.user_data["mode"] = "weather"
        await show(query, context,
            "<b>Погода</b>\n\nНапишите название города. Примеры: <code>Москва</code>, <code>Istanbul</code>, <code>New York</code>",
            back_kb)
    elif action == "calc":
        context.user_data["mode"] = "calc"
        await show(query, context,
            "<b>Калькулятор</b>\n\nОтправьте выражение. Примеры:\n"
            "<code>2+2*10</code>\n<code>(1500-300)/4</code>\n<code>2^10</code>",
            back_kb)
    elif action == "qr":
        context.user_data["mode"] = "qr"
        await show(query, context,
            "<b>QR-код</b>\n\nОтправьте ссылку или текст — бот вернёт изображение QR-кода.",
            back_kb)
    elif action == "pass":
        await show(query, context, "Выберите длину пароля:", password_kb)
    elif action == "calories":
        if not os.environ.get("GEMINI_API_KEY"):
            await show(query, context,
                "<b>Калории по фото</b>\n\n"
                "Функция подключается бесплатно через Google Gemini.\n"
                "Ключ не настроен на сервере — см. README, раздел «Калории».",
                back_kb)
        else:
            context.user_data["mode"] = "calories"
            await show(query, context,
                "<b>Калории по фото</b>\n\n"
                "Пришлите фото еды — определю блюдо, порцию, калории и БЖУ.\n"
                "Точность оценки: ±15–20%.",
                back_kb)
    elif action == "photo":
        context.user_data["mode"] = "photo"
        await show(query, context,
            "<b>Решение по фото</b>\n\n"
            "Пришлите фото задания — распознаю текст и решу примеры.\n\n"
            "Лучше всего считываются печатные примеры: <code>12 + 34</code>, "
            "<code>(1500-300)/4</code>. Рукописное распознаёт хуже.",
            back_kb)
    elif action == "video":
        await show(query, context,
            "<b>Видео без водяного знака</b>\n\n"
            "Просто отправь ссылку на видео из TikTok — бот пришлёт чистое видео, "
            "которое можно скачать и постить куда угодно.\n\n"
            "Можно даже не нажимать кнопки: сразу вставь ссылку в чат.",
            back_kb)
    elif action == "ai":
        if not os.environ.get("GEMINI_API_KEY"):
            await show(query, context,
                "<b>ИИ-чат</b>\n\n"
                "Функция подключается бесплатно через Google Gemini. "
                "Ключ не настроен на сервере — см. README, раздел «ИИ-чат».",
                back_kb)
        else:
            context.user_data["mode"] = "ai"
            used = ai_used_today(query.from_user.id)
            await show(query, context,
                "<b>ИИ-чат</b>\n\n"
                "Напиши вопрос — отвечу за пару секунд. Примеры:\n"
                "<code>объясни теорему Пифагора простыми словами</code>\n"
                "<code>придумай подпись для фото в инсту</code>\n\n"
                f"Сегодня использовано: {used} из {ai_limit(get_user(query.from_user.id))}",
                back_kb)
    elif action == "premium":
        user = get_user(query.from_user.id)
        if is_premium(user):
            await show(query, context,
                f"<b>Премиум активен</b>\n\n"
                f"Действует до {user['premium_until'][:10]}.\n"
                f"Лимит напоминаний: {PREMIUM_REMINDER_LIMIT}.",
                back_kb)
        else:
            await show(query, context,
                f"<b>Премиум — {PREMIUM_PRICE_STARS} Stars за 30 дней</b>\n\n"
                f"— до {PREMIUM_REMINDER_LIMIT} напоминаний вместо {FREE_REMINDER_LIMIT}\n"
                f"— до {PREMIUM_AI_LIMIT} запросов к ИИ в день вместо {FREE_AI_LIMIT}\n"
                f"— поддержка развития бота\n\n"
                f"Оплата через Telegram Stars.",
                premium_kb)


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
                f"<b>Новая покупка премиума</b>\n"
                f"Пользователь: {u.first_name} @{u.username or '—'} (id {u.id})\n"
                f"Сумма: {update.message.successful_payment.total_amount} Stars",
                parse_mode=ParseMode.HTML,
            )
        except Exception:
            logger.exception("Failed to notify admin about payment")
    await update.effective_message.reply_text(
        f"Премиум активирован до {until[:10]}.\n"
        f"Лимит напоминаний: {PREMIUM_REMINDER_LIMIT}.",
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
        await show(query, context,
            f"Достигнут лимит: {limit} напоминаний.\n"
            f"Удалите ненужные в разделе «Мои напоминания» или оформите премиум.",
            rem_kb)
        return ConversationHandler.END
    await show(query, context,
        f"Отправьте напоминание в формате:\n<code>09:30 Позвонить маме</code>\n\n"
        f"Ваш часовой пояс: UTC+{user['tz']}. Изменить — кнопка ниже.",
        InlineKeyboardMarkup([
            [InlineKeyboardButton("Часовой пояс", callback_data="rem:tz")],
            [InlineKeyboardButton("Отмена", callback_data="tools:rem")],
        ]))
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
            "Неверный формат времени. Пример: <code>09:30 Позвонить маме</code>",
            parse_mode=ParseMode.HTML,
        )
        return REM_TIME
    if not text:
        await update.message.reply_text("Добавьте текст напоминания после времени.")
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
        f"Напоминание сохранено: {at_local.strftime('%d.%m в %H:%M')} (UTC+{tz}) — {text}",
        reply_markup=rem_kb,
    )
    return ConversationHandler.END


async def list_reminders(update: Update, context: ContextTypes.DEFAULT_TYPE) -> int:
    query = update.callback_query
    await query.answer()
    with db() as conn:
        rows = conn.execute(
            "SELECT id, at_utc, text FROM reminders WHERE user_id = ? ORDER BY at_utc",
            (query.from_user.id,),
        ).fetchall()
    if not rows:
        await show(query, context, "Активных напоминаний нет.", rem_kb)
        return ConversationHandler.END
    buttons = []
    for r in rows:
        when = datetime.fromisoformat(r["at_utc"]).strftime("%d.%m %H:%M")
        buttons.append(
            [InlineKeyboardButton(f"{when} — {r['text'][:28]}", callback_data=f"del:{r['id']}")]
        )
    buttons.append([InlineKeyboardButton("Назад", callback_data="tools:rem")])
    await show(query, context,
        "Нажмите на строку, чтобы удалить напоминание:",
        InlineKeyboardMarkup(buttons))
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
            "Формат: <code>/tz 3</code> — смещение от UTC.\n"
            "Примеры: <code>/tz 3</code> — Москва, <code>/tz 5</code> — Екатеринбург, <code>/tz 0</code> — Лондон.",
            parse_mode=ParseMode.HTML,
        )
        return
    offset = int(context.args[0])
    if not -11 <= offset <= 12:
        await update.message.reply_text("Смещение должно быть в диапазоне от -11 до +12.")
        return
    with db() as conn:
        conn.execute(
            "UPDATE users SET tz = ? WHERE user_id = ?",
            (offset, update.effective_user.id),
        )
    await update.message.reply_text(f"Часовой пояс установлен: UTC{offset:+d}")


async def qr_text(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    if context.user_data.get("mode") != "qr":
        return
    context.user_data.pop("mode", None)
    text = update.message.text[:1000]
    img = qrcode.make(text, box_size=10, border=2).convert("RGB")
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    buf.seek(0)
    await update.message.reply_photo(photo=buf, caption=f"QR-код для: {text[:100]}")


async def calc_text(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    if context.user_data.get("mode") != "calc":
        return
    context.user_data.pop("mode", None)
    expr = update.message.text.strip().replace("^", "**").replace(",", ".")
    try:
        result = safe_eval(expr)
        await update.message.reply_text(
            f"<code>{update.message.text}</code>\n= <b>{result}</b>",
            parse_mode=ParseMode.HTML,
            reply_markup=back_kb,
        )
    except Exception:
        await update.message.reply_text(
            "Не удалось вычислить. Допустимы: + - * / ( ) ^ %",
            reply_markup=back_kb,
        )


async def weather_text(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    if context.user_data.get("mode") != "weather":
        return
    context.user_data.pop("mode", None)
    await send_weather(update, context, update.message.text)


def ocr_bytes(data: bytes) -> str:
    try:
        import pytesseract
        from PIL import Image
    except ImportError:
        return ""
    try:
        img = Image.open(io.BytesIO(data)).convert("RGB")
        return pytesseract.image_to_string(img, lang="rus+eng")
    except Exception:
        logger.exception("OCR failed")
        return ""


MATH_LINE = re.compile(r"^[\d\s\.\,\+\-\*/\^\(\)%]+$")


def solve_expressions(text: str) -> list[tuple[str, object]]:
    results = []
    for raw in text.splitlines():
        line = raw.strip().rstrip(".,;:=")
        line = re.sub(r"^\(?\d+\)?[.)]\s*", "", line).strip()
        if len(line) < 3 or not MATH_LINE.match(line):
            continue
        if not re.search(r"\d", line) or not re.search(r"[\+\-\*/\^%]", line):
            continue
        expr = line.replace("^", "**").replace(",", ".")
        try:
            val = safe_eval(expr)
            results.append((line, val))
        except Exception:
            continue
        if len(results) >= 10:
            break
    return results


import html as _html


CALORIE_PROMPT = (
    "Посмотри на фото. Если это еда: определи блюдо, оцени размер порции и "
    "посчитай калорийность и БЖУ. Ответь кратко в формате:\n"
    "Блюдо: <название>\n"
    "Порция: <оценка>\n"
    "Калории: ~N ккал\n"
    "Белки: X г, Жиры: Y г, Углеводы: Z г\n"
    "Затем одной строкой — полезный комментарий.\n"
    "Если на фото не еда, напиши ровно: На фото не еда."
)


async def gemini_calories(image_bytes: bytes) -> str:
    import base64
    key = os.environ.get("GEMINI_API_KEY")
    url = (
        "https://generativelanguage.googleapis.com/v1beta/models/"
        "gemini-2.0-flash:generateContent?key=" + key
    )
    payload = {
        "contents": [{
            "parts": [
                {"text": CALORIE_PROMPT},
                {"inline_data": {"mime_type": "image/jpeg", "data": base64.b64encode(image_bytes).decode()}},
            ]
        }]
    }
    async with httpx.AsyncClient(timeout=60) as client:
        resp = await client.post(url, json=payload)
        resp.raise_for_status()
        data = resp.json()
    return data["candidates"][0]["content"]["parts"][0]["text"].strip()


async def handle_calories_photo(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    context.user_data.pop("mode", None)
    await update.message.reply_text("Анализирую фото, это займёт пару секунд…")
    photo = update.message.photo[-1]
    f = await photo.get_file()
    buf = io.BytesIO()
    await f.download_to_memory(buf)
    try:
        answer = await gemini_calories(buf.getvalue())
    except Exception:
        logger.exception("Gemini request failed")
        answer = None
    if answer is None:
        await update.message.reply_text(
            "Сервис анализа недоступен. Попробуйте позже.", reply_markup=back_kb
        )
        return
    if "не еда" in answer.lower():
        await update.message.reply_text(
            "На этом фото я не нашёл еды. Пришлите фото блюда.",
            reply_markup=back_kb,
        )
        return
    await update.message.reply_text(answer, reply_markup=back_kb)


async def gemini_chat(text: str) -> str:
    key = os.environ.get("GEMINI_API_KEY")
    url = (
        "https://generativelanguage.googleapis.com/v1beta/models/"
        "gemini-2.0-flash:generateContent?key=" + key
    )
    prompt = (
        "Ты — дружелюбный и полезный помощник в Telegram. Отвечай на русском, "
        "коротко и по делу (1-6 предложений, списки где уместно). "
        "Если просят код — дай код. Никогда не обсуждай темы 18+, "
        "азартные игры и всё незаконное — вежливо откажись."
    )
    payload = {
        "contents": [{
            "parts": [{"text": prompt + "\n\nВопрос пользователя: " + text}]
        }]
    }
    async with httpx.AsyncClient(timeout=60) as client:
        resp = await client.post(url, json=payload)
        resp.raise_for_status()
        data = resp.json()
    return data["candidates"][0]["content"]["parts"][0]["text"].strip()


async def handle_ai_text(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    user = get_user(update.effective_user.id)
    limit = ai_limit(user)
    used = ai_used_today(update.effective_user.id)
    if used >= limit:
        await update.message.reply_text(
            f"<b>Дневной лимит ИИ исчерпан ({used}/{limit}).</b>\n"
            f"Лимит обновится завтра, либо оформи премиум — там {PREMIUM_AI_LIMIT} запросов в день.",
            parse_mode=ParseMode.HTML,
            reply_markup=premium_kb,
        )
        return
    await context.bot.send_chat_action(update.effective_chat.id, "typing")
    try:
        answer = await gemini_chat(update.message.text[:4000])
        ai_count_request(update.effective_user.id)
    except Exception:
        logger.exception("Gemini chat failed")
        answer = None
    if answer is None:
        await update.message.reply_text(
            "ИИ временно недоступен. Попробуй ещё раз через минуту.",
            reply_markup=back_kb,
        )
        return
    left = limit - ai_used_today(update.effective_user.id)
    tail = f"\n\n<i>Осталось запросов сегодня: {left}</i>" if left <= 3 else ""
    await update.message.reply_text(answer + tail, parse_mode=ParseMode.HTML, reply_markup=back_kb)


async def handle_tiktok(update: Update, context: ContextTypes.DEFAULT_TYPE, url: str) -> None:
    msg = await update.message.reply_text("Скачиваю видео, секунд 10…")
    try:
        async with httpx.AsyncClient(timeout=60, follow_redirects=True) as client:
            r = await client.get(
                "https://www.tikwm.com/api/",
                params={"url": url, "hd": "1"},
            )
            r.raise_for_status()
            data = r.json()
            if data.get("code") != 0 or not data.get("data"):
                raise RuntimeError(data.get("msg") or "сервис не ответил")
            play = data["data"].get("hdplay") or data["data"].get("play")
            if play:
                play = play if play.startswith("http") else "https://www.tikwm.com" + play
            if not play:
                raise RuntimeError("видео не найдено")
            vr = await client.get(play)
            vr.raise_for_status()
            video_bytes = vr.content
        if len(video_bytes) > 48 * 1024 * 1024:
            await msg.edit_text(
                "Видео слишком большое для отправки (больше 48 МБ). Попробуй обычное качество."
            )
            return
        buf = io.BytesIO(video_bytes)
        buf.name = "video.mp4"
        caption = "🎬 Готово! Видео без водяного знака — жми ▶️ и сохраняй."
        await msg.delete()
        await update.message.reply_video(video=buf, caption=caption)
    except Exception as e:
        logger.warning("TikTok download failed: %s", e)
        try:
            await msg.edit_text(
                "Не получилось скачать. Проверь ссылку — она должна вести на видео в TikTok."
            )
        except Exception:
            pass


async def handle_photo(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    if context.user_data.get("mode") == "calories":
        await handle_calories_photo(update, context)
        return
    await update.message.reply_text("Обрабатываю фото, секунду…")
    photo = update.message.photo[-1]
    f = await photo.get_file()
    buf = io.BytesIO()
    await f.download_to_memory(buf)
    text = ocr_bytes(buf.getvalue())
    if not text:
        await update.message.reply_text(
            "Модуль распознавания недоступен на этом сервере. "
            "Для фото-решения разверните бота через Docker (см. README).",
        )
        return
    results = solve_expressions(text)
    if results:
        lines = [f"{i}. <code>{_html.escape(e)}</code> = <b>{v}</b>"
                 for i, (e, v) in enumerate(results, 1)]
        reply = "<b>Ответы:</b>\n" + "\n".join(lines)
    else:
        snippet = _html.escape(text.strip()[:300]) or "(пусто)"
        reply = (
            "Не нашёл решаемых примеров на фото.\n"
            "Лучше всего распознаётся печатный текст с примерами вида <code>12 + 34</code>.\n\n"
            f"<b>Распознанный текст:</b>\n<code>{snippet}</code>"
        )
    await update.message.reply_text(reply, parse_mode=ParseMode.HTML, reply_markup=back_kb)


async def smart_text(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    text = update.message.text.strip()
    lowered = text.lower()
    if context.user_data.get("mode") == "ai":
        await handle_ai_text(update, context)
        return
    m = TIKTOK_RE.search(text)
    if m:
        await handle_tiktok(update, context, m.group(0))
        return
    has_digit = any(c.isdigit() for c in lowered)
    math_ops = any(op in lowered for op in "+-*/^")
    if has_digit and math_ops and not any(ch.isalpha() for ch in lowered.replace("^", "")):
        context.user_data["mode"] = "calc"
        await calc_text(update, context)
        return
    words = lowered.replace(" в ", " ").replace(" to ", " ").split()
    if len(words) == 2 and has_digit:
        try:
            result = await parse_convert(text)
        except Exception:
            result = None
        if result:
            await update.message.reply_text(result, parse_mode=ParseMode.HTML, reply_markup=back_kb)
            return
    if os.environ.get("GEMINI_API_KEY"):
        await handle_ai_text(update, context)
        return
    await update.message.reply_text(
        "Команда не распознана. Откройте меню: /start",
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
        f"Пользователей: {users}\nПремиум: {premium}\nНапоминаний: {rems}"
    )


async def reminders_command(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    await update.effective_message.reply_text("Раздел напоминаний:", reply_markup=rem_kb)


async def premium_command(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    user = get_user(update.effective_user.id)
    if is_premium(user):
        await update.effective_message.reply_text(
            f"Премиум активен до {user['premium_until'][:10]}.",
            reply_markup=main_kb,
        )
        return
    await update.effective_message.reply_text(
        f"<b>Премиум — {PREMIUM_PRICE_STARS} Stars за 30 дней</b>\n\n"
        f"— до {PREMIUM_REMINDER_LIMIT} напоминаний вместо {FREE_REMINDER_LIMIT}\n"
        f"— до {PREMIUM_AI_LIMIT} запросов к ИИ в день вместо {FREE_AI_LIMIT}\n\n"
        "Оплата через Telegram Stars.",
        parse_mode=ParseMode.HTML,
        reply_markup=premium_kb,
    )


async def make_password(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    query = update.callback_query
    await query.answer()
    length = int(query.data.split(":", 1)[1])
    alphabet = string.ascii_letters + string.digits + "!@#$%^&*"
    password = "".join(random.SystemRandom().choice(alphabet) for _ in range(length))
    await query.message.reply_text(
        f"<code>{password}</code>\n\nНажмите на пароль, чтобы скопировать. Не передавайте его третьим лицам.",
        parse_mode=ParseMode.HTML,
        reply_markup=password_kb,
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
            await context.bot.send_message(r["user_id"], f"Напоминание: {r['text']}")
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
    app.add_handler(CallbackQueryHandler(tools_router, pattern=r"^tools:(rem|rates|weather|calc|qr|pass|photo|calories|video|ai|premium)$"))
    app.add_handler(CallbackQueryHandler(make_password, pattern=r"^pass:\d+$"))
    app.add_handler(CallbackQueryHandler(delete_reminder, pattern=r"^del:\d+$"))
    app.add_handler(PreCheckoutQueryHandler(precheckout))
    app.add_handler(rem_conv)
    app.add_handler(MessageHandler(filters.TEXT & ~filters.COMMAND, smart_text))
    app.add_handler(MessageHandler(filters.PHOTO, handle_photo))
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


if __name__ == "__main__":
    main()
