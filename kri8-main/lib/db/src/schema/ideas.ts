import { pgTable, serial, text, timestamp, boolean, integer, date, index, type AnyPgColumn } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";
import { usersTable } from "./users";

export const ideasTable = pgTable("ideas", {
  id: serial("id").primaryKey(),
  userId: integer("user_id").notNull().references(() => usersTable.id, { onDelete: "cascade" }),
  title: text("title").notNull(),
  insight: text("insight"),
  origin: text("origin"),
  notes: text("notes"),
  videoEditingNotes: text("video_editing_notes"),
  createdDate: date("created_date").notNull(),
  usedDate: date("used_date"),
  customDate: date("custom_date"),
  isUsed: boolean("is_used").notNull().default(false),
  parentIdeaId: integer("parent_idea_id").references((): AnyPgColumn => ideasTable.id, { onDelete: "cascade" }),
  branchCount: integer("branch_count").notNull().default(0),
  isProfileVisible: boolean("is_profile_visible").notNull().default(false),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (table) => [
  // Primary list pagination uses a stable descending ID cursor.
  index("idx_ideas_user_id").on(table.userId, table.id),
  // Primary list query: userId + sort by createdAt
  index("idx_ideas_user_created").on(table.userId, table.createdAt),
  // Public profile gallery: user-scoped opt-in and stable ID cursor.
  index("idx_ideas_profile_id").on(table.userId, table.isProfileVisible, table.id),
  // Public profile gallery: user-scoped explicit opt-in ordered by creation time
  index("idx_ideas_profile_gallery").on(table.userId, table.isProfileVisible, table.createdAt),
  // Filter by isUsed status per user
  index("idx_ideas_user_used").on(table.userId, table.isUsed),
  // Branch lookups: find children of a parent idea
  index("idx_ideas_parent").on(table.parentIdeaId),
  // Direct-child branch pagination: owner + parent + stable ID cursor.
  index("idx_ideas_user_parent_id").on(table.userId, table.parentIdeaId, table.id),
  // Calendar month filters use one of three date columns and paginate by ID.
  index("idx_ideas_user_created_date_id").on(table.userId, table.createdDate, table.id),
  index("idx_ideas_user_used_date_id").on(table.userId, table.usedDate, table.id),
  index("idx_ideas_user_custom_date_id").on(table.userId, table.customDate, table.id),
  // Auto-mark-used: find pending ideas with past customDate
  index("idx_ideas_automark").on(table.userId, table.isUsed, table.customDate),
]);

export const insertIdeaSchema = createInsertSchema(ideasTable).omit({
  id: true,
  branchCount: true,
  createdAt: true,
  updatedAt: true,
});
export type InsertIdea = z.infer<typeof insertIdeaSchema>;
export type Idea = typeof ideasTable.$inferSelect;
