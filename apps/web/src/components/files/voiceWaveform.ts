import { recentRecordingPeaks, recordingPeaks } from "@t3tools/client-runtime/voice-input";
import { useEffect, useState } from "react";

export function useVoiceSource(
  name: string,
  duration: number | null | undefined,
  file: File | null | undefined,
  src: string | undefined,
) {
  const cached = recentRecordingPeaks(name);
  const [preview, setPreview] = useState<{
    source: File | string;
    url: string;
    peaks: number[];
  } | null>(null);
  const source = file ?? src;
  const compressed = name.endsWith(".m4a");
  const stream =
    typeof source === "string" && (compressed || cached !== undefined || (duration ?? 0) > 60);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- owns the local playback URL and aborts history reads on unmount
  useEffect(() => {
    if (duration == null || !source || stream) return;
    const controller = new AbortController();
    let url: string | undefined;
    async function load(input: File | string) {
      const blob =
        typeof input === "string"
          ? await fetch(input, { signal: controller.signal }).then((response) => {
              if (!response.ok) throw new Error("Audio unavailable");
              return response.blob();
            })
          : input;
      const values = compressed ? [] : (cached ?? recordingPeaks(await blob.arrayBuffer()));
      if (controller.signal.aborted) return;
      url = URL.createObjectURL(blob);
      setPreview({ source: input, url, peaks: values });
    }
    void load(source).catch(() => {
      if (!controller.signal.aborted && typeof source === "string")
        setPreview({ source, url: source, peaks: [] });
    });
    return () => {
      controller.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [cached, compressed, duration, source, stream]);

  if (preview && preview.source === source) return preview;
  return { url: duration == null || stream ? src : undefined, peaks: cached };
}
