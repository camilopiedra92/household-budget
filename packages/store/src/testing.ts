import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { onTestFinished } from "vitest";
import { openDatabase } from "./db.ts";

// Migrated once per test file, at import: Vitest collects imports outside each test's timeout,
// so no test pays the boot.
const template = await openDatabase();

/**
 * A migrated in-memory database for one test, cloned from the template. Booting and migrating a
 * fresh database took ~420 ms and a clone ~90 ms (measured 2026-12-12); every test paying the
 * boot left the suite's first tests past their 5 s budget on a loaded machine.
 */
export async function freshDatabase() {
  const client = await template.client.clone();
  // PGlite types clone() as its interface; it returns PGlite.create(), the class drizzle takes.
  if (!(client instanceof PGlite)) throw new Error("PGlite.clone() returned no PGlite");
  // Each clone holds ~200 MB (measured by review, 2026-12-12): closed with its test, not its file.
  onTestFinished(() => client.close());
  return { client, db: drizzle({ client }) };
}
