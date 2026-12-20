import type { Mode } from "./modes";

// ---------- Типы ----------

export type ChatContent =
  | string
  | Array<{ type: "text"; text: string } | { type: "image_url"; image_url: { url: string } }>;

export type ChatMessage = {
  role: "system" | "user" | "assistant";
  content: ChatContent;
};

export type FreeModel = {
  id: string;
  name: string;
  contextLength: number;
  vision: boolean; // умеет смотреть фото
  sizeB: number | null; // примерный размер в миллиардах параметров
};

type OrModel = {
  id: string;
  name?: string;
  context_length?: number;
  pricing?: { prompt?: string; completion?: string; request?: string; image?: string };
  architecture?: { input_modalities?: string[]; output_modalities?: string[] };
};

type OrChatResponse = {
  error?: { code?: number; message?: string; metadata?: { raw?: string } };
  choices?: Array<{ message?: { content?: string | null } }>;
};

export class AiError extends Error {}

class ModelError extends Error {
  constructor(
    message: string,
    public code: number,
  ) {
    super(message);
  }
}

const MODELS_URL = "https://openrouter.ai/api/v1/models";
const CHAT_URL = "https://openrouter.ai/api/v1/chat/completions";
const CACHE_MS = 15 * 60 * 1000; // список бесплатных моделей обновляем раз в 15 минут
const MAX_ATTEMPTS = 6; // сколько моделей пробуем, прежде чем сдаться

// Запасной список — используется, только если OpenRouter не отдал каталог
const FALLBACK_MODELS: FreeModel[] = [
  { id: "google/gemma-4-31b-it:free", name: "Gemma 4 31B", contextLength: 262144, vision: true, sizeB: 31 },
  { id: "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free", name: "Nemotron 3 Nano Omni 30B", contextLength: 256000, vision: true, sizeB: 30 },
  { id: "z-ai/glm-5.3:free", name: "GLM 5.3", contextLength: 1048576, vision: false, sizeB: null },
  { id: "nvidia/nemotron-3-ultra-550b-a55b:free", name: "Nemotron 3 Ultra 550B", contextLength: 1000000, vision: false, sizeB: 550 },
  { id: "nvidia/nemotron-3.5-super-vl:free", name: "Nemotron 3.5 Super VL", contextLength: 1000000, vision: true, sizeB: null },
  { id: "liquid/lfm-3-1.7b:free", name: "LFM 3 1.7B", contextLength: 262144, vision: false, sizeB: 1.7 },
];

// Модели, которые отвечают без цензуры (для режима «Без ограничений»)
const UNCENSORED_RE = /dolphin|hermes|uncensored|abliterat|venice|lumimaid|mythomax|euryale|stheno/i;

// Глобальная память между запросами (переживает горячую перезагрузку в разработке)
type Globals = typeof globalThis & {
  __freeModelsCache?: { models: FreeModel[]; at: number };
  __modelCooldown?: Map<string, number>;
};
const g = globalThis as Globals;
const cooldown = (g.__modelCooldown ??= new Map<string, number>());

// ---------- Загрузка каталога ----------

function authHeaders(): Record<string, string> {
  return { Authorization: `Bearer ${process.env.OPENROUTER_API_KEY ?? ""}` };
}

// Достаём размер модели из названия, например "gemma-4-31b" -> 31
export function parseSizeB(id: string): number | null {
  const match = id.toLowerCase().match(/(?<![a-z\d.])(\d+(?:\.\d+)?)b(?![a-z])/);
  return match ? Number(match[1]) : null;
}

function cleanName(raw: string): string {
  return raw.replace(/\s*\(free\)\s*/i, "").replace(/^[^:]+:\s*/, "").trim();
}

// Бесплатная = либо версия с суффиксом ":free", либо всё стоит 0 (включая плату за запрос)
function isFree(model: OrModel): boolean {
  if (model.id.startsWith("openrouter/")) return false;
  if (model.id.endsWith(":free")) return true;
  const p = model.pricing ?? {};
  return [p.prompt, p.completion, p.request ?? "0", p.image ?? "0"].every((v) => Number(v) === 0);
}

// Берём только модели, которые отвечают текстом (не музыка, не картинки, не аудио)
function isTextOutput(model: OrModel): boolean {
  const outputs = model.architecture?.output_modalities ?? ["text"];
  return outputs.includes("text") && outputs.every((o) => o === "text");
}

export async function getFreeModels(): Promise<FreeModel[]> {
  const cached = g.__freeModelsCache;
  if (cached && Date.now() - cached.at < CACHE_MS) return cached.models;

  try {
    const res = await fetch(MODELS_URL, {
      headers: authHeaders(),
      signal: AbortSignal.timeout(20_000),
      cache: "no-store",
    });
    if (!res.ok) throw new Error(`каталог моделей: HTTP ${res.status}`);
    const json = (await res.json()) as { data?: OrModel[] };
    const models: FreeModel[] = (json.data ?? [])
      .filter(isFree)
      .filter(isTextOutput)
      .map((m) => ({
        id: m.id,
        name: cleanName(m.name ?? m.id),
        contextLength: m.context_length ?? 0,
        vision: (m.architecture?.input_modalities ?? []).includes("image"),
        sizeB: parseSizeB(m.id),
      }));
    if (models.length > 0) {
      g.__freeModelsCache = { models, at: Date.now() };
      return models;
    }
  } catch (err) {
    console.error("[models] не удалось загрузить каталог:", err);
  }

  return cached?.models.length ? cached.models : FALLBACK_MODELS;
}

