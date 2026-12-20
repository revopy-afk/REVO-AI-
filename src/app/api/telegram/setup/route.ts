import { tgCall } from "@/lib/telegram";
import { handleUpdate } from "@/lib/bot";
import type { TgUpdate } from "@/lib/telegram";

export const dynamic = "force-dynamic";

const g = globalThis as unknown as {
  __tgPollingStarted?: boolean;
  __tgOffset?: number;
};

async function startPolling() {
  if (g.__tgPollingStarted) return;
  g.__tgPollingStarted = true;

  try {
    await tgCall("deleteWebhook");
  } catch {}

  const loop = async () => {
    try {
      const payload: Record<string, unknown> = {
        timeout: 0,
        allowed_updates: ["message", "edited_message", "callback_query"],
      };
      if (g.__tgOffset !== undefined) payload.offset = g.__tgOffset;

      const updates = await tgCall<TgUpdate[]>("getUpdates", payload);

      if (Array.isArray(updates)) {
        for (const update of updates) {
          const upd = update as TgUpdate & { update_id?: number };
          if (typeof upd.update_id === "number") {
            g.__tgOffset = upd.update_id + 1;
          }
          try {
            await handleUpdate(update);
          } catch (err) {
            console.error("[polling ошибка:", err);
          }
        }
      }
    } catch {
    } finally {
      setTimeout(loop, 1500);
    }
  };

  loop();
}

export async function GET() {
  try {
    await startPolling();
    const info = await tgCall("getWebhookInfo");

    return Response.json({
      ok: true,
      message: "Бот подключён (режим опроса). Откройте его в Telegram и напишите «Привет».",
      info,
    });
  } catch (err) {
    const text = err instanceof Error ? err.message : "неизвестная ошибка";
    return Response.json(
      { ok: false, message: `Не получилось подключить бота: ${text}` },
      { status: 500 },
    );
  }
}