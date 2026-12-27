// Follows apps/web/src/lib/color.ts.
export interface IHsv {
  H: number;
  S: number;
  V: number;
}

export function hexToHsv(hex: string): IHsv {
  const numeric = Number.parseInt(hex.slice(1), 16);
  const red = ((numeric >> 16) & 255) / 255;
  const green = ((numeric >> 8) & 255) / 255;
  const blue = (numeric & 255) / 255;
  const max = Math.max(red, green, blue);
  const delta = max - Math.min(red, green, blue);
  const sector =
    delta === 0
      ? 0
      : max === red
        ? ((green - blue) / delta) % 6
        : max === green
          ? (blue - red) / delta + 2
          : (red - green) / delta + 4;
  return { H: (sector * 60 + 360) % 360, S: max === 0 ? 0 : delta / max, V: max };
}

export function hsvToHex({ H: hue, S: saturation, V: value }: IHsv): string {
  const channel = (offset: number) => {
    const position = (offset + hue / 60) % 6;
    const level = value - value * saturation * Math.max(0, Math.min(position, 4 - position, 1));
    return Math.round(level * 255)
      .toString(16)
      .padStart(2, "0");
  };
  return `#${channel(5)}${channel(3)}${channel(1)}`;
}
