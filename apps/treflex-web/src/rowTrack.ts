const MAX_TRACK_PX = 8_000_000;

export interface IRowTrack {
  /** The scrollable height of the rows. */
  Track: number;
  /** The last row that can be first in the view; from there on, rows scroll by their own height. */
  MaxFirst: number;
  /** Track pixels for one pixel of an unwrapped row. */
  Scale: number;
}

/** Chromium caps a scroller near 33 million pixels, so millions of rows share a shorter track. */
export function rowTrack(rows: number, viewPx: number, rowPx: number): IRowTrack {
  const Track = Math.min(MAX_TRACK_PX, Math.max(0, rows) * rowPx);
  const MaxFirst = Math.max(0, rows - Math.floor(viewPx / rowPx));
  const Scale = MaxFirst === 0 ? 1 : Math.max(1, Track - viewPx) / (MaxFirst * rowPx);
  return { Track, MaxFirst, Scale };
}
