import os
import io
import json
import logging
import random
import sqlite3
import string
from datetime import datetime, timedelta, timezone

import httpx
import qrcode
from PIL import Image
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
PREMIUM_PRICE_STARS = 25
FREE_REMINDER_LIMIT = 5
PREMIUM_REMINDER_LIMIT = 50
DEFAULT_TZ = 3

MAIN_TEXT = (
    "👋 <b>Мультибот</b> — полезные инструменты в одном боте.\n\n"
    "🕐 Напоминания — не забуду ничего\n"
    "💱 Курсы валют — актуальные каждый день\n"
    "🔳 QR-коды — из любого текста или ссылки\n"
    "🔑 Надёжные пароли — в один клик\n\n"
    "⭐ Премиум — больше напоминаний и приоритет.\n\n"
    "Выберите инструмент 👇"
)

main_kb = InlineKeyboardMarkup(
    [
        [InlineKeyboardButton("🕐 Напоминания", callback_data="tools:rem")],
        [InlineKeyboardButton("💱 Курсы валют", callback_data="tools:rates")],
        [InlineKeyboardButton("🔳 QR-код", callback_data="tools:qr")],
        [InlineKeyboardButton("🔑 Пароль", callback_data="tools:pass")],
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


def db() -> sqlite3.Connection:
    conn = sqlite3.connect(DB_PATH)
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


async def start(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    u = update.effective_user
    get_user(u.id, u.username or "")
    await update.effective_message.reply_text(
        MAIN_TEXT, parse_mode=ParseMode.HTML, reply_markup=main_kb
    )


async def menu(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    query = update.callback_query
    await query.answer()
    await query.edit_message_text(
        MAIN_TEXT, parse_mode=ParseMode.HTML, reply_markup=main_kb
    )


REM_TIME = 0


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
            f"Чтобы добавить напоминание, нажмите кнопку ниже и отправьте "
            f"сообщение в формате:\n"
            f"<code>09:30 Позвонить маме</code>",
            parse_mode=ParseMode.HTML,
            reply_markup=rem_kb,
        )
    elif action == "rates":
        await query.edit_message_text("Загружаю курсы…")
        text = await fetch_rates()
        await query.edit_message_text(text, parse_mode=ParseMode.HTML, reply_markup=back_kb)
    elif action == "qr":
        await query.edit_message_text(
            "🔳 <b>QR-код</b>\n\nОтправьте текст или ссылку — верну QR-код картинкой.",
            parse_mode=ParseMode.HTML,
            reply_markup=back_kb,
        )
        context.user_data["mode"] = "qr"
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
    elif action == "buy":
        await query.message.reply_invoice(
            title="Премиум на 30 дней",
            description=f"До {PREMIUM_REMINDER_LIMIT} напоминаний",
            payload="premium_30d",
            provider_token="",
            currency="XTR",
            prices=[LabeledPrice("Премиум", PREMIUM_PRICE_STARS)],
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
    await update.effective_message.reply_text(
        f"⭐ Спасибо! Премиум активен до {until[:10]}.\n"
        f"Лимит напоминаний: {PREMIUM_REMINDER_LIMIT}",
        reply_markup=main_kb,
    )


rates_cache: dict[str, tuple[str, dict]] = {}


async def fetch_rates() -> str:
    today = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    if rates_cache.get("date", ("",))[0] == today:
        data = rates_cache["date"][1]
    else:
        async with httpx.AsyncClient(timeout=15) as client:
            resp = await client.get("https://www.cbr-xml-daily.ru/daily_json.js")
            resp.raise_for_status()
            data = resp.json()
        rates_cache["date"] = (today, data)

    rub = lambda v: f"{v['Value'] / v['Nominal']:,.2f}".replace(",", " ")
    lines = [
        "💱 <b>Курсы валют ЦБ РФ</b>\n",
        f"🇺🇸 USD — {rub(data['Valute']['USD'])} ₽",
        f"🇪🇺 EUR — {rub(data['Valute']['EUR'])} ₽",
        f"🇨🇳 CNY — {rub(data['Valute']['CNY'])} ₽",
        f"🇬🇧 GBP — {rub(data['Valute']['GBP'])} ₽\n",
        f"📅 На {data['Date'][:10]}",
    ]
    return "\n".join(lines)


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


async def cancel_rem(update: Update, context: ContextTypes.DEFAULT_TYPE) -> int:
    query = update.callback_query
    await query.answer()
    user = get_user(query.from_user.id)
    with db() as conn:
        rows = conn.execute(
            "SELECT id, at_utc, text FROM reminders WHERE user_id = ? ORDER BY at_utc",
            (query.from_user.id,),
        ).fetchall()
    if not rows:
        await query.edit_message_text(
            "Напоминаний нет.", reply_markup=rem_kb
        )
        return ConversationHandler.END
    tz = user["tz"]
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
    await cancel_rem(update, context)


async def set_tz(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    query = update.callback_query
    await query.answer()
    args = context.args if context.args else []
    await query.message.reply_text(
        "Отправьте смещение вашего времени от UTC числом.\n"
        "Примеры: <code>/tz 3</code> — Москва, <code>/tz 5</code> — Екатеринбург, "
        "<code>/tz 0</code> — Лондон.",
        parse_mode=ParseMode.HTML,
    )


async def tz_command(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    if not context.args or not context.args[0].lstrip("+-").isdigit():
        await update.message.reply_text("Формат: /tz 3 (смещение от UTC)")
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
            "DELETE FROM reminders WHERE id IN (%s)"
            % ",".join("?" * len(rows)),
            [r["id"] for r in rows],
        )
    for r in rows:
        try:
            await context.bot.send_message(
                r["user_id"], f"🔔 Напоминание: {r['text']}"
            )
        except Exception:
            logger.warning("Could not deliver reminder %s", r["id"])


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


def main() -> None:
    init_db()
    app = Application.builder().token(BOT_TOKEN).build()

    rem_conv = ConversationHandler(
        entry_points=[
            CallbackQueryHandler(new_reminder, pattern=r"^rem:new$"),
            CallbackQueryHandler(cancel_rem, pattern=r"^rem:list$"),
        ],
        states={REM_TIME: [MessageHandler(filters.TEXT & ~filters.COMMAND, save_reminder)]},
        fallbacks=[CommandHandler("start", start)],
        per_message=False,
    )

    app.add_handler(CommandHandler("start", start))
    app.add_handler(CommandHandler("tz", tz_command))
    app.add_handler(CommandHandler("stats", stats))
    app.add_handler(CallbackQueryHandler(menu, pattern=r"^tools:menu$"))
    app.add_handler(CallbackQueryHandler(tools_router, pattern=r"^tools:(rem|rates|qr|pass|premium)$"))
    app.add_handler(CallbackQueryHandler(make_password, pattern=r"^pass:\d+$"))
    app.add_handler(CallbackQueryHandler(delete_reminder, pattern=r"^del:\d+$"))
    app.add_handler(CallbackQueryHandler(tools_router, pattern=r"^premium:buy$"))
    app.add_handler(rem_conv)
    app.add_handler(MessageHandler(filters.TEXT & ~filters.COMMAND, qr_text))
    app.add_handler(PreCheckoutQueryHandler(precheckout))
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
