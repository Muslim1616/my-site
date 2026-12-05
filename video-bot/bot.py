import os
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

MODE_LABELS = {
    "vertical": "📱 Вертикальный 9:16",
    "webcam": "🎥 Вебка сверху",
    "normal": "▶️ Без изменений",
}


def menu_kb() -> InlineKeyboardMarkup:
    return InlineKeyboardMarkup(
        [
            [InlineKeyboardButton("🎬 Нарезать клип", callback_data="flow:cut")],
            [InlineKeyboardButton("✨ Монтаж целого видео", callback_data="flow:montage")],
            [InlineKeyboardButton("🔗 Клип по ссылке", callback_data="flow:url")],
            [InlineKeyboardButton("⭐ Премиум", callback_data="premium")],
            [InlineKeyboardButton("❓ Как пользоваться", callback_data="help")],
        ]
    )


cut_mode_kb = InlineKeyboardMarkup(
    [
        [InlineKeyboardButton("📱 Вертикальный (9:16, для TikTok)", callback_data="cmode:vertical")],
        [InlineKeyboardButton("🎥 Вебка сверху + игра снизу", callback_data="cmode:webcam")],
        [InlineKeyboardButton("▶️ Как есть (просто нарезать)", callback_data="cmode:normal")],
    ]
)

mont_mode_kb = InlineKeyboardMarkup(
    [
        [InlineKeyboardButton("📱 Сделать вертикальным (9:16)", callback_data="mmode:vertical")],
        [InlineKeyboardButton("🎥 Вебка сверху + экран снизу", callback_data="mmode:webcam")],
        [InlineKeyboardButton("🔧 Починить картинку (если серое)", callback_data="mmode:normal")],
    ]
)

WAIT_START, WAIT_END, WAIT_CUT_MODE, WAIT_MONT_MODE = 0, 1, 2, 3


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


def parse_user_time(s: str) -> int:
    s = s.strip().lower().replace("секунд", "").replace("сек", "").replace("с", "")
    s = s.strip().replace(" ", "")
    if re.fullmatch(r"\d{1,4}", s):
        return int(s)
    if re.fullmatch(r"\d{1,2}:\d{1,2}(:\d{1,2})?", s):
        parts = [int(p) for p in s.split(":")]
        while len(parts) < 3:
            parts.insert(0, 0)
        h, m, sec = parts
        return h * 3600 + m * 60 + sec
    raise ValueError(f"bad time: {s!r}")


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
    context.user_data.pop("flow", None)
    await update.effective_message.reply_text(
        "🎬 <b>КлипМейкер</b>\n\n"
        "Выбери, что сделать — или просто пришли видео, и я помогу по шагам.",
        parse_mode=ParseMode.HTML,
        reply_markup=menu_kb(),
    )


