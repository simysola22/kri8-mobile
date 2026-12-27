import { pgTable, serial, text, timestamp, uniqueIndex, index, integer } from "drizzle-orm/pg-core";
import { usersTable } from "./users";

export const pushReceiptsTable = pgTable("push_receipts", {
  id: serial("id").primaryKey(),
  userId: integer("user_id").notNull().references(() => usersTable.id, { onDelete: "cascade" }),
  receiptId: text("receipt_id").notNull(),
  token: text("token").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (table) => [
  uniqueIndex("push_receipts_receipt_unique").on(table.receiptId),
  index("push_receipts_created_idx").on(table.createdAt),
]);
