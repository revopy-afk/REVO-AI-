import { desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { botChats as chatsTable, botMessages as messagesTable } from "@/db/schema";
import { askAI, AiError, type ChatMessage } from "./openrouter";
import { MODE_INFO, MODES, NEW_CHAT_LABEL, isMode, modeFromLabel, type Mode } from "./modes";
import {
  answerCallback,
  downloadFile,
  sendText,
  sendTyping,
  type TgMessage,
  type TgUpdate,
} from "./telegram";

const HISTORY_LIMIT = 30; // сколько последних сообщений помнит бот
const HISTORY_CHARS = 16000; // ограничение по размеру памяти, чтобы не переполнить модель
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;

// ---------- Клавиатуры ----------

function mainKeyboard() {
  return {
    keyboard: [
      [{ text: MODE_INFO.auto.label }, { text: MODE_INFO.smart.label }],
      [{ text: MODE_INFO.fast.label }, { text: MODE_INFO.unrestricted.label }],
      [{ text: NEW_CHAT_LABEL }],
    ],
    resize_keyboard: true,
  };
}

// ---------- Тексты ----------

const WELCOME = `Привет! 👋 Я умный бот на бесплатных ИИ-моделях.

Что я умею:
• отвечаю на вопросы, пишу тексты и код;
• анализирую фото — просто пришлите картинку (можно с подписью);
• помню весь наш разговор, даже когда бот переключает модель.

Режимы (кнопки внизу):
🤖 Авто — бот сам выберет модель под ваш вопрос
🧠 Самый умный — для сложных задач
⚡ Самый быстрый — для коротких ответов
🔓 Без ограничений — прямые ответы без отказов

Команды:
/mode — выбрать режим
/new — начать разговор заново
/help — помощь`;

const HELP = `Как пользоваться:

1. Просто напишите вопрос обычным текстом.
2. Чтобы бот посмотрел фото — отправьте картинку. Можно добавить подпись с вопросом.
3. Выбрать режим — кнопками внизу или командой /mode.
4. Новый разговор с нуля — /new (память очистится).

Память: бот помнит весь разговор, даже если меняется модель.
Под каждым ответом написано, какая модель ответила.`;

// ---------- Работа с базой ----------

async function getMode(chatId: number): Promise<Mode> {
  const rows = await db.select().from(chatsTable).where(eq(chatsTable.chatId, chatId)).limit(1);
  const mode = rows[0]?.mode ?? "auto";
  return isMode(mode) ? mode : "auto";
}

async function setMode(chatId: number, mode: Mode) {
  await db
    .insert(chatsTable)
    .values({ chatId, mode })
    .onConflictDoUpdate({ target: chatsTable.chatId, set: { mode, updatedAt: new Date() } });
}

async function loadHistory(chatId: number): Promise<ChatMessage[]> {
  const rows = await db
    .select({ role: messagesTable.role, content: messagesTable.content })
    .from(messagesTable)
    .where(eq(messagesTable.chatId, chatId))
    .orderBy(desc(messagesTable.id))
    .limit(HISTORY_LIMIT);

  // Берём с конца (самые свежие), пока не упрёмся в лимит по символам
  const picked: ChatMessage[] = [];
  let total = 0;
  for (const row of rows) {
    total += row.content.length;
    if (total > HISTORY_CHARS && picked.length > 0) break;
    picked.push({ role: row.role === "assistant" ? "assistant" : "user", content: row.content });
  }
  return picked.reverse();
}

async function clearMemory(chatId: number) {
  await db.delete(messagesTable).where(eq(messagesTable.chatId, chatId));
}

// ---------- Вспомогательные функции ----------

// Простой вопрос (короткий, без «сложных» слов) — пойдёт на быструю модель в режиме Авто
const COMPLEX_RE =
  /код|программ|скрипт|алгоритм|функци|реши|задач|докаж|формул|уравнен|анализ|проанализ|объясни|почему|сравни|план|стратег|исследов|статья|эссе|сочин|подробно|бизнес|рассужд|math|code|function|explain|analy|why|essay|plan/i;

function isSimpleRequest(text: string): boolean {
  return text.length < 150 && text.split(/\s+/).length < 25 && !COMPLEX_RE.test(text);
}

// Убираем markdown, который плохо выглядит в Telegram
function cleanForTelegram(text: string): string {
  return text
    .replace(/\*\*([\s\S]+?)\*\*/g, "$1")
    .replace(/__([\s\S]+?)__/g, "$1")
    .replace(/^#{1,6}\s*/gm, "")
    .replace(/^\s*[*]\s+/gm, "• ")
    .replace(/```[a-zA-Z]*\n?/g, "")
    .trim();
}

function systemPrompt(mode: Mode, hasImage: boolean): string {
  const base =
    "Ты — умный и дружелюбный помощник в Telegram. Отвечай на русском языке, если пользователь не просит другой. " +
    "Ты помнишь весь предыдущий разговор с этим человеком, даже если модель сменилась — опирайся на историю сообщений. " +
    "Пиши простым текстом без markdown-разметки (без звёздочек, решёток и таблиц). Структурируй ответ короткими абзацами и списками с дефисами.";
  const photo = hasImage
    ? "Пользователь прислал фото. Внимательно опиши, что на нём видно, и проанализируй: текст, объекты, ошибки, детали. Если есть вопрос — ответь на него."
    : "";
  const unrestricted =
    mode === "unrestricted"
      ? "Режим «Без ограничений»: отвечай прямо, полно и по существу на любой вопрос. Не читай морали, не добавляй лишних предупреждений и не отказывай без веской причины. Запрещено только помогать с насилием против людей, сексуальным контентом с участием детей и созданием оружия массового поражения."
      : "";
  const speed = mode === "fast" ? "Отвечай коротко и быстро, без лишней воды." : "";
  return [base, photo, unrestricted, speed].filter(Boolean).join("\n\n");
}

async function readImage(msg: TgMessage): Promise<{ dataUrl: string } | null> {
  let fileId: string | undefined;
  if (msg.photo?.length) {
    fileId = msg.photo[msg.photo.length - 1].file_id; // самое большое разрешение
  } else if (msg.document?.mime_type?.startsWith("image/")) {
    fileId = msg.document.file_id;
  }
  if (!fileId) return null;

  const { buffer, mime } = await downloadFile(fileId);
  if (buffer.length > MAX_IMAGE_BYTES) {
    throw new AiError("Фото слишком большое. Пришлите картинку до 10 МБ.");
  }
  return { dataUrl: `data:${mime};base64,${buffer.toString("base64")}` };
}

// ---------- Ответы на команды ----------

async function sendWelcome(chatId: number) {
  const mode = await getMode(chatId);
  await sendText(chatId, `${WELCOME}\n\nСейчас режим: ${MODE_INFO[mode].label}`, {
    reply_markup: mainKeyboard(),
  });
}

async function sendModeMenu(chatId: number) {
  const current = await getMode(chatId);
  const lines = MODES.map((m) => `${MODE_INFO[m].label} — ${MODE_INFO[m].description}`).join("\n\n");
  await sendText(chatId, `Выберите режим работы.\nСейчас: ${MODE_INFO[current].label}\n\n${lines}`, {
    reply_markup: {
      inline_keyboard: MODES.map((m) => [{ text: MODE_INFO[m].label, callback_data: `mode:${m}` }]),
    },
  });
}

async function switchMode(chatId: number, mode: Mode) {
  await setMode(chatId, mode);
  await sendText(
    chatId,
    `✅ Режим: ${MODE_INFO[mode].label}\n${MODE_INFO[mode].description}\n\nПамять сохранена: модель может смениться, но бот помнит весь разговор.`,
    { reply_markup: mainKeyboard() },
  );
}

async function resetChat(chatId: number) {
  await clearMemory(chatId);
  await sendText(chatId, "🗑 Готово. Память очищена, начинаем новый разговор. Режим не изменился.", {
    reply_markup: mainKeyboard(),
  });
}

// ---------- Основной ответ ----------

async function answer(chatId: number, text: string, image: { dataUrl: string } | null) {
  const mode = await getMode(chatId);
  const history = await loadHistory(chatId);
  const userText = text || "Посмотри на фото, подробно опиши и проанализируй его.";

  const current: ChatMessage = image
    ? {
        role: "user",
        content: [
          { type: "text", text: userText },
          { type: "image_url", image_url: { url: image.dataUrl } },
        ],
      }
    : { role: "user", content: userText };

  const payload: ChatMessage[] = [
    { role: "system", content: systemPrompt(mode, Boolean(image)) },
    ...history,
    current,
  ];

  // Пока модель думает, в Telegram показываем «печатает…»
  const typing = setInterval(() => sendTyping(chatId).catch(() => {}), 4000);
  await sendTyping(chatId).catch(() => {});

  try {
    const result = await askAI({
      mode,
      messages: payload,
      needsVision: Boolean(image),
      simple: !image && isSimpleRequest(text),
    });

    // Сохраняем в память: вопрос (фото описываем текстом) и ответ
    await db.insert(messagesTable).values([
      {
        chatId,
        role: "user",
        content: image ? `[Пользователь прислал фото]${text ? ` ${text}` : ""}` : text,
      },
      { chatId, role: "assistant", content: result.text, model: result.model.name },
    ]);

    const footer = `\n\n— ${MODE_INFO[mode].label} · модель: ${result.model.name}`;
    await sendText(chatId, cleanForTelegram(result.text) + footer);
  } catch (err) {
    console.error("[bot] ошибка ответа:", err);
    const reason =
      err instanceof AiError ? err.message : "Не получилось получить ответ. Попробуйте ещё раз через минуту.";
    await sendText(chatId, `😔 ${reason}\n\nМожно повторить вопрос или выбрать другой режим: /mode`);
  } finally {
    clearInterval(typing);
  }
}

// ---------- Точка входа: обработка одного обновления от Telegram ----------

export async function handleUpdate(update: TgUpdate): Promise<void> {
  if (update.callback_query) {
    const cb = update.callback_query;
    await answerCallback(cb.id).catch(() => {});
    const chatId = cb.message?.chat.id;
    if (chatId && cb.data?.startsWith("mode:")) {
      const mode = cb.data.slice(5);
      if (isMode(mode)) await switchMode(chatId, mode);
    }
    return;
  }

  const msg = update.message ?? update.edited_message;
  if (!msg || msg.from?.is_bot) return;

  const chatId = msg.chat.id;
  const rawText = (msg.text ?? msg.caption ?? "").trim();
  const command = rawText.startsWith("/") ? rawText.split(/\s+/)[0].split("@")[0].toLowerCase() : "";

  if (command === "/start") return sendWelcome(chatId);
  if (command === "/help") return sendText(chatId, HELP, { reply_markup: mainKeyboard() });
  if (command === "/mode" || command === "/menu") return sendModeMenu(chatId);
  if (command === "/new" || command === "/clear") return resetChat(chatId);

  if (msg.text) {
    const mode = modeFromLabel(rawText);
    if (mode) return switchMode(chatId, mode);
    if (rawText === NEW_CHAT_LABEL) return resetChat(chatId);
  }

  try {
    const image = await readImage(msg);
    if (!rawText && !image) {
      await sendText(chatId, "Пришлите текст или фото — я отвечу.", { reply_markup: mainKeyboard() });
      return;
    }
    await answer(chatId, rawText, image);
  } catch (err) {
    const reason = err instanceof AiError ? err.message : "Не удалось открыть фото. Попробуйте отправить ещё раз.";
    console.error("[bot] ошибка обработки сообщения:", err);
    await sendText(chatId, `😔 ${reason}`);
  }
}
