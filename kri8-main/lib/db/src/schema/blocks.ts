import { pgTable, serial, integer, timestamp, uniqueIndex, index, check } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { usersTable } from "./users";

export const blocksTable = pgTable("user_blocks", {
  id: serial("id").primaryKey(),
  blockerId: integer("blocker_id").notNull().references(() => usersTable.id, { onDelete: "cascade" }),
  blockedId: integer("blocked_id").notNull().references(() => usersTable.id, { onDelete: "cascade" }),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (table) => [
  uniqueIndex("user_blocks_pair_unique").on(table.blockerId, table.blockedId),
  index("user_blocks_blocked_idx").on(table.blockedId),
  // Supports blocker-scoped list pagination by descending block ID.
  index("user_blocks_blocker_id_idx").on(table.blockerId, table.id),
  check("user_blocks_no_self", sql`${table.blockerId} <> ${table.blockedId}`),
]);
