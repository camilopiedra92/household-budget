import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";

const migrationsFolder = path.join(import.meta.dirname, "..", "drizzle");

/**
 * Opens a Postgres database (PGlite: in memory, or on disk under `dataDir`) and brings it to
 * the latest committed migration. The managed production Postgres arrives with feature 002.
 */
export async function openDatabase(dataDir?: string) {
  const client = new PGlite(dataDir);
  const db = drizzle({ client });
  await migrate(db, { migrationsFolder });
  const migrateAgain = async (): Promise<void> => {
    await migrate(db, { migrationsFolder });
  };
  return { client, db, migrateAgain };
}
