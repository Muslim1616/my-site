import os
import json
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
QUICK_SECONDS = 30
MAX_CHUNKS = 5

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
VF_FILL = "[0:v]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,format=yuv420p[v]"
VF_WEBCAM = (
    "[0:v]split=3[bg][cam][game];"
    "[bg]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,boxblur=20:5[bg];"
    "[cam]crop=iw:ih/4:0:0,scale=540:-2[camc];"
    "[game]crop=iw:ih*3/4:0:ih/4,scale=1080:-2[gamec];"
    "[bg][gamec]overlay=(W-w)/2:(H-h)/2[base];"
    "[base][camc]overlay=(W-w)/2:60,format=yuv420p[v]"
)
FILTERS = {
    "normal": VF_NORMAL,
    "vertical": VF_VERTICAL,
    "fill": VF_FILL,
    "webcam": VF_WEBCAM,
}

MODE_LABELS = {
    "vertical": "📱 9:16 с фоном",
    "fill": "📱 9:16 на весь экран",
    "webcam": "🎥 вебка сверху",
    "normal": "▶️ как есть",
}


def menu_kb() -> InlineKeyboardMarkup:
    return InlineKeyboardMarkup(
        [
            [InlineKeyboardButton("🎬 Нарезать видео", callback_data="flow:cut")],
            [InlineKeyboardButton("🔗 Клип по ссылке", callback_data="flow:url")],
            [InlineKeyboardButton("⭐ Премиум", callback_data="premium")],
            [InlineKeyboardButton("❓ Как пользоваться", callback_data="help")],
        ]
    )


def action_kb() -> InlineKeyboardMarkup:
    return InlineKeyboardMarkup(
        [
            [InlineKeyboardButton("⚡ Быстрый клип · 30 сек", callback_data="quick:auto")],
            [InlineKeyboardButton("🎯 ИИ выберет лучший момент", callback_data="quick:best")],
            [InlineKeyboardButton("🔇 Запикать мат", callback_data="quick:beep")],
            [InlineKeyboardButton("🎥 Вебка сверху · 30 сек", callback_data="quick:webcam")],
            [InlineKeyboardButton("✂️ Кусками по 30 сек", callback_data="chunks")],
            [InlineKeyboardButton("✍️ Своё время и формат", callback_data="custom")],
        ]
    )


ACTION_LEGEND = (
    "<b>Что делает каждая кнопка:</b>\n"
    "⚡ — быстрый вертикальный клип на 30 сек\n"
    "🎯 — ИИ сам найдёт самый интересный момент\n"
    "🔇 — уберёт мат из звука (запикает)\n"
    "🎥 — вебка сверху + игра снизу, как у стримеров в TikTok\n"
    "✂️ — нарежет видео кусками по 30 сек\n"
    "✍️ — задашь время и формат сам\n\n"
    "🚫 Реклама YouTube вырезается сама в клипах по ссылке (/clip)"
)


format_kb = InlineKeyboardMarkup(
    [
        [InlineKeyboardButton("📱 9:16 с фоном (игры, стримы)", callback_data="fmode:vertical")],
        [InlineKeyboardButton("📱 9:16 на весь экран (видео с телефона)", callback_data="fmode:fill")],
        [InlineKeyboardButton("🎥 Вебка сверху (записи стримов)", callback_data="fmode:webcam")],
        [InlineKeyboardButton("▶️ Как есть", callback_data="fmode:normal")],
    ]
)

WAIT_ACTION, WAIT_START, WAIT_END, WAIT_FORMAT = 0, 1, 2, 3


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


def probe_media(path: str) -> tuple[float, int, int]:
    proc = subprocess.run(
        [ffmpeg_bin(), "-i", path], capture_output=True, text=True, timeout=60
    )
    match = re.search(r"Duration:\s*(\d+):(\d+):(\d+\.?\d*)", proc.stderr)
    if not match:
        raise ValueError("no duration")
    h, m, s = match.groups()
    duration = int(h) * 3600 + int(m) * 60 + float(s)
    dims = re.search(r"Video:.*?, (\d{2,5})x(\d{2,5})[ ,]", proc.stderr)
    width = int(dims.group(1)) if dims else 0
    height = int(dims.group(2)) if dims else 0
    return duration, width, height


