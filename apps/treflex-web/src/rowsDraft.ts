// Follows RowsDraft in ProviderSettingsForm.tsx and toEnvironmentDraftRows in
// ProviderInstanceCard.tsx, both in apps/web/src/components/settings.

/** Rows being edited, seeded from a saved list. */
export interface IRowsDraft<V, R> {
  Rows: readonly R[];
  /** The saved value the rows were last checked against. */
  Seen: V;
  /** What the rows last sent. Its echo leaves them alone, so a row isn't replaced mid-edit. */
  Sent: V | undefined;
}

export const seedRows = <V, R>(value: V, toRows: (value: V) => readonly R[]): IRowsDraft<V, R> => ({
  Rows: toRows(value),
  Seen: value,
  Sent: undefined,
});

/** The draft once the saved value is `incoming`, reseeded if something else changed it. */
export function reconcileRows<V, R>(
  draft: IRowsDraft<V, R>,
  incoming: V,
  toRows: (value: V) => readonly R[],
): IRowsDraft<V, R> {
  const now = JSON.stringify(incoming);
  if (JSON.stringify(draft.Seen) === now) return draft;
  const echo = draft.Sent !== undefined && JSON.stringify(draft.Sent) === now;
  return { Rows: echo ? draft.Rows : toRows(incoming), Seen: incoming, Sent: undefined };
}

let nextId = 0;
export const newRowId = () => `row-${nextId++}`;

export interface IArgumentRow {
  Id: string;
  Value: string;
}

export const argumentRow = (value: string): IArgumentRow => ({ Id: newRowId(), Value: value });

/**
 * A row for each argument, keeping the id of a row already showing it. An argument that lost copies
 * gets new rows: nothing says which copy went, and a deleted row's edit mustn't land on another.
 */
export function argumentRows(
  args: readonly string[],
  previous: readonly IArgumentRow[] = [],
): IArgumentRow[] {
  const count = (value: string, values: readonly string[]) =>
    values.filter((candidate) => candidate === value).length;
  const shown = previous.map((row) => row.Value);
  const unclaimed = previous.filter((row) => count(row.Value, shown) <= count(row.Value, args));
  return args.map((value) => {
    const match = unclaimed.findIndex((row) => row.Value === value);
    return match < 0 ? argumentRow(value) : unclaimed.splice(match, 1)[0]!;
  });
}
