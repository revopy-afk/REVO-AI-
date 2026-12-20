// Режимы работы бота. Названия и описания — на русском, их видит пользователь в Telegram.

export const MODES = ["auto", "smart", "fast", "unrestricted"] as const;

export type Mode = (typeof MODES)[number];

export const MODE_INFO: Record<Mode, { label: string; description: string }> = {
  auto: {
    label: "🤖 Авто",
    description: "Бот сам выбирает модель: для простых вопросов — быструю, для сложных — самую умную.",
  },
  smart: {
    label: "🧠 Самый умный",
    description: "Сложные задачи, код, анализ и рассуждения. Ответ дольше, но точнее.",
  },
  fast: {
    label: "⚡ Самый быстрый",
    description: "Короткие ответы за несколько секунд. Подходит для простых вопросов.",
  },
  unrestricted: {
    label: "🔓 Без ограничений",
    description: "Прямые ответы без лишних отказов и морализаторства.",
  },
};

export const NEW_CHAT_LABEL = "🗑 Новый разговор";

export function isMode(value: string): value is Mode {
  return (MODES as readonly string[]).includes(value);
}

// Если пользователь нажал кнопку с названием режима — возвращаем режим
export function modeFromLabel(text: string): Mode | null {
  const clean = text.trim();
  for (const mode of MODES) {
    if (MODE_INFO[mode].label === clean) return mode;
  }
  return null;
}
