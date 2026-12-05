import os
import io
import re
import shutil
import logging
import sqlite3
import subprocess
import tempfile
import asyncio
from datetime import datetime, timedelta, timezone
from pathlib import Path

from telegram import Update, InlineKeyboardButton, InlineKeyboardMarkup, LabeledPrice
from telegram.constants import ParseMode, ChatAction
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
DB_PATH = os.environ.get("DB_PATH", "clipper.db")
PREMIUM_PRICE_STARS = 50
FREE_CLIP_SECONDS = 90
PREMIUM_CLIP_SECONDS = 600
MAX_OUTPUT_BYTES = 45 * 1024 * 1024

FFMPEG = shutil.which("ffmpeg")


def ffmpeg_bin() -> str:
    global FFMPEG
    if FFMPEG:
        return FFMPEG
    import imageio_ffmpeg
    FFMPEG = imageio_ffmpeg.get_ffmpeg_exe()
    return FFMPEG


MAIN_TEXT = (
    "<b>КлипМейкер</b> — нарезка видео и стримов в Telegram.\n\n"
    "🎬 <b>Своё видео</b> — пришлите видео, затем укажите отрезок\n"
    "🔗 <b>Ссылка</b> — <code>/clip https://… 00:30 00:50</code> нарежет с VOD/стрима\n\n"
    f"Бесплатно: клипы до {FREE_CLIP_SECONDS} сек. "
    f"⭐ Премиум: до {PREMIUM_CLIP_SECONDS} сек за {PREMIUM_PRICE_STARS} Stars / 30 дней.\n\n"
    "Пришлите видео или используйте /clip."
)

main_kb = InlineKeyboardMarkup(
    [
        [InlineKeyboardButton("Как нарезать", callback_data="help")],
        [InlineKeyboardButton("⭐ Премиум", callback_data="premium")],
    ]
)

premium_kb = InlineKeyboardMarkup(
    [
        [InlineKeyboardButton(
            f"Оплатить {PREMIUM_PRICE_STARS} Stars — 30 дней",
            callback_data="premium:buy")],
        [InlineKeyboardButton("В меню", callback_data="menu")],
    ]
)

AWAIT_RANGE = 0
AWAIT_MODE = 1

VF_NORMAL = "[0:v]scale=trunc(iw/2)*2:trunc(ih/2)*2,format=yuv420p[v]"
VF_VERTICAL = (
    "[0:v]split=2[bg][fg];"
    "[bg]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,boxblur=20:5[bg];"
    "[fg]scale=1080:-2[fg];"
    "[bg][fg]overlay=(W-w)/2:(H-h)/2,format=yuv420p[v]"
)
VF_WEBCAM = (
    "[0:v]split=3[bg][top][bot];"
    "[bg]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,boxblur=20:5[bg];"
    "[top]crop=iw:ih/4:0:0,scale=1080:-2[topc];"
    "[bot]crop=iw:ih*3/4:0:ih/4,scale=1080:-2[botc];"
    "[topc][botc]vstack=inputs=2[stack];"
    "[bg][stack]overlay=(W-w)/2:(H-h)/2,format=yuv420p[v]"
)
FILTERS = {"normal": VF_NORMAL, "vertical": VF_VERTICAL, "webcam": VF_WEBCAM}

mode_kb = InlineKeyboardMarkup(
    [
        [InlineKeyboardButton("▶️ Обычное (как есть)", callback_data="mode:normal")],
        [InlineKeyboardButton("📱 Вертикальное 9:16", callback_data="mode:vertical")],
        [InlineKeyboardButton("🎥 Вебка сверху + экран снизу", callback_data="mode:webcam")],
    ]
)


def db() -> sqlite3.Connection:
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL")
    return conn


