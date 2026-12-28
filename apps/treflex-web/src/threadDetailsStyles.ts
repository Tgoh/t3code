export const TINT = "bg-[color-mix(in_srgb,var(--foreground)_3.5%,transparent)]";
export const ROW_BASE =
  "flex h-8 min-w-0 items-center gap-2.5 border border-transparent text-left text-[0.8125rem] font-medium text-[color-mix(in_srgb,var(--foreground)_80%,transparent)] [&>svg]:size-4 [&>svg]:flex-none [&>svg.brand-icon]:text-foreground [&>svg:not(.brand-icon)]:text-muted-foreground";
export const ACTION =
  "cursor-pointer bg-transparent hover:not-disabled:not-aria-disabled:bg-[color-mix(in_srgb,var(--foreground)_3.5%,transparent)] disabled:cursor-default disabled:opacity-64 aria-disabled:cursor-default aria-disabled:opacity-64";
export const ROW = `${ROW_BASE} ${ACTION} w-full rounded-[8px] px-2.5 py-0`;
export const INERT_ROW = `${ROW_BASE} w-full cursor-default rounded-[8px] px-2.5 py-0`;
export const LABEL = "min-w-0 flex-1 truncate";
export const ICON_ACTION =
  "-mr-1.5 inline-flex size-6 flex-none cursor-pointer items-center justify-center rounded-[6px] border-0 bg-transparent text-muted-foreground hover:bg-[color-mix(in_srgb,var(--foreground)_3.5%,transparent)] hover:text-foreground [&_svg]:size-4";
export const UNDIVIDED_SECTION = "flex flex-col px-2 pt-2 pb-2.5";
export const SECTION = `${UNDIVIDED_SECTION} border-[color-mix(in_srgb,var(--border)_65%,transparent)] not-first:border-t`;
export const SUB_HEADING =
  "m-0 mb-1 flex min-h-8 items-center px-2.5 text-[0.6875rem] font-medium text-muted-foreground select-none";
