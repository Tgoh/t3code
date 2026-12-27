// Follows ProviderEnvironmentSection and the environment fields in
// apps/web/src/components/settings/ProviderInstanceCard.tsx.
import { isSecretReference, type SecretReference } from "@t3tools/contracts";

import type { ProviderClientDefinition } from "./providerFields";
import type { IWireInstance } from "./providerSettings";
import { type IRowsDraft, newRowId, reconcileRows } from "./rowsDraft";

export type ProviderEnvironmentField = NonNullable<
  ProviderClientDefinition["environmentFields"]
>[number];

export type IVariable = NonNullable<IWireInstance["environment"]>[number];

export interface IVariableRow {
  Id: string;
  /** Added here and not saved yet. */
  Added: boolean;
  Variable: IVariable;
}

export type IVariablesDraft = IRowsDraft<readonly IVariable[], IVariableRow>;

const NAME = /^[a-zA-Z_][a-zA-Z0-9_]*$/;

export const newVariableRow = (): IVariableRow => ({
  Id: newRowId(),
  Added: true,
  Variable: { name: "", value: "", sensitive: true },
});

/** A row for each saved variable, keeping the id of the row that already has its name. */
export function variableRows(
  variables: readonly IVariable[],
  previous: readonly IVariableRow[] = [],
): IVariableRow[] {
  const unclaimed = [...previous];
  return variables.map((variable) => {
    const match = unclaimed.findIndex((row) => row.Variable.name === variable.name);
    const [held] = match < 0 ? [] : unclaimed.splice(match, 1);
    return { Id: held?.Id ?? newRowId(), Added: false, Variable: variable };
  });
}

/** The draft once the saved variables are `incoming`, keeping rows added here and never saved. */
export function reconcileVariables(
  draft: IVariablesDraft,
  incoming: readonly IVariable[],
): IVariablesDraft {
  const next = reconcileRows(draft, incoming, (value) => variableRows(value, draft.Rows));
  if (next.Rows === draft.Rows) return next;
  const saved = new Set([...draft.Seen, ...incoming].map((variable) => variable.name));
  const unsaved = draft.Rows.filter((row) => row.Added && !saved.has(row.Variable.name));
  return unsaved.length > 0 ? { ...next, Rows: [...next.Rows, ...unsaved] } : next;
}

/** A blank new row can wait. Any other row with a name that won't do holds back every save. */
export function blocksSave({ Variable: variable }: IVariableRow): boolean {
  const name = variable.name.trim();
  if (NAME.test(name)) return false;
  return (
    name !== "" || variable.value !== "" || !variable.sensitive || variable.valueRedacted === true
  );
}

/** What the rows save, or null while one of them holds it back. */
export function variablesToSave(rows: readonly IVariableRow[]): IVariable[] | null {
  if (rows.some(blocksSave)) return null;
  return rows
    .map((row) => ({ ...row.Variable, name: row.Variable.name.trim() }))
    .filter((variable) => variable.name !== "");
}

const patchRow = (
  rows: readonly IVariableRow[],
  id: string,
  patch: (variable: IVariable) => IVariable,
) => rows.map((row) => (row.Id === id ? { ...row, Variable: patch(row.Variable) } : row));

export const renameVariable = (rows: readonly IVariableRow[], id: string, name: string) =>
  patchRow(rows, id, (variable) => ({ ...variable, name: name.trim() }));

export const setVariableValue = (rows: readonly IVariableRow[], id: string, value: string) =>
  patchRow(rows, id, (variable) => ({ ...variable, value, valueRedacted: false }));

/** Reads the variable from a secret provider, or with null goes back to a typed value. */
export const setVariableSecret = (
  rows: readonly IVariableRow[],
  id: string,
  secret: SecretReference | null,
) =>
  patchRow(rows, id, ({ valueRedacted: _redacted, ...variable }) => ({
    ...variable,
    value: secret ?? "",
  }));

export const toggleSensitive = (rows: readonly IVariableRow[], id: string) =>
  patchRow(rows, id, (variable) => ({
    ...variable,
    sensitive: !variable.sensitive,
    ...(variable.sensitive ? { valueRedacted: false } : {}),
  }));

/** The variables a driver has its own fields for, and the rest. */
export function splitVariables(
  variables: readonly IVariable[] | undefined,
  fields: readonly ProviderEnvironmentField[],
): { Fields: IVariable[]; Rest: IVariable[] } {
  const names = new Set(fields.map((field) => field.name));
  const all = variables ?? [];
  return {
    Fields: all.filter((variable) => names.has(variable.name)),
    Rest: all.filter((variable) => !names.has(variable.name)),
  };
}

/** The variables with one field's value changed, and dropped once it's empty. */
export function withFieldVariable(
  variables: readonly IVariable[] | undefined,
  field: ProviderEnvironmentField,
  value: string | SecretReference | null,
): IVariable[] {
  const held = variables ?? [];
  const next = typeof value === "string" ? value.trim() : value;
  if (next === null || next === "") return held.filter((variable) => variable.name !== field.name);
  const variable: IVariable = {
    name: field.name,
    value: next,
    sensitive: isSecretReference(next) || (field.sensitive ?? true),
  };
  return held.some((candidate) => candidate.name === field.name)
    ? held.map((candidate) => (candidate.name === field.name ? variable : candidate))
    : [...held, variable];
}

export function withVariables(
  instance: IWireInstance,
  variables: readonly IVariable[],
): IWireInstance {
  const { environment: _environment, ...rest } = instance;
  return variables.length > 0 ? { ...rest, environment: [...variables] } : rest;
}
