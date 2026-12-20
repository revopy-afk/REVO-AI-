import { BotPanel } from "./bot-panel";

export const dynamic = "force-dynamic";

export default function HomePage() {
  return (
    <main className="mx-auto min-h-screen max-w-3xl px-6 py-12">
      <header className="mb-8">
        <p className="m-0 text-sm uppercase tracking-[0.08em] text-slate-600">Бот в Telegram</p>
        <h1 className="mt-3 text-[clamp(2rem,5vw,3rem)] font-semibold leading-[1.1] text-slate-950">
          REVO AI — умный бот на бесплатных моделях
        </h1>
        <p className="mt-4 text-base text-slate-700">
          Бот сам выбирает лучшую бесплатную ИИ-модель, помнит весь разговор, понимает фото и работает без вашего компьютера.
        </p>
      </header>
      <BotPanel />
    </main>
  );
}
