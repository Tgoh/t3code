// Follows AccountChip in apps/web/src/components/usage/UsageLimitsPooled.tsx.
import { accountInitials } from "./threadLimits";

/** An account's email as two initials, in a colour of its own. */
export function AccountChip(props: { email: string }) {
  const hue = () => {
    let hash = 0;
    for (let index = 0; index < props.email.length; index += 1)
      hash = (hash * 31 + props.email.charCodeAt(index)) | 0;
    return Math.abs(hash) % 360;
  };
  return (
    <span
      role="img"
      aria-label={`Account ${accountInitials(props.email)}`}
      class="inline-flex size-4 shrink-0 items-center justify-center rounded-full text-3xs leading-none font-semibold"
      style={{
        "background-color": `oklch(0.85 0.08 ${hue()})`,
        color: `oklch(0.35 0.1 ${hue()})`,
      }}
    >
      {accountInitials(props.email)}
    </span>
  );
}