// ---------- Выбор модели ----------

// Оценка «ума» модели: чем больше, тем лучше
function smartScore(m: FreeModel): number {
  let score = m.sizeB !== null ? Math.min(m.sizeB, 600) / 6 : 18;
  if (/reason|think|pro\b|ultra|max|opus|sonnet|latest|super|plus|glm-5|kimi|deepseek|qwen|gpt|gemini|claude|gemma-4/i.test(m.id)) {
    score += 12;
  }
  if (m.sizeB !== null && m.sizeB < 10) score -= 10;
  if (m.contextLength >= 200000) score += 5;
  return score;
}

// Оценка «скорости»: быстрее — выше. Средние модели (8–20B) обычно самые шустрые и при этом умные
function fastScore(m: FreeModel): number {
  let score = 0;
  if (/flash|lightning|mini|nano|lite|turbo|instant|fast|small|speed|air/i.test(m.id)) score += 30;
  if (m.sizeB === null) {
    score += 5;
  } else if (m.sizeB <= 40) {
    score += 25 - Math.abs(Math.log2(Math.max(m.sizeB, 1)) - Math.log2(12)) * 4;
  } else if (m.sizeB <= 120) {
    score += 10;
  } else {
    score -= 5;
  }
  if (m.sizeB !== null && m.sizeB < 3) score -= 10;
  return score;
}

export function pickOrder(
  models: FreeModel[],
  mode: Mode,
  opts: { needsVision: boolean; simple: boolean },
): FreeModel[] {
  let pool = opts.needsVision ? models.filter((m) => m.vision) : models;
  if (pool.length === 0) return [];

  const useFast = mode === "fast" || (mode === "auto" && opts.simple);
  const score = useFast ? fastScore : smartScore;
  let sorted = [...pool].sort((a, b) => score(b) - score(a));

  if (mode === "unrestricted") {
    sorted = [...sorted.filter((m) => UNCENSORED_RE.test(m.id)), ...sorted.filter((m) => !UNCENSORED_RE.test(m.id))];
  }

  // Модели, которые недавно упали (лимит, ошибка), ставим в конец списка
  const now = Date.now();
  const ready = sorted.filter((m) => (cooldown.get(m.id) ?? 0) <= now);
  const cooled = sorted.filter((m) => (cooldown.get(m.id) ?? 0) > now);
  pool = [...ready, ...cooled];
  return pool;
}

function cooldownFor(code: number): number {
  if (code === 402) return 10 * 60 * 1000; // закончился лимит ключа
  if (code === 429) return 2 * 60 * 1000; // временная перегрузка провайдера
  if (code === 400 || code === 404) return 30 * 60 * 1000; // модель сломана или недоступна
  return 3 * 60 * 1000;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// ---------- Запрос к модели ----------

async function callModel(modelId: string, messages: ChatMessage[]): Promise<string> {
  const res = await fetch(CHAT_URL, {
    method: "POST",
    headers: {
      ...authHeaders(),
      "Content-Type": "application/json",
      "X-Title": "REVO AI Telegram Bot",
    },
    body: JSON.stringify({ model: modelId, messages, max_tokens: 4000, temperature: 0.7 }),
    signal: AbortSignal.timeout(90_000),
  });

  const raw = await res.text();
  let data: OrChatResponse | null = null;
  try {
    data = JSON.parse(raw) as OrChatResponse;
  } catch {
    data = null;
  }

  if (!res.ok || data?.error) {
    const code = data?.error?.code ?? res.status;
    const detail = data?.error?.metadata?.raw ?? data?.error?.message ?? raw.slice(0, 200);
    throw new ModelError(`${code}: ${String(detail).slice(0, 300)}`, code);
  }

  const content = data?.choices?.[0]?.message?.content;
  if (typeof content !== "string" || content.trim() === "") {
    throw new ModelError("пустой ответ модели", 500);
  }
  return content.trim();
}

export type AiResult = { text: string; model: FreeModel };

// Главная функция: выбирает модели по режиму и перебирает их, пока одна не ответит
export async function askAI(opts: {
  mode: Mode;
  messages: ChatMessage[];
  needsVision: boolean;
  simple: boolean;
}): Promise<AiResult> {
  if (!process.env.OPENROUTER_API_KEY) {
    throw new AiError("Не задан ключ OpenRouter. Владельцу бота нужно добавить OPENROUTER_API_KEY.");
  }

  const models = await getFreeModels();
  const order = pickOrder(models, opts.mode, opts);
  if (order.length === 0) {
    throw new AiError("Сейчас нет бесплатной модели, которая понимает фото. Попробуйте позже.");
  }

  // Две попытки: вторая идёт после паузы, потому что бесплатные провайдеры часто перегружены на несколько секунд
  for (let pass = 0; pass < 2; pass++) {
    if (pass === 1) await sleep(5000);
    const current = pickOrder(models, opts.mode, opts);
    for (const model of current.slice(0, MAX_ATTEMPTS)) {
      try {
        const text = await callModel(model.id, opts.messages);
        return { text, model };
      } catch (err) {
        const code = err instanceof ModelError ? err.code : 500;
        console.warn(`[ai] модель ${model.id} не ответила (${code}):`, err instanceof Error ? err.message : err);
        cooldown.set(model.id, Date.now() + cooldownFor(code));
      }
    }
  }

  throw new AiError(
    "Все бесплатные модели сейчас заняты или дневной лимит исчерпан. Подождите 1–2 минуты и отправьте сообщение ещё раз.",
  );
}
