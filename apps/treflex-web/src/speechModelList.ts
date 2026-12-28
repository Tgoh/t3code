// Follows speechModelBrowser.ts and orderSpeechLanguages in SpeechModelComparison.tsx, in
// apps/web/src/components/settings.
import {
  speechLanguageLabel,
  speechModelMatchesSearch,
} from "@t3tools/client-runtime/speech-model-search";
import type { SpeechBenchmarkTier } from "@t3tools/contracts";
import type { recommendSpeechModels } from "@t3tools/shared/speech";

import type { IVoiceModel } from "./Infrastructure/dictation";

export type ISpeechModelSort = "recommended" | "size" | "accuracy" | "speed";

export interface ISpeechModelFilter {
  Search: string;
  Languages: readonly string[];
  DownloadedOnly: boolean;
  Sort: ISpeechModelSort;
  Tier: SpeechBenchmarkTier | undefined;
}

const LOCALE = "en";

/** The language `accuracy` sorts by: the first picked, or English. */
export const accuracyLanguage = (languages: readonly string[]) => languages[0] ?? "en";

const stateOrder = (model: IVoiceModel) => {
  if (model.active) return 0;
  if (model.state === "installed") return 1;
  return model.state === "downloadable" ? 3 : 2;
};

export function filterSpeechModels(
  models: readonly IVoiceModel[],
  filter: ISpeechModelFilter,
  recommendations: ReturnType<typeof recommendSpeechModels>,
): IVoiceModel[] {
  const ranks = new Map([...recommendations.keys()].map((id, index) => [id, index]));
  const score = (model: IVoiceModel): number => {
    switch (filter.Sort) {
      case "size":
        return model.size;
      case "accuracy":
        return (
          model.benchmark?.accuracy[accuracyLanguage(filter.Languages)]?.errorPercent ?? Infinity
        );
      case "speed":
        return filter.Tier === undefined
          ? Infinity
          : (model.benchmark?.secondsPer30s[filter.Tier] ?? Infinity);
      case "recommended":
        return stateOrder(model) * 4 + (ranks.get(model.id) ?? 3);
    }
  };
  return models
    .filter(
      (model) =>
        filter.Languages.every((language) => model.languages.includes(language)) &&
        (!filter.DownloadedOnly || model.state === "installed") &&
        speechModelMatchesSearch(model, filter.Search, LOCALE),
    )
    .toSorted((left, right) => {
      const [a, b] = [score(left), score(right)];
      return (a === b ? 0 : a - b) || stateOrder(left) - stateOrder(right);
    });
}

const COMMON_LANGUAGES =
  "en zh hi es fr bn pt id ur ru de ja mr vi te sw ha tr tl ta jw ko am th it gu kn yo".split(" ");

/** The person's own languages first, then the most spoken, then the rest by name. */
export function orderSpeechLanguages(languages: readonly string[], preferred: readonly string[]) {
  const order = [...new Set([...preferred, ...COMMON_LANGUAGES])];
  const rank = new Map(order.map((code, index) => [code, index]));
  const place = (code: string) => rank.get(code) ?? order.length;
  return languages.toSorted(
    (left, right) =>
      place(left) - place(right) ||
      speechLanguageLabel(left, LOCALE).localeCompare(speechLanguageLabel(right, LOCALE), LOCALE),
  );
}

export const preferredSpeechLanguages = () =>
  navigator.languages.map((tag) => tag.toLowerCase().split(/[-_]/)[0]!);
