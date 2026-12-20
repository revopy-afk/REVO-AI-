// Минимальный клиент Telegram Bot API (без сторонних библиотек)

export type TgPhotoSize = { file_id: string; width: number; height: number; file_size?: number };

export type TgMessage = {
  message_id: number;
  chat: { id: number };
  from?: { id: number; is_bot?: boolean; first_name?: string };
  text?: string;
  caption?: string;
  photo?: TgPhotoSize[];
  document?: { file_id: string; mime_type?: string; file_name?: string };
};

export type TgUpdate = {
  update_id: number;
  message?: TgMessage;
  edited_message?: TgMessage;
  callback_query?: {
    id: string;
    data?: string;
    from: { id: number };
    message?: TgMessage;
  };
};

const API = "https://api.telegram.org";

export function getToken(): string {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token) throw new Error("Не задан TELEGRAM_BOT_TOKEN");
  return token;
}

export async function tgCall<T = unknown>(method: string, body: Record<string, unknown> = {}): Promise<T> {
  const res = await fetch(`${API}/bot${getToken()}/${method}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(30_000),
  });
  const json = (await res.json().catch(() => null)) as { ok: boolean; result?: T; description?: string } | null;
  if (!json?.ok) {
    throw new Error(`Telegram ${method}: ${json?.description ?? `HTTP ${res.status}`}`);
  }
  return json.result as T;
}

// Telegram принимает сообщения до 4096 символов — режем длинные ответы по строкам
export function splitText(text: string, max = 3900): string[] {
  const parts: string[] = [];
  let rest = text.trim();
  while (rest.length > max) {
    let cut = rest.lastIndexOf("\n", max);
    if (cut < max * 0.5) cut = rest.lastIndexOf(" ", max);
    if (cut < 1) cut = max;
    parts.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest) parts.push(rest);
  return parts.length ? parts : ["…"];
}

export async function sendText(chatId: number, text: string, extra: Record<string, unknown> = {}) {
  const parts = splitText(text);
  for (let i = 0; i < parts.length; i++) {
    await tgCall("sendMessage", {
      chat_id: chatId,
      text: parts[i],
      link_preview_options: { is_disabled: true },
      ...(i === parts.length - 1 ? extra : {}),
    });
  }
}

export async function sendTyping(chatId: number) {
  await tgCall("sendChatAction", { chat_id: chatId, action: "typing" });
}

export async function answerCallback(callbackId: string, text?: string) {
  await tgCall("answerCallbackQuery", { callback_query_id: callbackId, ...(text ? { text } : {}) });
}

// Скачиваем файл из Telegram (фото или картинка-документ) и возвращаем его содержимое
export async function downloadFile(fileId: string): Promise<{ buffer: Buffer; mime: string }> {
  const file = await tgCall<{ file_path: string }>("getFile", { file_id: fileId });
  const res = await fetch(`${API}/file/bot${getToken()}/${file.file_path}`, {
    signal: AbortSignal.timeout(60_000),
  });
  if (!res.ok) throw new Error(`Не удалось скачать файл из Telegram (HTTP ${res.status})`);
  const buffer = Buffer.from(await res.arrayBuffer());
  const lower = file.file_path.toLowerCase();
  const mime = lower.endsWith(".png")
    ? "image/png"
    : lower.endsWith(".webp")
      ? "image/webp"
      : lower.endsWith(".gif")
        ? "image/gif"
        : "image/jpeg";
  return { buffer, mime };
}