def find_loud_moment(src: str) -> tuple[int, int]:
    try:
        duration, _, _ = probe_media(src)
    except Exception:
        duration = 0
    length = 30
    if duration and duration <= length:
        return 0, int(duration)
    proc = subprocess.run(
        [ffmpeg_bin(), "-i", src, "-af",
         "astats=metadata=1:reset=1,ametadata=print:key=lavfi.astats.Overall.RMS_level",
         "-f", "null", "-"],
        capture_output=True, text=True, timeout=300,
    )
    per_second: dict[int, float] = {}
    t = None
    for line in proc.stderr.splitlines():
        match_t = re.search(r"pts_time:(\d+\.?\d*)", line)
        if match_t:
            t = float(match_t.group(1))
            continue
        if "RMS_level" in line and t is not None:
            try:
                val = float(line.rsplit("=", 1)[1])
            except ValueError:
                continue
            sec = int(t)
            if sec not in per_second or val > per_second[sec]:
                per_second[sec] = val
    if not per_second:
        return 0, length
    max_sec = max(per_second)
    if max_sec + 1 <= length:
        return 0, length
    best_start, best_sum = 0, None
    for s in range(0, max_sec - length + 2):
        window = sum(per_second.get(s + i, -99.0) for i in range(length))
        if best_sum is None or window > best_sum:
            best_sum, best_start = window, s
    end = best_start + length
    if duration:
        end = min(end, int(duration))
    return best_start, max(end, best_start + 1)


async def gemini_best_moment(src: str, duration: float):
    key = os.environ.get("GEMINI_API_KEY")
    if not key or not duration or duration < 5:
        return None
    import base64
    import httpx
    tmp = Path(tempfile.mkdtemp())
    try:
        n = 8
        content_parts = []
        for i in range(n):
            ts = int(duration * (i + 0.5) / n)
            fp = tmp / f"f{i}.jpg"
            subprocess.run(
                [ffmpeg_bin(), "-y", "-ss", str(ts), "-i", src,
                 "-frames:v", "1", "-vf", "scale=360:-2", str(fp)],
                capture_output=True, timeout=60,
            )
            if not fp.exists():
                continue
            content_parts.append({"text": f"Кадр на {ts} сек:"})
            content_parts.append({
                "inline_data": {
                    "mime_type": "image/jpeg",
                    "data": base64.b64encode(fp.read_bytes()).decode(),
                }
            })
        if len(content_parts) < 6:
            return None
        content_parts.append({
            "text": "Ты клипмейкер. По этим кадрам из видео выбери самый интересный "
                    "отрезок длиной около 30 секунд для короткого вертикального видео. "
                    "Ответь строго JSON без пояснений: {\"start\": секунда, \"end\": секунда}"
        })
        async with httpx.AsyncClient(timeout=90) as client:
            r = await client.post(
                f"https://generativelanguage.googleapis.com/v1beta/models/gemini-flash-latest:generateContent?key={key}",
                json={"contents": [{"parts": content_parts}]},
            )
            r.raise_for_status()
            text = r.json()["candidates"][0]["content"]["parts"][0]["text"]
        match = re.search(r"\{.*\}", text, re.S)
        if not match:
            return None
        data = json.loads(match.group(0))
        start = max(0, int(data["start"]))
        end = int(data["end"])
        if duration:
            end = min(end, int(duration))
        if end - start > PREMIUM_CLIP_SECONDS or end <= start:
            return None
        return start, end
    except Exception:
        logger.exception("gemini best moment failed")
        return None
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