def init_db() -> None:
    with db() as conn:
        conn.execute(
            "CREATE TABLE IF NOT EXISTS users ("
            "user_id INTEGER PRIMARY KEY, username TEXT, premium_until TEXT)"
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


def clip_limit(user: sqlite3.Row) -> int:
    return PREMIUM_CLIP_SECONDS if is_premium(user) else FREE_CLIP_SECONDS


def parse_time(s: str) -> int:
    s = s.strip()
    if not re.fullmatch(r"\d{1,2}(:\d{1,2}){0,2}", s):
        raise ValueError(f"bad time: {s!r}")
    parts = [int(p) for p in s.split(":")]
    while len(parts) < 3:
        parts.insert(0, 0)
    h, m, sec = parts
    if h > 23 or m > 59 or sec > 59:
        raise ValueError("time out of range")
    return h * 3600 + m * 60 + sec


def fmt_time(seconds: int) -> str:
    h, rem = divmod(seconds, 3600)
    m, s = divmod(rem, 60)
    return f"{h:d}:{m:02d}:{s:02d}" if h else f"{m:d}:{s:02d}"


def parse_range(text: str) -> tuple[int, int]:
    norm = text.strip().lower().replace("—", "-").replace("–", "-")
    norm = re.sub(r"^(от|с)\s+", "", norm)
    norm = re.sub(r"\s+(до|по)\s+", "-", norm)
    norm = norm.replace("до", "-")
    parts = [p.strip() for p in re.split(r"[\s\-]+", norm) if p.strip()]
    if len(parts) != 2:
        raise ValueError("expected start and end")
    start, end = parse_time(parts[0]), parse_time(parts[1])
    if start >= end:
        raise ValueError("start >= end")
    return start, end


def probe_duration(path: str) -> float:
    proc = subprocess.run(
        [ffmpeg_bin(), "-i", path], capture_output=True, text=True, timeout=60
    )
    match = re.search(r"Duration:\s*(\d+):(\d+):(\d+\.?\d*)", proc.stderr)
    if not match:
        raise ValueError("no duration")
    h, m, s = match.groups()
    return int(h) * 3600 + int(m) * 60 + float(s)


def cut_video(src: str, dst: str, start: int, end: int, mode: str = "normal") -> None:
    subprocess.run(
        [
            ffmpeg_bin(), "-y", "-ss", str(start), "-to", str(end),
            "-i", src,
            "-filter_complex", FILTERS[mode],
            "-map", "[v]", "-map", "0:a?",
            "-c:v", "libx264", "-preset", "veryfast",
            "-c:a", "aac", "-movflags", "+faststart", dst,
        ],
        capture_output=True, timeout=600, check=True,
    )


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


async def help_text(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    query = update.callback_query
    await query.answer()
    await query.edit_message_text(
        "<b>Как нарезать</b>\n\n"
        "1. Пришлите видеофайл (до 20 МБ) прямо в чат\n"
        "2. Бот спросит отрезок — ответьте в формате:\n"
        "   <code>00:30 00:50</code> или <code>0:30-0:50</code>\n"
        "3. Получите готовый клип\n\n"
        "<b>Ссылки на видео/стримы:</b>\n"
        "<code>/clip https://… 1:10 1:30</code>\n"
        "<code>/clip https://… 1:10 1:30 9:16</code> — вертикальный клип\n"
        "<code>/clip https://… 1:10 1:30 вебка</code> — вебка сверху, экран снизу\n\n"
        "<b>Монтаж:</b> после отправки видео и отрезка выбери формат:\n"
        "обычный, 9:16 с размытым фоном или вебка сверху.\n\n"
        f"Лимит: {FREE_CLIP_SECONDS} сек (премиум — {PREMIUM_CLIP_SECONDS} сек). "
        "Нарезайте только тот контент, на который у вас есть права.",
        parse_mode=ParseMode.HTML,
        reply_markup=main_kb,
    )


async def received_video(update: Update, context: ContextTypes.DEFAULT_TYPE) -> int:
    msg = update.message
    media = msg.video or msg.video_note or (msg.document if msg.document and msg.document.mime_type and msg.document.mime_type.startswith("video/") else None)
    if media is None:
        await msg.reply_text("Пришлите видеофайл.")
        return ConversationHandler.END
    user = get_user(update.effective_user.id)
    context.user_data["media_file_id"] = media.file_id
    context.user_data["media_name"] = getattr(media, "file_name", None) or "video.mp4"
    limit = clip_limit(user)
    await msg.reply_text(
        f"Видео получено. Какой отрезок вырезать (максимум {limit} сек)?\n"
        f"Формат: <code>00:30 00:50</code>",
        parse_mode=ParseMode.HTML,
    )
    return AWAIT_RANGE


async def do_cut_from_upload(update: Update, context: ContextTypes.DEFAULT_TYPE) -> int:
    user = get_user(update.effective_user.id)
    limit = clip_limit(user)
    try:
        start, end = parse_range(update.message.text)
    except ValueError:
        await update.message.reply_text(
            f"Не понял отрезок. Формат: <code>00:30 00:50</code>",
            parse_mode=ParseMode.HTML,
        )
        return AWAIT_RANGE
    if end - start > limit:
        await update.message.reply_text(
            f"Отрезок длиннее лимита ({limit} сек). Оформите премиум или сократите отрезок.",
            reply_markup=main_kb,
        )
        return ConversationHandler.END
    context.user_data["start"] = start
    context.user_data["end"] = end
    await update.message.reply_text(
        "Какой формат клипа сделать?", reply_markup=mode_kb
    )
    return AWAIT_MODE


async def process_cut(update: Update, context: ContextTypes.DEFAULT_TYPE, mode: str) -> None:
    chat = update.effective_chat
    msg = update.effective_message
    start = context.user_data["start"]
    end = context.user_data["end"]
    await context.bot.send_chat_action(chat.id, ChatAction.UPLOAD_VIDEO)
    tmp = Path(tempfile.mkdtemp())
    try:
        src = tmp / "input.mp4"
        tg_file = await context.bot.get_file(context.user_data["media_file_id"])
        await tg_file.download_to_drive(str(src))
        duration = await asyncio.to_thread(probe_duration, str(src))
        end = min(end, int(duration)) if duration else end
        if start >= end:
            await msg.reply_text("Отрезок за пределами длины видео.")
            return
        dst = tmp / "clip.mp4"
        await asyncio.to_thread(cut_video, str(src), str(dst), start, end, mode)
        size = dst.stat().st_size
        if size > MAX_OUTPUT_BYTES:
            await msg.reply_text(
                "Клип получился больше 45 МБ. Сократите отрезок.",
                reply_markup=main_kb,
            )
            return
        with open(dst, "rb") as f:
            await msg.reply_video(
                video=f,
                caption=f"Клип {fmt_time(start)}–{fmt_time(end)} ({end - start} сек)",
                reply_markup=main_kb,
            )
        if ADMIN_CHAT_ID:
            try:
                u = update.effective_user
                await context.bot.send_message(
                    ADMIN_CHAT_ID,
                    f"🎬 Нарезка: @{u.username or u.id} — {end - start} сек ({mode})",
                )
            except Exception:
                pass
    except Exception:
        logger.exception("cut failed")
        await msg.reply_text(
            "Не удалось обработать видео. Проверьте формат (лучше всего MP4).",
            reply_markup=main_kb,
        )
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


async def pick_mode(update: Update, context: ContextTypes.DEFAULT_TYPE) -> int:
    query = update.callback_query
    await query.answer()
    mode = query.data.split(":", 1)[1]
    if mode not in FILTERS:
        return ConversationHandler.END
    await process_cut(update, context, mode)
    return ConversationHandler.END


async def cancel(update: Update, context: ContextTypes.DEFAULT_TYPE) -> int:
    await update.effective_message.reply_text("Отменено.", reply_markup=main_kb)
    return ConversationHandler.END


async def clip_command(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    args = context.args or []
    if len(args) < 3:
        await update.effective_message.reply_text(
            "Формат: <code>/clip &lt;ссылка&gt; &lt;начало&gt; &lt;конец&gt;</code>\n"
            "Пример: <code>/clip https://… 1:10 1:30</code>",
            parse_mode=ParseMode.HTML,
        )
        return
    url, start_s, end_s = args[0], args[1], args[2]
    mode = "normal"
    extra = " ".join(args[3:]).lower()
    if "9:16" in extra or "вертик" in extra or "vert" in extra:
        mode = "vertical"
    elif "вебк" in extra or "web" in extra or "cam" in extra:
        mode = "webcam"
    if not url.startswith(("http://", "https://")):
        await update.effective_message.reply_text("Нужна ссылка http(s)://…")
        return
    user = get_user(update.effective_user.id)
    limit = clip_limit(user)
    try:
        start, end = parse_time(start_s), parse_time(end_s)
    except ValueError:
        await update.effective_message.reply_text("Не понял время. Пример: <code>1:10 1:30</code>", parse_mode=ParseMode.HTML)
        return
    if end - start > limit:
        await update.effective_message.reply_text(
            f"Отрезок длиннее лимита ({limit} сек).", reply_markup=main_kb
        )
        return

    await context.bot.send_chat_action(update.effective_chat.id, ChatAction.UPLOAD_VIDEO)
    mode_note = {"vertical": " (9:16)", "webcam": " (вебка сверху)"}.get(mode, "")
    await update.effective_message.reply_text(
        f"Скачиваю фрагмент, это может занять пару минут…{mode_note}"
    )
    tmp = Path(tempfile.mkdtemp())
    try:
        dst = tmp / "clip.mp4"
        section = f"*{start}-{end}"
        cmd = [
            "yt-dlp",
            "--ffmpeg-location", ffmpeg_bin(),
            "-f", "bv*[height<=720]+ba/b[height<=720]/b",
            "--download-sections", section,
            "--force-keyframes-at-cuts",
            "-o", str(dst),
            "--no-playlist",
            "--socket-timeout", "20",
            "--retries", "2",
            url,
        ]
        proc = await asyncio.create_subprocess_exec(
            *cmd, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE
        )
        try:
            _, stderr = await asyncio.wait_for(proc.communicate(), timeout=900)
        except asyncio.TimeoutError:
            proc.kill()
            raise RuntimeError("download timeout")
        if proc.returncode != 0 or not dst.exists():
            err = (stderr or b"").decode(errors="ignore")[-300:]
            logger.warning("yt-dlp failed: %s", err)
            await update.effective_message.reply_text(
                "Не удалось скачать видео по ссылке. Поддерживаются не все сайты; "
                "попробуйте другое видео или пришлите файл напрямую.",
                reply_markup=main_kb,
            )
            return
        size = dst.stat().st_size
        if mode != "normal":
            await asyncio.to_thread(
                cut_video, str(dst), str(tmp / "fmt.mp4"), 0, 10 ** 9, mode
            )
            tmp.joinpath("fmt.mp4").replace(dst)
            size = dst.stat().st_size
        if size > MAX_OUTPUT_BYTES:
            await update.effective_message.reply_text(
                "Клип больше 45 МБ — сократите отрезок.", reply_markup=main_kb
            )
            return
        with open(dst, "rb") as f:
            await update.effective_message.reply_video(
                video=f,
                caption=f"Клип {fmt_time(start)}–{fmt_time(end)} ({end - start} сек)",
                reply_markup=main_kb,
            )
    except Exception:
        logger.exception("clip from url failed")
        await update.effective_message.reply_text(
            "Ошибка при обработке ссылки. Попробуйте позже.", reply_markup=main_kb
        )
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


async def premium(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    query = update.callback_query
    await query.answer()
    user = get_user(query.from_user.id)
    if is_premium(user):
        await query.edit_message_text(
            f"Премиум активен до {user['premium_until'][:10]}.",
            reply_markup=main_kb,
        )
        return
    await query.edit_message_text(
        f"<b>Премиум — {PREMIUM_PRICE_STARS} Stars / 30 дней</b>\n\n"
        f"— клипы до {PREMIUM_CLIP_SECONDS} сек (вместо {FREE_CLIP_SECONDS})\n"
        f"— поддержка проекта\n\nОплата через Telegram Stars.",
        parse_mode=ParseMode.HTML,
        reply_markup=premium_kb,
    )


async def buy_premium(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    await query_buy(update, context)


async def query_buy(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    await update.callback_query.answer()
    await update.callback_query.message.reply_invoice(
        title="Премиум на 30 дней",
        description=f"Клипы до {PREMIUM_CLIP_SECONDS} секунд",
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
        f"Премиум активирован до {until[:10]}. Лимит клипов: {PREMIUM_CLIP_SECONDS} сек.",
        reply_markup=main_kb,
    )


def main() -> None:
    init_db()
    app = Application.builder().token(BOT_TOKEN).build()

    upload_conv = ConversationHandler(
        entry_points=[MessageHandler(
            filters.VIDEO | filters.VIDEO_NOTE | filters.Document.VIDEO,
            received_video,
        )],
        states={
            AWAIT_RANGE: [MessageHandler(filters.TEXT & ~filters.COMMAND, do_cut_from_upload)],
            AWAIT_MODE: [CallbackQueryHandler(pick_mode, pattern=r"^mode:(normal|vertical|webcam)$")],
        },
        fallbacks=[CommandHandler("start", start)],
        per_message=False,
    )

    app.add_handler(CommandHandler("start", start))
    app.add_handler(CommandHandler("clip", clip_command))
    app.add_handler(CallbackQueryHandler(menu, pattern=r"^menu$"))
    app.add_handler(CallbackQueryHandler(help_text, pattern=r"^help$"))
    app.add_handler(CallbackQueryHandler(premium, pattern=r"^premium$"))
    app.add_handler(CallbackQueryHandler(buy_premium, pattern=r"^premium:buy$"))
    app.add_handler(PreCheckoutQueryHandler(precheckout))
    app.add_handler(upload_conv)
    app.add_handler(MessageHandler(filters.SUCCESSFUL_PAYMENT, successful_payment))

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
