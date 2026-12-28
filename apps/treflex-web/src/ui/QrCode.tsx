// Follows apps/web/src/components/ui/qr-code.tsx.
import { QrCode as Encoder } from "@t3tools/shared/qrCode";

function pathOf(code: ReturnType<typeof Encoder.encodeText>, margin: number): string {
  const commands: string[] = [];
  for (let y = 0; y < code.size; y += 1) {
    let start = -1;
    for (let x = 0; x <= code.size; x += 1) {
      const dark = x < code.size && code.getModule(x, y);
      if (dark && start === -1) start = x;
      if (dark || start === -1) continue;
      commands.push(`M${start + margin} ${y + margin}h${x - start}v1H${start + margin}z`);
      start = -1;
    }
  }
  return commands.join("");
}

/** Black on white in either colour scheme, since many scanners can't read an inverted code. */
export function QrCode(props: { value: string; size: number; title: string; margin?: number }) {
  const margin = () => props.margin ?? 1;
  const code = () => Encoder.encodeText(props.value, Encoder.Ecc.MEDIUM);
  const box = () => code().size + margin() * 2;
  return (
    <svg
      data-broadcast-private
      xmlns="http://www.w3.org/2000/svg"
      viewBox={`0 0 ${box()} ${box()}`}
      width={props.size}
      height={props.size}
      shape-rendering="crispEdges"
      role="img"
      aria-label={props.title}
    >
      <rect width={box()} height={box()} fill="#fff" />
      <path d={pathOf(code(), margin())} fill="#000" />
    </svg>
  );
}
