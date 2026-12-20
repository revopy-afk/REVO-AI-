import { after } from "next/server";
import { handleUpdate } from "@/lib/bot";
import type { TgUpdate } from "@/lib/telegram";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// Telegram присылает сюда каждое сообщение пользователя
export async function POST(req: Request) {
  const secret = process.env.TELEGRAM_WEBHOOK_SECRET;
  if (secret && req.headers.get("x-telegram-bot-api-secret-token") !== secret) {
    return new Response("forbidden", { status: 403 });
  }

  const update = (await req.json().catch(() => null)) as TgUpdate | null;
  if (!update) return Response.json({ ok: true });

  // Отвечаем Telegram сразу, а сам ответ ИИ готовим в фоне
  after(async () => {
    try {
      await handleUpdate(update);
    } catch (err) {
      console.error("[webhook] ошибка:", err);
    }
  });

  return Response.json({ ok: true });
}

export async function GET() {
  return Response.json({ ok: true, message: "Вебхук бота работает. Сообщения принимаются только от Telegram." });
}
