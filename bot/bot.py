import os
import logging

from telegram import Update, InlineKeyboardButton, InlineKeyboardMarkup
from telegram.ext import (
    Application,
    CommandHandler,
    CallbackQueryHandler,
    MessageHandler,
    ConversationHandler,
    ContextTypes,
    filters,
)

logging.basicConfig(
    format="%(asctime)s %(levelname)s %(name)s %(message)s", level=logging.INFO
)
logger = logging.getLogger(__name__)

BOT_TOKEN = os.environ["BOT_TOKEN"]
ADMIN_CHAT_ID = int(os.environ.get("ADMIN_CHAT_ID", "0"))
SITE_URL = "https://muslim1616.github.io/my-site/"
TG_LINK = "https://t.me/siyanieluna"

TYPE, NAME, DESC, CONTACT = range(4)
order: dict[int, dict[str, str]] = {}

SERVICES_TEXT = (
    "💼 <b>Услуги</b>\n\n"
    "1. <b>Сайт-визитка</b> — страница о вас или вашем бизнесе: услуги, цены, контакты.\n"
    "2. <b>Лендинг</b> — продающая страница под продукт или услугу.\n"
    "3. <b>Интернет-магазин / каталог</b> — витрина товаров с заявками.\n"
    "4. <b>Поддержка и доработка</b> — правки и улучшения существующих сайтов.\n\n"
    "💰 Точная цена зависит от задачи. Напишите заявку — я отвечу в течение суток."
)

WELCOME = (
    "Привет! 👋\n\n"
    "Я бот Муслима. Здесь можно узнать об услугах и оставить заявку "
    "на создание сайта.\n\n"
    "Выберите действие кнопкой ниже 👇"
)

main_kb = InlineKeyboardMarkup(
    [
        [InlineKeyboardButton("📝 Оставить заявку", callback_data="order")],
        [InlineKeyboardButton("💼 Услуги и цены", callback_data="services")],
        [InlineKeyboardButton("🌐 Мой сайт", url=SITE_URL)],
        [InlineKeyboardButton("✉️ Написать напрямую", url=TG_LINK)],
    ]
)

service_kb = InlineKeyboardMarkup(
    [
        [InlineKeyboardButton("Сайт-визитка", callback_data="type:Сайт-визитка")],
        [InlineKeyboardButton("Лендинг", callback_data="type:Лендинг")],
        [InlineKeyboardButton("Интернет-магазин", callback_data="type:Интернет-магазин")],
        [InlineKeyboardButton("Доработка / поддержка", callback_data="type:Доработка")],
        [InlineKeyboardButton("Другое / не знаю", callback_data="type:Другое")],
        [InlineKeyboardButton("⬅️ Назад", callback_data="back")],
    ]
)

cancel_kb = InlineKeyboardMarkup([[InlineKeyboardButton("❌ Отменить заявку", callback_data="cancel")]])


async def start(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    await update.effective_message.reply_text(WELCOME, reply_markup=main_kb)


async def button(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    query = update.callback_query
    await query.answer()
    data_cb = query.data

    if data_cb == "services":
        await query.edit_message_text(SERVICES_TEXT, parse_mode="HTML", reply_markup=main_kb)
    elif data_cb == "back":
        await query.edit_message_text(WELCOME, reply_markup=main_kb)
    elif data_cb == "cancel":
        order.pop(query.from_user.id, None)
        await query.edit_message_text("Заявка отменена. Если что — я всегда тут 🙂", reply_markup=main_kb)
    elif data_cb == "order":
        await query.message.reply_text(
            "Шаг 1 из 4.\n\nЧто вам нужно?",
            reply_markup=service_kb,
        )


async def choose_type(update: Update, context: ContextTypes.DEFAULT_TYPE) -> int:
    query = update.callback_query
    await query.answer()
    order[query.from_user.id] = {
        "type": query.data.split(":", 1)[1],
        "username": query.from_user.username or "",
    }
    await query.edit_message_text(
        "Шаг 2 из 4.\n\nКак вас зовут? (можно имя + название компании)",
        reply_markup=cancel_kb,
    )
    return NAME


async def ask_name(update: Update, context: ContextTypes.DEFAULT_TYPE) -> int:
    order[update.effective_user.id]["name"] = update.message.text
    await update.message.reply_text(
        "Шаг 3 из 4.\n\nРасскажите коротко о задаче: какой сайт, для чего, есть ли примеры.",
        reply_markup=cancel_kb,
    )
    return DESC


async def ask_desc(update: Update, context: ContextTypes.DEFAULT_TYPE) -> int:
    order[update.effective_user.id]["desc"] = update.message.text
    await update.message.reply_text(
        "Шаг 4 из 4.\n\nОставьте контакт для ответа: телефон, Telegram или email.",
        reply_markup=cancel_kb,
    )
    return CONTACT


async def finish(update: Update, context: ContextTypes.DEFAULT_TYPE) -> int:
    user_id = update.effective_user.id
    order.setdefault(user_id, {})
    order[user_id]["contact"] = update.message.text
    o = order.pop(user_id)

    summary = (
        "🔔 <b>Новая заявка с бота</b>\n\n"
        f"💼 Услуга: <b>{o.get('type', '—')}</b>\n"
        f"👤 Имя: {o.get('name', '—')}\n"
        f"📋 Задача: {o.get('desc', '—')}\n"
        f"📞 Контакт: {o.get('contact', '—')}\n"
        f"🔗 Telegram: @{o.get('username') or 'нет'}"
    )

    if ADMIN_CHAT_ID:
        try:
            await context.bot.send_message(ADMIN_CHAT_ID, summary, parse_mode="HTML")
        except Exception:
            logger.exception("Failed to notify admin")

    await update.message.reply_text(
        "Спасибо! ✅ Заявка принята.\n\nЯ свяжусь с вами в течение суток. "
        "Если срочно — пишите напрямую: @siyanieluna",
        reply_markup=main_kb,
    )
    return ConversationHandler.END


async def cancel(update: Update, context: ContextTypes.DEFAULT_TYPE) -> int:
    order.pop(update.effective_user.id, None)
    await update.effective_message.reply_text("Заявка отменена.", reply_markup=main_kb)
    return ConversationHandler.END


def main() -> None:
    app = Application.builder().token(BOT_TOKEN).build()

    conv = ConversationHandler(
        entry_points=[CallbackQueryHandler(choose_type, pattern=r"^type:")],
        states={
            NAME: [MessageHandler(filters.TEXT & ~filters.COMMAND, ask_name)],
            DESC: [MessageHandler(filters.TEXT & ~filters.COMMAND, ask_desc)],
            CONTACT: [MessageHandler(filters.TEXT & ~filters.COMMAND, finish)],
        },
        fallbacks=[CallbackQueryHandler(cancel, pattern=r"^cancel$")],
        per_message=False,
    )

    app.add_handler(CommandHandler("start", start))
    app.add_handler(CallbackQueryHandler(button, pattern=r"^(order|services|back|cancel)$"))
    app.add_handler(conv)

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
