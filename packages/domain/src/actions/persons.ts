import * as z from "zod";
import { f } from "../ontology/fields.ts";
import { defineAction, type FactChange } from "./define.ts";

const personInput = z.strictObject({ personId: f.id().schema, displayName: f.text().schema });

/**
 * Creates a person, who can then own plans and be a member of others (FR-001). A person is
 * no plan's fact, so it runs on no plan state; a taken id is refused by the store (`id.taken`).
 */
export const createPerson = defineAction<null, z.infer<typeof personInput>>({
  name: "createPerson",
  input: personInput,
  preconditions: () => null,
  apply: (_state, input): FactChange[] => [
    { op: "insert", type: "Person", row: { id: input.personId, displayName: input.displayName } },
  ],
});
