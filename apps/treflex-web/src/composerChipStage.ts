/** What the permissions chip shows: its icon and label, its icon, or a "more" button in its place. */
export type IChipStage = "label" | "icon" | "more";

const ICON_WIDTH = 32;

export const chipStage = (room: number, labelled: number): IChipStage =>
  room >= labelled ? "label" : room >= ICON_WIDTH ? "icon" : "more";

const pixels = (value: string) => Number.parseFloat(value) || 0;

/** How wide `element` would be with none of its text cut off. */
function naturalWidth(element: Element): number {
  const cut = (held: Element) => Math.max(0, held.scrollWidth - held.clientWidth);
  const labels = Array.from(element.querySelectorAll(".text-ellipsis"));
  return (
    element.getBoundingClientRect().width +
    Math.max(
      cut(element),
      labels.reduce((sum, label) => sum + cut(label), 0),
    )
  );
}

/** The width `chip`'s row leaves it once everything beside it shows in full. */
function roomFor(chip: HTMLElement, row: HTMLElement): number {
  const style = getComputedStyle(row);
  let room = row.clientWidth - pixels(style.paddingLeft) - pixels(style.paddingRight);
  let shown = 0;
  for (const child of row.children) {
    const held = getComputedStyle(child);
    if (held.display === "none") continue;
    shown += 1;
    room -= pixels(held.marginLeft) + pixels(held.marginRight);
    if (child !== chip && pixels(held.flexGrow) === 0) room -= naturalWidth(child);
  }
  return room - pixels(style.columnGap) * Math.max(0, shown - 1);
}

/** Reports the stage `chip` has room for, now and whenever its row or label changes. */
export function watchChipStage(
  chip: HTMLElement,
  onStage: (stage: IChipStage) => void,
): (() => void) | undefined {
  const row = chip.parentElement;
  const label = chip.querySelector<HTMLElement>("[data-chip-label]");
  if (row === null || label === null) return undefined;
  const measure = () => {
    if (chip.offsetWidth === 0) return;
    const style = getComputedStyle(chip);
    const labelled =
      pixels(style.paddingLeft) +
      pixels(style.paddingRight) +
      (chip.querySelector("svg")?.getBoundingClientRect().width ?? 0) +
      pixels(style.columnGap) +
      label.scrollWidth;
    onStage(chipStage(roomFor(chip, row), labelled));
  };
  const resized = new ResizeObserver(measure);
  const observe = () => {
    resized.disconnect();
    for (const element of [row, label, ...row.children]) resized.observe(element);
  };
  const changed = new MutationObserver(observe);
  changed.observe(row, { childList: true });
  observe();
  return () => {
    resized.disconnect();
    changed.disconnect();
  };
}
