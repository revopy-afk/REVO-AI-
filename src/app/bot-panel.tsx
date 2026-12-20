"use client";

import { useCallback, useEffect, useState } from "react";

type Status = {
  tokenOk: boolean;
  keyOk: boolean;
  bot: { name: string; username: string } | null;
  botError: string | null;
  webhook: { url: string; pending: number; lastError: string | null } | null;
  models: {
    total: number;
    withVision: number;
    top: Array<{ name: string; id: string; vision: boolean }>;
  };
};

function Badge({ ok, yes, no }: { ok: boolean; yes: string; no: string }) {
  return (
    <span
      className={`inline-block rounded-full px-3 py-1 text-sm font-medium ${
        ok ? "bg-emerald-100 text-emerald-800" : "bg-rose-100 text-rose-800"
      }`}
    >
      {ok ? `✅ ${yes}` : `❌ ${no}`}
    </span>
  );
}

export function BotPanel() {
  const [status, setStatus] = useState<Status | null>(null);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/bot/status", { cache: "no-store" });
      setStatus((await res.json()) as Status);
    } catch {
      setMessage({ ok: false, text: "Не удалось получить статус. Обновите страницу." });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function connectBot() {
    setLoading(true);
    setMessage(null);
    try {
      const res = await fetch("/api/telegram/setup", { cache: "no-store" });
      const data = (await res.json()) as { ok: boolean; message: string };
      setMessage({ ok: data.ok, text: data.message });
      await load();
    } catch {
      setMessage({ ok: false, text: "Не получилось подключить бота. Попробуйте ещё раз." });
      setLoading(false);
    }
  }

  const connected = Boolean(status?.webhook?.url);

  return (
    <div className="space-y-6">
      <section className="rounded-3xl bg-white p-6 shadow-[0_24px_60px_rgba(16,24,40,0.10)] sm:p-8">
        <h2 className="text-xl font-semibold text-slate-900">Проверка настроек</h2>
        <p className="mt-1 text-sm text-slate-600">Здесь видно, всё ли готово. Если есть красный значок — смотрите шаги ниже.</p>

        <div className="mt-5 grid gap-3 sm:grid-cols-2">
          <div className="flex items-center justify-between rounded-2xl border border-slate-200 p-4">
            <span className="text-sm text-slate-700">Токен бота</span>
            <Badge ok={Boolean(status?.tokenOk)} yes="добавлен" no="не добавлен" />
          </div>
          <div className="flex items-center justify-between rounded-2xl border border-slate-200 p-4">
            <span className="text-sm text-slate-700">Ключ OpenRouter</span>
            <Badge ok={Boolean(status?.keyOk)} yes="добавлен" no="не добавлен" />
          </div>
          <div className="flex items-center justify-between rounded-2xl border border-slate-200 p-4">
            <span className="text-sm text-slate-700">Бот подключён к Telegram</span>
            <Badge ok={connected} yes="подключён" no="не подключён" />
          </div>
          <div className="flex items-center justify-between rounded-2xl border border-slate-200 p-4">
            <span className="text-sm text-slate-700">Бесплатных моделей найдено</span>
            <span className="text-sm font-semibold text-slate-900">
              {status ? `${status.models.total} (с фото: ${status.models.withVision})` : "…"}
            </span>
          </div>
        </div>

        {status?.bot && (
          <p className="mt-4 text-sm text-slate-700">
            Бот: <span className="font-semibold">{status.bot.name}</span> —{" "}
            <a className="text-indigo-600 underline" href={`https://t.me/${status.bot.username}`} target="_blank" rel="noreferrer">
              открыть в Telegram (@{status.bot.username})
            </a>
          </p>
        )}
        {status?.botError && <p className="mt-3 text-sm text-rose-700">Ошибка Telegram: {status.botError}</p>}
        {status?.webhook?.lastError && (
          <p className="mt-3 text-sm text-rose-700">Последняя ошибка Telegram: {status.webhook.lastError}</p>
        )}

        <div className="mt-6 flex flex-wrap gap-3">
          <button
            onClick={connectBot}
            disabled={loading || !status?.tokenOk}
            className="rounded-2xl bg-indigo-600 px-5 py-3 text-sm font-semibold text-white shadow hover:bg-indigo-700 disabled:cursor-not-allowed disabled:bg-slate-400"
          >
            {loading ? "Подождите…" : connected ? "Подключить заново" : "1. Подключить бота к Telegram"}
          </button>
          <button
            onClick={load}
            disabled={loading}
            className="rounded-2xl border border-slate-300 bg-white px-5 py-3 text-sm font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-60"
          >
            Обновить статус
          </button>
        </div>

        {message && (
          <p className={`mt-4 rounded-2xl p-4 text-sm ${message.ok ? "bg-emerald-50 text-emerald-800" : "bg-rose-50 text-rose-800"}`}>
            {message.text}
          </p>
        )}
      </section>

      <section className="rounded-3xl bg-white p-6 shadow-[0_24px_60px_rgba(16,24,40,0.10)] sm:p-8">
        <h2 className="text-xl font-semibold text-slate-900">Что делать, шаг за шагом</h2>
        <ol className="mt-4 list-decimal space-y-3 pl-5 text-sm leading-relaxed text-slate-700">
          <li>Нажмите кнопку «1. Подключить бота к Telegram». Она один раз говорит Telegram, куда присылать сообщения.</li>
          <li>
            Откройте бота в Telegram по ссылке выше и нажмите «Старт» (или напишите /start).
          </li>
          <li>Напишите вопрос обычным текстом — бот ответит.</li>
          <li>Чтобы бот посмотрел картинку, отправьте фото (можно с подписью-вопросом).</li>
          <li>Нужный режим выбирайте кнопками внизу или командой /mode.</li>
          <li>Начать разговор заново можно командой /new — тогда память очистится.</li>
          <li>Сайт должен работать постоянно, тогда бот отвечает даже когда ваш компьютер выключен.</li>
        </ol>
      </section>

      <section className="rounded-3xl bg-white p-6 shadow-[0_24px_60px_rgba(16,24,40,0.10)] sm:p-8">
        <h2 className="text-xl font-semibold text-slate-900">Режимы</h2>
        <ul className="mt-4 space-y-3 text-sm text-slate-700">
          <li>
            <span className="font-semibold">🤖 Авто</span> — бот сам выбирает модель: простые вопросы идут на быструю, сложные на самую умную.
          </li>
          <li>
            <span className="font-semibold">🧠 Самый умный</span> — лучшие бесплатные модели для сложных задач, кода и анализа.
          </li>
          <li>
            <span className="font-semibold">⚡ Самый быстрый</span> — короткие ответы за несколько секунд.
          </li>
          <li>
            <span className="font-semibold">🔓 Без ограничений</span> — прямые ответы без лишних отказов и морали.
          </li>
        </ul>
        <p className="mt-4 text-sm text-slate-600">
          Во всех режимах бот помнит весь разговор. Если модель занята или лимит закончился, бот сам переходит к следующей.
        </p>
      </section>

      {status && status.models.top.length > 0 && (
        <section className="rounded-3xl bg-white p-6 shadow-[0_24px_60px_rgba(16,24,40,0.10)] sm:p-8">
          <h2 className="text-xl font-semibold text-slate-900">Модели, которые бот использует</h2>
          <p className="mt-1 text-sm text-slate-600">Сортировка от самых сильных. Список обновляется сам.</p>
          <ul className="mt-4 grid gap-2 sm:grid-cols-2">
            {status.models.top.map((m) => (
              <li key={m.id} className="flex items-center justify-between rounded-xl bg-slate-50 px-3 py-2 text-sm">
                <span className="truncate text-slate-800">{m.name}</span>
                {m.vision && <span className="ml-2 shrink-0 text-xs text-emerald-700">📷 фото</span>}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