VOSK_MODEL_URL = "https://alphacephei.com/vosk/models/vosk-model-small-ru-0.22.zip"
MODEL_BASE = Path(os.environ.get("VOSK_MODEL_DIR", "/tmp/vosk-model"))
_vosk_model = None

SWEAR_ROOTS = (
    "хуй", "хуе", "хуё", "хуи", "пизд", "бля", "еба", "ёба", "еби", "ебу",
    "сука", "суки", "мудак", "мудил", "гандон", "гондон", "заеб", "уёб", "уеб",
)


def get_vosk_model():
    global _vosk_model
    if _vosk_model is not None:
        return _vosk_model
    try:
        from vosk import Model
        target = MODEL_BASE / "model"
        if not target.exists():
            import urllib.request
            import zipfile
            MODEL_BASE.mkdir(parents=True, exist_ok=True)
            zpath = MODEL_BASE / "model.zip"
            if not zpath.exists():
                urllib.request.urlretrieve(VOSK_MODEL_URL, zpath)
            with zipfile.ZipFile(zpath) as z:
                z.extractall(MODEL_BASE)
            inner = next(
                p for p in MODEL_BASE.iterdir()
                if p.is_dir() and p.name.startswith("vosk-model")
            )
            inner.rename(target)
        _vosk_model = Model(str(target))
    except Exception:
        logger.exception("vosk init failed")
        _vosk_model = False
    return _vosk_model


def extract_words(result_json: str) -> list[tuple[str, float, float]]:
    try:
        data = json.loads(result_json)
        return [
            (w["word"].strip(".,!?\"'«»-"), float(w["start"]), float(w["end"]))
            for w in data.get("result", [])
        ]
    except Exception:
        return []


def transcribe_words(wav_path: str):
    try:
        import wave
        from vosk import KaldiRecognizer, SetLogLevel
        SetLogLevel(-1)
        model = get_vosk_model()
        if not model:
            return None
        wf = wave.open(wav_path, "rb")
        rec = KaldiRecognizer(model, 16000)
        rec.SetWords(True)
        words: list[tuple[str, float, float]] = []
        while True:
            data = wf.readframes(8000)
            if len(data) == 0:
                break
            if rec.AcceptWaveform(data):
                words += extract_words(rec.Result())
        words += extract_words(rec.FinalResult())
        return words
    except Exception:
        logger.exception("transcription failed")
        return None


def find_swear_ranges(words, limit_sec: float) -> list[tuple[float, float]]:
    ranges = []
    for word, start, end in words:
        low = word.lower()
        if any(low.startswith(root) for root in SWEAR_ROOTS):
            ranges.append((max(0.0, start - 0.15), min(end + 0.2, limit_sec)))
    merged = []
    for a, b in sorted(ranges):
        if merged and a <= merged[-1][1] + 0.05:
            merged[-1] = (merged[-1][0], max(merged[-1][1], b))
        else:
            merged.append((a, b))
    return merged


def build_af(ranges) -> str:
    expr = "+".join(f"between(t,{a:.2f},{b:.2f})" for a, b in ranges)
    return f"volume=enable='{expr}':volume=0"


def cut_video(src: str, dst: str, start: int, end: int, mode: str = "normal",
              af: str = None) -> None:
    cmd = [
        ffmpeg_bin(), "-y", "-ss", str(start), "-to", str(end),
        "-i", src,
        "-filter_complex", FILTERS[mode],
        "-map", "[v]", "-map", "0:a?",
        "-c:v", "libx264", "-preset", "veryfast",
    ]
    if af:
        cmd += ["-af", af]
    cmd += ["-c:a", "aac", "-movflags", "+faststart", dst]
    subprocess.run(cmd, capture_output=True, timeout=600, check=True)