async def menu(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    query = update.callback_query
    await query.answer()
    await query.edit_message_text(
        "🎬 <b>КлипМейкер</b>\n\n"
        "Выбери, что сделать — или просто пришли видео, и я помогу по шагам.",
        parse_mode=ParseMode.HTML,
        reply_markup=menu_kb(),
    )


async def choose_flow(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    query = update.callback_query
    await query.answer()
    flow = query.data.split(":", 1)[1]
    context.user_data["flow"] = flow
    if flow == "cut":
        await query.edit_message_text(
            "🎬 <b>Нарезка клипа</b>\n\n"
            "1️⃣ Пришли видеофайл (до 20 МБ)\n"
            "2️⃣ Я спрошу: с какой и по какую секунду — просто напиши числа\n"
            "3️⃣ Выбери формат кнопкой\n\n"
            "Пришли видео 👇",
            parse_mode=ParseMode.HTML,
        )
    elif flow == "montage":
        await query.edit_message_text(
            "✨ <b>Монтаж целого видео</b>\n\n"
            "Нарезать не нужно — пришли видео целиком, и я:\n"
            "📱 сделаю его вертикальным (9:16) для TikTok\n"
            "🎥 или сделаю вебку сверху, экран снизу\n"
            "🔧 или починю серую картинку\n\n"
            "Пришли видео 👇",
            parse_mode=ParseMode.HTML,
        )
    elif flow == "url":
        await query.edit_message_text(
            "🔗 <b>Клип по ссылке</b>\n\n"
            "Отправь команду:\n"
            "<code>/clip https://… 1:10 1:30</code>\n\n"
            "Добавь в конец <code>9:16</code> — вертикальный клип,\n"
            "<code>вебка</code> — вебка сверху.",
            parse_mode=ParseMode.HTML,
        )


async def help_screen(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    query = update.callback_query
    await query.answer()
    await query.edit_message_text(
        "❓ <b>Как пользоваться</b>\n\n"
        "<b>Нарезка:</b> «Нарезать клип» → пришли видео → напиши, с какой секунды "
        "начать (например <code>30</code>) → до какой (например <code>50</code>) → "
        "выбери формат кнопкой.\n\n"
        "<b>Монтаж:</b> «Монтаж целого видео» → пришли видео → выбери, что сделать.\n\n"
        "<b>По ссылке:</b> <code>/clip https://… 1:10 1:30</code>\n\n"
        "<b>Форматы:</b>\n"
        "📱 9:16 — видео в центре, размытый фон (TikTok/Shorts)\n"
        "🎥 Вебка сверху — для записей стримов, где вебка вверху\n"
        "🔧 Починить — если картинка была серой\n\n"
        f"Лимит: {FREE_CLIP_SECONDS} сек (премиум — {PREMIUM_CLIP_SECONDS} сек). "
        "Нарезайте только контент, на который у вас есть права.",
        parse_mode=ParseMode.HTML,
        reply_markup=menu_kb(),
    )


async def received_video(update: Update, context: ContextTypes.DEFAULT_TYPE) -> int:
    msg = update.message
    media = msg.video or msg.video_note or (
        msg.document if msg.document and msg.document.mime_type
        and msg.document.mime_type.startswith("video/") else None
    )
    if media is None:
        await msg.reply_text("Пришли видеофайл 🎬")
        return ConversationHandler.END
    user = get_user(update.effective_user.id)
    limit = clip_limit(user)
    context.user_data["media_file_id"] = media.file_id
    context.user_data["media_name"] = getattr(media, "file_name", None) or "video.mp4"
    flow = context.user_data.get("flow", "cut")
    try:
        duration = int(media.duration or 0)
    except Exception:
        duration = 0
    dur_note = f"\nДлина видео: {fmt_time(duration)}." if duration else ""
    if flow == "montage":
        await msg.reply_text(
            f"Видео получено.{dur_note}\n\nЧто сделать? Выбирай кнопкой 👇",
            reply_markup=mont_mode_kb,
        )
        return WAIT_MONT_MODE
    context.user_data.pop("start", None)
    context.user_data.pop("end", None)
    await msg.reply_text(
        f"Видео получено.{dur_note}\n\n"
        f"<b>С какой секунды начать?</b>\n"
        f"Напиши просто число, например <code>30</code> (или <code>1:30</code> — полторы минуты).",
        parse_mode=ParseMode.HTML,
    )
    return WAIT_START


async def got_start(update: Update, context: ContextTypes.DEFAULT_TYPE) -> int:
    try:
        start = parse_user_time(update.message.text)
    except ValueError:
        await update.message.reply_text(
            "Напиши просто число секунд, например <code>30</code>",
            parse_mode=ParseMode.HTML,
        )
        return WAIT_START
    context.user_data["start"] = start
    await update.message.reply_text(
        "<b>До какой секунды нарезать?</b>\nНапиши число, например <code>50</code>",
        parse_mode=ParseMode.HTML,
    )
    return WAIT_END


async def got_end(update: Update, context: ContextTypes.DEFAULT_TYPE) -> int:
    user = get_user(update.effective_user.id)
    limit = clip_limit(user)
    try:
        end = parse_user_time(update.message.text)
    except ValueError:
        await update.message.reply_text(
            "Напиши просто число секунд, например <code>50</code>",
            parse_mode=ParseMode.HTML,
        )
        return WAIT_END
    start = context.user_data.get("start", 0)
    if end <= start:
        await update.message.reply_text(
            f"Конец должен быть позже начала ({start} сек). Напиши ещё раз.",
        )
        return WAIT_END
    if end - start > limit:
        await update.message.reply_text(
            f"Отрезок длиннее лимита ({limit} сек). "
            "Оформи премиум ⭐ или укажи меньший отрезок.",
            reply_markup=menu_kb(),
        )
        return ConversationHandler.END
    context.user_data["end"] = end
    await update.message.reply_text(
        f"Отрезок: {fmt_time(start)} → {fmt_time(end)} ({end - start} сек).\n\n"
        "<b>Какой формат сделать?</b> 👇",
        parse_mode=ParseMode.HTML,
        reply_markup=cut_mode_kb,
    )
    return WAIT_CUT_MODE


async def process_video(update: Update, context: ContextTypes.DEFAULT_TYPE, mode: str,
                        start: int, end: int) -> None:
    chat = update.effective_chat
    msg = update.effective_message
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
                "Клип получился больше 45 МБ. Возьми отрезок покороче.",
                reply_markup=menu_kb(),
            )
            return
        with open(dst, "rb") as f:
            await msg.reply_video(
                video=f,
                caption=f"🎬 {fmt_time(start)}–{fmt_time(end)} ({end - start} сек) · {MODE_LABELS[mode]}",
                reply_markup=menu_kb(),
            )
        if ADMIN_CHAT_ID:
            try:
                u = update.effective_user
                await context.bot.send_message(
                    ADMIN_CHAT_ID,
                    f"🎬 @{u.username or u.id} — {end - start} сек ({mode})",
                )
            except Exception:
                pass
    except Exception:
        logger.exception("process failed")
        await msg.reply_text(
            "Не получилось обработать видео 😔 Попробуй другой файл (лучше MP4).",
            reply_markup=menu_kb(),
        )
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


async def pick_cut_mode(update: Update, context: ContextTypes.DEFAULT_TYPE) -> int:
    query = update.callback_query
    await query.answer()
    mode = query.data.split(":", 1)[1]
    if mode not in FILTERS:
        return ConversationHandler.END
    start = context.user_data.get("start", 0)
    end = context.user_data.get("end", 0)
    if end <= start:
        await query.edit_message_text("Сессия сбросилась. Начни заново: /start")
        return ConversationHandler.END
    await query.edit_message_text(f"Делаю: {MODE_LABELS[mode]}… ⏳")
    await process_video(update, context, mode, start, end)
    return ConversationHandler.END


async def pick_mont_mode(update: Update, context: ContextTypes.DEFAULT_TYPE) -> int:
    query = update.callback_query
    await query.answer()
    mode = query.data.split(":", 1)[1]
    if mode not in FILTERS:
        return ConversationHandler.END
    user = get_user(query.from_user.id)
    limit = clip_limit(user)
    await query.edit_message_text(f"Делаю: {MODE_LABELS[mode]}… ⏳")
    await process_video(update, context, mode, 0, 10 ** 9)
    return ConversationHandler.END


async def cancel(update: Update, context: ContextTypes.DEFAULT_TYPE) -> int:
    await update.effective_message.reply_text(
        "Ок, начнём заново. Выбери действие:", reply_markup=menu_kb()
    )
    return ConversationHandler.END


async def clip_command(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    args = context.args or []
    if len(args) < 3:
        await update.effective_message.reply_text(
            "Формат: <code>/clip &lt;ссылка&gt; &lt;начало&gt; &lt;конец&gt;</code>\n"
            "Пример: <code>/clip https://… 1:10 1:30</code>\n\n"
            "Добавь в конец <code>9:16</code> или <code>вебка</code> для вертикального клипа.",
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
        await update.effective_message.reply_text(
            "Не понял время. Пример: <code>1:10 1:30</code>", parse_mode=ParseMode.HTML
        )
        return
    if end - start > limit:
        await update.effective_message.reply_text(
            f"Отрезок длиннее лимита ({limit} сек).", reply_markup=menu_kb()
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
                reply_markup=menu_kb(),
            )
            return
        if mode != "normal":
            await update.effective_message.reply_text("Форматирую под выбранный вид…")
            await asyncio.to_thread(
                cut_video, str(dst), str(tmp / "fmt.mp4"), 0, 10 ** 9, mode
            )
            tmp.joinpath("fmt.mp4").replace(dst)
        size = dst.stat().st_size
        if size > MAX_OUTPUT_BYTES:
            await update.effective_message.reply_text(
                "Клип больше 45 МБ — сократите отрезок.", reply_markup=menu_kb()
            )
            return
        with open(dst, "rb") as f:
            await update.effective_message.reply_video(
                video=f,
                caption=f"Клип {fmt_time(start)}–{fmt_time(end)} ({end - start} сек)",
                reply_markup=menu_kb(),
            )
    except Exception:
        logger.exception("clip from url failed")
        await update.effective_message.reply_text(
            "Ошибка при обработке ссылки. Попробуйте позже.", reply_markup=menu_kb()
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
            reply_markup=menu_kb(),
        )
        return
    await query.edit_message_text(
        f"<b>Премиум — {PREMIUM_PRICE_STARS} Stars / 30 дней</b>\n\n"
        f"— клипы и монтаж до {PREMIUM_CLIP_SECONDS} сек (вместо {FREE_CLIP_SECONDS})\n"
        "— поддержка проекта\n\nОплата через Telegram Stars.",
        parse_mode=ParseMode.HTML,
        reply_markup=InlineKeyboardMarkup(
            [[InlineKeyboardButton(
                f"Оплатить {PREMIUM_PRICE_STARS} Stars — 30 дней",
                callback_data="premium:buy")]]
        ),
    )


async def buy_premium(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    await update.callback_query.answer()
    await update.callback_query.message.reply_invoice(
        title="Премиум на 30 дней",
        description=f"Клипы и монтаж до {PREMIUM_CLIP_SECONDS} секунд",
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
        f"⭐ Премиум активирован до {until[:10]}. Лимит: {PREMIUM_CLIP_SECONDS} сек.",
        reply_markup=menu_kb(),
    )


def main() -> None:
    init_db()
    app = Application.builder().token(BOT_TOKEN).build()

    video_conv = ConversationHandler(
        entry_points=[MessageHandler(
            filters.VIDEO | filters.VIDEO_NOTE | filters.Document.VIDEO,
            received_video,
        )],
        states={
            WAIT_START: [MessageHandler(filters.TEXT & ~filters.COMMAND, got_start)],
            WAIT_END: [MessageHandler(filters.TEXT & ~filters.COMMAND, got_end)],
            WAIT_CUT_MODE: [CallbackQueryHandler(pick_cut_mode, pattern=r"^cmode:")],
            WAIT_MONT_MODE: [CallbackQueryHandler(pick_mont_mode, pattern=r"^mmode:")],
        },
        fallbacks=[CommandHandler("start", start)],
        per_message=False,
    )

    app.add_handler(CommandHandler("start", start))
    app.add_handler(CommandHandler("clip", clip_command))
    app.add_handler(CallbackQueryHandler(menu, pattern=r"^menu$"))
    app.add_handler(CallbackQueryHandler(choose_flow, pattern=r"^flow:(cut|montage|url)$"))
    app.add_handler(CallbackQueryHandler(help_screen, pattern=r"^help$"))
    app.add_handler(CallbackQueryHandler(premium, pattern=r"^premium$"))
    app.add_handler(CallbackQueryHandler(buy_premium, pattern=r"^premium:buy$"))
    app.add_handler(PreCheckoutQueryHandler(precheckout))
    app.add_handler(video_conv)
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
