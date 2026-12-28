import { defineConfig } from "drizzle-kit";
import { fileURLToPath } from "node:url";

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  throw new Error("DATABASE_URL, ensure the database is provisioned");
}

export default defineConfig({
  schema: fileURLToPath(new URL("./src/schema/index.ts", import.meta.url)),
  dialect: "postgresql",
  dbCredentials: {
    url: databaseUrl,
  },
});
