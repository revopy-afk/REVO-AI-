import { getFreeModels, pickOrder } from "@/lib/openrouter";
import { tgCall } from "@/lib/telegram";

export const dynamic = "force-dynamic";

// Показывает на сайте, всё ли настроено: токены, подключение и список моделей
export async function GET() {
  const tokenOk = Boolean(process.env.TELEGRAM_BOT_TOKEN);
  const keyOk = Boolean(process.env.OPENROUTER_API_KEY);

  let bot: { name: string; username: string } | null = null;
  let webhook: { url: string; pending: number; lastError: string | null } | null = null;
  let botError: string | null = null;

  if (tokenOk) {
    try {
      const me = await tgCall<{ first_name: string; username: string }>("getMe");
      bot = { name: me.first_name, username: me.username };
      const info = await tgCall<{ url: string; pending_update_count: number; last_error_message?: string }>(
        "getWebhookInfo",
      );
      webhook = {
        url: info.url,
        pending: info.pending_update_count,
        lastError: info.last_error_message ?? null,
      };
    } catch (err) {
      botError = err instanceof Error ? err.message : "неизвестная ошибка";
    }
  }

  const models = keyOk ? await getFreeModels().catch(() => []) : [];
  const ranked = pickOrder(models, "smart", { needsVision: false, simple: false }).slice(0, 12);

  return Response.json({
    tokenOk,
    keyOk,
    bot,
    botError,
    webhook,
    models: {
      total: models.length,
      withVision: models.filter((m) => m.vision).length,
      top: ranked.map((m) => ({ name: m.name, id: m.id, vision: m.vision })),
    },
  });
}
