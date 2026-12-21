import { randomUUID } from "node:crypto";
import path from "node:path";
import { parseArgs } from "node:util";
import { openDatabase } from "@ynab-v2/store";
import { migrate, reconcileCommand, snapshot, type CommandResult } from "./cli.ts";
import { createYnabReader, readMigrationConfig } from "./ynab-client.ts";

/** Entry point: parses the arguments and wires the real YNAB and the local database. */

const localData = path.join(import.meta.dirname, "..", "..", "..", "local-data");
const usage = [
  "usage: pnpm migrate --ynab-plan <id> [--owner-name <name>] [--time-zone <IANA zone>]",
  "       pnpm ynab-snapshot --ynab-plan <id> --out <export folder>",
  "       pnpm reconcile --ynab-plan <id> --export <export folder> [--resend-imports]",
].join("\n");

function report(result: CommandResult): number {
  if (result.stdout !== "") process.stdout.write(`${result.stdout}\n`);
  if (result.stderr !== "") process.stderr.write(`${result.stderr}\n`);
  return result.code;
}

async function main(argv: readonly string[]): Promise<number> {
  const [command, ...rest] = argv;
  const { values } = parseArgs({
    args: rest,
    options: {
      "ynab-plan": { type: "string" },
      "owner-name": { type: "string" },
      "time-zone": { type: "string" },
      out: { type: "string" },
      export: { type: "string" },
      "resend-imports": { type: "boolean" },
    },
  });
  const ynabPlanId = values["ynab-plan"];
  if (ynabPlanId === undefined) {
    process.stderr.write(`${usage}\n`);
    return 1;
  }
  const reader = createYnabReader(readMigrationConfig(process.env));
  if (command === "ynab-snapshot" && values.out !== undefined) {
    // pnpm runs this from the package folder; INIT_CWD is where the command was typed.
    const outDir = path.resolve(process.env["INIT_CWD"] ?? process.cwd(), values.out);
    return report(await snapshot({ ynabPlanId, outDir }, { reader }));
  }
  if (command === "reconcile" && values.export !== undefined) {
    const exportDir = path.resolve(process.env["INIT_CWD"] ?? process.cwd(), values.export);
    const database = await openDatabase(path.join(localData, "db"));
    try {
      return report(
        await reconcileCommand(
          { ynabPlanId, exportDir, resendImports: values["resend-imports"] === true },
          { reader, db: database.db, clock: () => new Date() },
        ),
      );
    } finally {
      await database.client.close();
    }
  }
  if (command !== "migrate") {
    process.stderr.write(`${usage}\n`);
    return 1;
  }
  const database = await openDatabase(path.join(localData, "db"));
  try {
    const result = await migrate(
      {
        ynabPlanId,
        // The plan's zone; this machine's unless given (FR-014).
        timeZone: values["time-zone"] ?? Intl.DateTimeFormat().resolvedOptions().timeZone,
        ...(values["owner-name"] === undefined ? {} : { ownerName: values["owner-name"] }),
      },
      {
        reader,
        db: database.db,
        clock: () => new Date(),
        newId: randomUUID,
      },
    );
    return report(result);
  } finally {
    await database.client.close();
  }
}

process.exitCode = await main(process.argv.slice(2));
