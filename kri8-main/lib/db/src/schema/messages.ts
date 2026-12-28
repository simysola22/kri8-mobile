import { pgTable, serial, text, timestamp, integer, boolean, index } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";
import { usersTable } from "./users";

export const messagesTable = pgTable("messages", {
  id: serial("id").primaryKey(),
  senderId: integer("sender_id").notNull().references(() => usersTable.id, { onDelete: "cascade" }),
  receiverId: integer("receiver_id").notNull().references(() => usersTable.id, { onDelete: "cascade" }),
  content: text("content").notNull(),
  isRead: boolean("is_read").notNull().default(false),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (table) => [
  index("idx_messages_conversation").on(table.senderId, table.receiverId, table.createdAt),
  // Latest-message lateral lookup sorts by createdAt and ID for deterministic ties.
  index("idx_messages_conversation_latest").on(table.senderId, table.receiverId, table.createdAt, table.id),
  // Message history pages sort and cursor by ID within a sender/recipient pair.
  index("idx_messages_conversation_id").on(table.senderId, table.receiverId, table.id),
  // Unread-count lookup is scoped to one sender/recipient pair.
  index("idx_messages_unread_conversation").on(table.receiverId, table.senderId, table.isRead),
  index("idx_messages_unread").on(table.receiverId, table.isRead),
  index("idx_messages_receiver").on(table.receiverId, table.createdAt),
  index("idx_messages_sender").on(table.senderId, table.createdAt),
]);

export const insertMessageSchema = createInsertSchema(messagesTable).omit({
  id: true,
  createdAt: true,
});
export type InsertMessage = z.infer<typeof insertMessageSchema>;
export type Message = typeof messagesTable.$inferSelect;