async def start(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    u = update.effective_user
    get_user(u.id, u.username or "")
    context.user_data.clear()
    await update.effective_message.reply_text(
        "🎬 <b>КлипМейкер</b>\n\n"
        "Пришли видео — я нарежу клип в пару нажатий.\n"
        "Или выбери действие:",
        parse_mode=ParseMode.HTML,
        reply_markup=menu_kb(),
    )


async def menu(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    query = update.callback_query
    await query.answer()
    await query.edit_message_text(
        "🎬 <b>КлипМейкер</b>\n\n"
        "Пришли видео — я нарежу клип в пару нажатий.\n"
        "Или выбери действие:",
        parse_mode=ParseMode.HTML,
        reply_markup=menu_kb(),
    )


async def choose_flow(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    query = update.callback_query
    await query.answer()
    flow = query.data.split(":", 1)[1]
    if flow == "cut":
        await query.edit_message_text(
            "🎬 Пришли видеофайл (до 20 МБ) — дальше всё будет по кнопкам 👇",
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
        "1. Пришли видео — бот покажет кнопки\n"
        "2. Жми «⚡ Сделать клип» — вертикальный клип на 30 сек\n"
        "3. Или «🎯 Лучший момент» — бот сам найдёт самый интересный отрезок по звуку и ИИ\n"
        "4. Хочешь свой отрезок — «✍️ Указать время самому»\n\n"
        "<b>По ссылке:</b> реклама YouTube вырезается автоматически\n\n"
        "<b>Форматы (при «Указать время самому»):</b>\n"
        "📱 С фоном — для игр и стримов: видео по центру, размытый фон\n"
        "📱 На весь экран — для видео с телефона: кадр заполняет экран\n"
        "🎥 Вебка сверху — только для записей стримов с вебкой вверху\n"
        "▶️ Как есть — просто нарезка\n\n"
        "<b>По ссылке:</b> <code>/clip https://… 1:10 1:30</code>\n\n"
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
    get_user(update.effective_user.id)
    context.user_data["media_file_id"] = media.file_id
    context.user_data["media_name"] = getattr(media, "file_name", None) or "video.mp4"
    try:
        context.user_data["media_duration"] = int(media.duration or 0)
    except Exception:
        context.user_data["media_duration"] = 0
    await msg.reply_text(
        f"<b>Видео получено!</b> Выбери одной кнопкой 👇\n\n{ACTION_LEGEND}",
        parse_mode=ParseMode.HTML,
        reply_markup=action_kb(),
    )
    return WAIT_ACTION


def quick_range(context: ContextTypes.DEFAULT_TYPE, moment: str) -> tuple[int, int]:
    duration = context.user_data.get("media_duration") or 0
    length = QUICK_SECONDS
    if moment == "mid":
        if duration and duration > length:
            start = max(0, (duration - length) // 2)
        else:
            start = 0
    else:
        start = 0
    end = start + length
    if duration:
        end = min(end, duration)
    return start, max(end, start + 1)


async def process_clip(update: Update, context: ContextTypes.DEFAULT_TYPE, mode: str,
                       start: int, end: int) -> None:
    chat = update.effective_chat
    msg = update.effective_message
    await context.bot.send_chat_action(chat.id, ChatAction.UPLOAD_VIDEO)
    tmp = Path(tempfile.mkdtemp())
    try:
        src = tmp / "input.mp4"
        tg_file = await context.bot.get_file(context.user_data["media_file_id"])
        await tg_file.download_to_drive(str(src))
        duration, width, height = await asyncio.to_thread(probe_media, str(src))
        end = min(end, int(duration)) if duration else end
        if start >= end:
            await msg.reply_text("Отрезок за пределами длины видео.")
            return
        if mode == "auto":
            mode = "fill" if height > width else "vertical"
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


async def pick_quick(update: Update, context: ContextTypes.DEFAULT_TYPE) -> int:
    query = update.callback_query
    await query.answer()
    start, end = quick_range(context, "first")
    await query.edit_message_text("Делаю клип… ⏳")
    await process_clip(update, context, "auto", start, end)
    return ConversationHandler.END


async def pick_best(update: Update, context: ContextTypes.DEFAULT_TYPE) -> int:
    query = update.callback_query
    await query.answer()
    await query.edit_message_text("Ищу лучший момент… 🤖 Это займёт минуту")
    await process_best(update, context)
    return ConversationHandler.END


async def process_best(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    msg = update.effective_message
    await context.bot.send_chat_action(update.effective_chat.id, ChatAction.UPLOAD_VIDEO)
    tmp = Path(tempfile.mkdtemp())
    try:
        src = tmp / "input.mp4"
        tg_file = await context.bot.get_file(context.user_data["media_file_id"])
        await tg_file.download_to_drive(str(src))
        duration, width, height = await asyncio.to_thread(probe_media, str(src))
        rng = await gemini_best_moment(str(src), duration)
        source_note = "🤖 ИИ выбрал момент"
        if rng is None:
            rng = await asyncio.to_thread(find_loud_moment, str(src))
            source_note = "🔊 Момент найден по громкости"
        start, end = rng
        end = min(end, int(duration)) if duration else end
        if start >= end:
            await msg.reply_text("Не смог найти момент в этом видео.")
            return
        mode = "fill" if height > width else "vertical"
        dst = tmp / "clip.mp4"
        await asyncio.to_thread(cut_video, str(src), str(dst), start, end, mode)
        if dst.stat().st_size > MAX_OUTPUT_BYTES:
            await msg.reply_text(
                "Клип получился больше 45 МБ. Попробуй ещё раз.",
                reply_markup=menu_kb(),
            )
            return
        with open(dst, "rb") as f:
            await msg.reply_video(
                video=f,
                caption=f"🎯 {source_note}: {fmt_time(start)}–{fmt_time(end)} ({end - start} сек)",
                reply_markup=menu_kb(),
            )
        if ADMIN_CHAT_ID:
            try:
                u = update.effective_user
                await context.bot.send_message(
                    ADMIN_CHAT_ID,
                    f"🎯 @{u.username or u.id} — лучший момент {end - start} сек",
                )
            except Exception:
                pass
    except Exception:
        logger.exception("best moment failed")
        await msg.reply_text(
            "Не получилось обработать видео 😔 Попробуй другой файл.",
            reply_markup=menu_kb(),
        )
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


async def pick_custom(update: Update, context: ContextTypes.DEFAULT_TYPE) -> int:
    query = update.callback_query
    await query.answer()
    await query.edit_message_text(
        "<b>С какой секунды начать?</b>\nНапиши просто число, например <code>30</code>",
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
        "<b>До какой секунды нарезать?</b>\nНапиши число, например <code>60</code>",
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
            "Напиши просто число секунд, например <code>60</code>",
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
    context.user_data["action"] = "single"
    await update.message.reply_text(
        f"Отрезок: {fmt_time(start)} → {fmt_time(end)} ({end - start} сек).\n"
        "<b>Какой формат?</b> 👇",
        parse_mode=ParseMode.HTML,
        reply_markup=format_kb,
    )
    return WAIT_FORMAT


async def pick_webcam(update: Update, context: ContextTypes.DEFAULT_TYPE) -> int:
    query = update.callback_query
    await query.answer()
    start, end = quick_range(context, "first")
    await query.edit_message_text("Делаю клип с вебкой сверху… ⏳")
    await process_clip(update, context, "webcam", start, end)
    return ConversationHandler.END


async def pick_beep(update: Update, context: ContextTypes.DEFAULT_TYPE) -> int:
    query = update.callback_query
    await query.answer()
    await query.edit_message_text("Слушаю видео и ищу мат… 🔇 Это займёт минуту")
    await process_beep(update, context)
    return ConversationHandler.END


async def process_beep(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    msg = update.effective_message
    user = get_user(update.effective_user.id)
    limit = clip_limit(user)
    await context.bot.send_chat_action(update.effective_chat.id, ChatAction.UPLOAD_VIDEO)
    tmp = Path(tempfile.mkdtemp())
    try:
        src = tmp / "input.mp4"
        tg_file = await context.bot.get_file(context.user_data["media_file_id"])
        await tg_file.download_to_drive(str(src))
        duration, width, height = await asyncio.to_thread(probe_media, str(src))
        end = min(int(duration), limit) if duration else limit
        wav = tmp / "audio.wav"
        await asyncio.to_thread(
            subprocess.run,
            [ffmpeg_bin(), "-y", "-i", str(src), "-ar", "16000", "-ac", "1",
             "-vn", "-f", "wav", str(wav)],
            capture_output=True, timeout=300,
        )
        words = await asyncio.to_thread(transcribe_words, str(wav))
        if words is None:
            await msg.reply_text(
                "Модуль распознавания речи сейчас недоступен 😔 Попробуй позже.",
                reply_markup=menu_kb(),
            )
            return
        ranges = await asyncio.to_thread(find_swear_ranges, words, float(end))
        mode = "fill" if height > width else "vertical"
        dst = tmp / "clip.mp4"
        af = build_af(ranges) if ranges else None
        await asyncio.to_thread(cut_video, str(src), str(dst), 0, end, mode, af)
        if dst.stat().st_size > MAX_OUTPUT_BYTES:
            await msg.reply_text(
                "Клип получился больше 45 МБ. Возьми видео покороче.",
                reply_markup=menu_kb(),
            )
            return
        note = f"🔇 Запикан мат: {len(ranges)} момент(ов)" if ranges else "🔇 Мата не нашёл — но клип готов"
        with open(dst, "rb") as f:
            await msg.reply_video(
                video=f,
                caption=f"{note} · {fmt_time(0)}–{fmt_time(end)} ({end} сек)",
                reply_markup=menu_kb(),
            )
        if ADMIN_CHAT_ID:
            try:
                u = update.effective_user
                await context.bot.send_message(
                    ADMIN_CHAT_ID,
                    f"🔇 @{u.username or u.id} — запикано {len(ranges)} мат(ов)",
                )
            except Exception:
                pass
    except Exception:
        logger.exception("beep failed")
        await msg.reply_text(
            "Не получилось обработать видео 😔 Попробуй другой файл.",
            reply_markup=menu_kb(),
        )
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


async def pick_chunks(update: Update, context: ContextTypes.DEFAULT_TYPE) -> int:
    query = update.callback_query
    await query.answer()
    context.user_data["action"] = "chunks"
    await query.edit_message_text(
        "Нарежу видео кусками по 30 сек.\n<b>В каком формате?</b> 👇",
        parse_mode=ParseMode.HTML,
        reply_markup=format_kb,
    )
    return WAIT_FORMAT


async def process_chunks(update: Update, context: ContextTypes.DEFAULT_TYPE, mode: str) -> None:
    chat = update.effective_chat
    msg = update.effective_message
    user = get_user(update.effective_user.id)
    limit = clip_limit(user)
    await context.bot.send_chat_action(chat.id, ChatAction.UPLOAD_VIDEO)
    tmp = Path(tempfile.mkdtemp())
    try:
        src = tmp / "input.mp4"
        tg_file = await context.bot.get_file(context.user_data["media_file_id"])
        await tg_file.download_to_drive(str(src))
        duration, _, _ = await asyncio.to_thread(probe_media, str(src))
        total = min(int(duration), limit) if duration else limit
        chunk = QUICK_SECONDS
        count = 0
        start = 0
        while start < total and count < MAX_CHUNKS:
            end = min(start + chunk, total)
            dst = tmp / f"chunk{count}.mp4"
            await asyncio.to_thread(cut_video, str(src), str(dst), start, end, mode)
            size = dst.stat().st_size
            if size > MAX_OUTPUT_BYTES:
                await msg.reply_text("Кусок получился больше 45 МБ — остановился.")
                break
            with open(dst, "rb") as f:
                await msg.reply_video(
                    video=f,
                    caption=f"✂️ Часть {count + 1}: {fmt_time(start)}–{fmt_time(end)} ({end - start} сек)",
                )
            start = end
            count += 1
        note = ""
        if duration and int(duration) > total and total >= limit:
            note = f"\n\nℹ️ Обработано первые {limit} сек (лимит). Премиум ⭐ — до {PREMIUM_CLIP_SECONDS} сек."
        await msg.reply_text(f"Готово: {count} кусок(ов) 🎬{note}", reply_markup=menu_kb())
        if ADMIN_CHAT_ID and count:
            try:
                u = update.effective_user
                await context.bot.send_message(
                    ADMIN_CHAT_ID,
                    f"✂️ @{u.username or u.id} — {count} кусков ({mode})",
                )
            except Exception:
                pass
    except Exception:
        logger.exception("chunks failed")
        await msg.reply_text(
            "Не получилось обработать видео 😔 Попробуй другой файл (лучше MP4).",
            reply_markup=menu_kb(),
        )
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


async def pick_format(update: Update, context: ContextTypes.DEFAULT_TYPE) -> int:
    query = update.callback_query
    await query.answer()
    mode = query.data.split(":", 1)[1]
    if mode not in FILTERS:
        return ConversationHandler.END
    action = context.user_data.get("action", "single")
    if action == "chunks":
        await query.edit_message_text(f"Нарезаю кусками… ⏳ ({MODE_LABELS[mode]})")
        await process_chunks(update, context, mode)
        return ConversationHandler.END
    start = context.user_data.get("start", 0)
    end = context.user_data.get("end", 0)
    if end <= start:
        await query.edit_message_text("Сессия сбросилась. Начни заново: /start")
        return ConversationHandler.END
    await query.edit_message_text(f"Делаю клип… ⏳ ({MODE_LABELS[mode]})")
    await process_clip(update, context, mode, start, end)
    return ConversationHandler.END


async def cancel(update: Update, context: ContextTypes.DEFAULT_TYPE) -> int:
    await update.effective_message.reply_text(
        "Ок, начнём заново. Пришли видео или выбери действие:", reply_markup=menu_kb()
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
        f"Скачиваю фрагмент, это может занять пару минут…{mode_note}\n"
        "🚫 Реклама и встройки YouTube вырезаются автоматически"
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
            "--sponsorblock-remove", "sponsor,selfpromo,interaction",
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
        f"— клипы до {PREMIUM_CLIP_SECONDS} сек (вместо {FREE_CLIP_SECONDS})\n"
        f"— нарезка кусками до {PREMIUM_CLIP_SECONDS} сек\n"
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
            WAIT_ACTION: [
                CallbackQueryHandler(pick_quick, pattern=r"^quick:auto$"),
                CallbackQueryHandler(pick_best, pattern=r"^quick:best$"),
                CallbackQueryHandler(pick_beep, pattern=r"^quick:beep$"),
                CallbackQueryHandler(pick_webcam, pattern=r"^quick:webcam$"),
                CallbackQueryHandler(pick_chunks, pattern=r"^chunks$"),
                CallbackQueryHandler(pick_custom, pattern=r"^custom$"),
            ],
            WAIT_START: [MessageHandler(filters.TEXT & ~filters.COMMAND, got_start)],
            WAIT_END: [MessageHandler(filters.TEXT & ~filters.COMMAND, got_end)],
            WAIT_FORMAT: [CallbackQueryHandler(pick_format, pattern=r"^fmode:")],
        },
        fallbacks=[CommandHandler("start", start)],
        per_message=False,
    )

    app.add_handler(CommandHandler("start", start))
    app.add_handler(CommandHandler("clip", clip_command))
    app.add_handler(CallbackQueryHandler(menu, pattern=r"^menu$"))
    app.add_handler(CallbackQueryHandler(choose_flow, pattern=r"^flow:(cut|url)$"))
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
