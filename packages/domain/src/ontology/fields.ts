import * as z from "zod";
import { money as toMoney, type Money } from "../money/money.ts";
import { isoDate, utcTimestamp, yearMonth, type IsoDate, type YearMonth } from "../time/time.ts";

/**
 * Field builders for the ontology (constitution III, research R5). Each field carries its
 * runtime validator and the storage column it maps to, so the database schema and every
 * write path derive from one declaration.
 */
export type ColumnType =
  | "uuid"
  | "text"
  | "boolean"
  | "integer"
  | "money"
  | "date"
  | "month"
  | "timestamp"
  | "enum"
  | "json";

export interface FieldSpec<T> {
  readonly column: ColumnType;
  readonly schema: z.ZodType<T>;
  readonly optional: boolean;
  /** The Object Type a `uuid` field refers to. */
  readonly ref?: string;
  /** The allowed values of an `enum` field. */
  readonly values?: readonly string[];
}

const field = <T>(column: ColumnType, schema: z.ZodType<T>): FieldSpec<T> => ({
  column,
  schema,
  optional: false,
});

const fromParser = <T>(parse: (text: string) => T): z.ZodType<T> =>
  z.string().transform((text, ctx) => {
    try {
      return parse(text);
    } catch (error) {
      ctx.addIssue({ code: "custom", message: (error as Error).message });
      return z.NEVER;
    }
  });

export const f = {
  id: (): FieldSpec<string> => field("uuid", z.uuid()),
  text: (): FieldSpec<string> => field("text", z.string().min(1)),
  bool: (): FieldSpec<boolean> => field("boolean", z.boolean()),
  int: (): FieldSpec<number> => field("integer", z.int()),
  money: (): FieldSpec<Money> =>
    field(
      "money",
      z
        .number()
        .refine(Number.isSafeInteger, "not a safe integer number of milliunits")
        .transform(toMoney),
    ),
  positiveMoney: (): FieldSpec<Money> =>
    field(
      "money",
      z
        .number()
        .refine(Number.isSafeInteger, "not a safe integer number of milliunits")
        .refine((value) => value > 0, "must be greater than zero")
        .transform(toMoney),
    ),
  nonNegativeMoney: (): FieldSpec<Money> =>
    field(
      "money",
      z
        .number()
        .refine(Number.isSafeInteger, "not a safe integer number of milliunits")
        .refine((value) => value >= 0, "must not be negative")
        .transform(toMoney),
    ),
  date: (): FieldSpec<IsoDate> => field("date", fromParser(isoDate)),
  month: (): FieldSpec<YearMonth> => field("month", fromParser(yearMonth)),
  /**
   * Any ISO 8601 time with an offset, held in one form (UTC, milliseconds, `Z`), the one Postgres
   * hands back as normalised: two spellings of one instant are one value (T043 F1).
   */
  timestamp: (): FieldSpec<string> =>
    field("timestamp", z.iso.datetime({ offset: true }).transform(utcTimestamp)),
  enum: <const V extends readonly [string, ...string[]]>(values: V): FieldSpec<V[number]> => ({
    ...field("enum", z.enum(values)),
    values,
  }),
  ref: (target: string): FieldSpec<string> => ({ ...field("uuid", z.uuid()), ref: target }),
  json: <T>(schema: z.ZodType<T>): FieldSpec<T> => field("json", schema),
};

/** A field that may be absent; absence is stored as null. */
export function optional<T>(spec: FieldSpec<T>): FieldSpec<T | null> {
  return {
    ...spec,
    optional: true,
    schema: spec.schema.nullish().transform((value) => value ?? null),
  };
}
