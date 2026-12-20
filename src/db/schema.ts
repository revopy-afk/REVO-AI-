import { bigint, index, pgTable, serial, text, timestamp } from "drizzle-orm/pg-core";

// Настройки чата: какой режим выбрал пользователь (auto / smart / fast / unrestricted)
export const botChats = pgTable("bot_chats", {
  chatId: bigint("chat_id", { mode: "number" }).primaryKey(),
  mode: text("mode").notNull().default("auto"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

// История разговора. Память общая для всего чата, поэтому при смене модели бот помнит всё.
export const botMessages = pgTable(
  "bot_messages",
  {
    id: serial("id").primaryKey(),
    chatId: bigint("chat_id", { mode: "number" }).notNull(),
    role: text("role").notNull(), // "user" или "assistant"
    content: text("content").notNull(),
    model: text("model"), // какая модель ответила (для assistant)
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("bot_messages_chat_id_idx").on(table.chatId, table.id)],
);
