// Follows apps/web/src/components/settings/customModelEditor.logic.ts, and the checks on a new
// model's slug in ProviderModelsSection.tsx.
import { MAX_CUSTOM_MODEL_LENGTH } from "@t3tools/client-runtime/custom-models";
import type { ModelCapabilities, ProviderOptionDescriptor } from "@t3tools/contracts";
import {
  type CustomModelDefinition,
  createModelCapabilities,
  normalizeCustomModelSlug,
} from "@t3tools/shared/model";

import type { IProviderModelRow } from "./providerSettings";
import { newRowId } from "./rowsDraft";

export const SLUG_PLACEHOLDERS: Record<string, string> = {
  codex: "gpt-6.7-codex-ultra-preview",
  claudeAgent: "claude-sonnet-5",
  cursor: "claude-sonnet-4-6",
  opencode: "openai/gpt-5",
  pi: "anthropic/claude-sonnet-5",
};

/** The slug to add for what was typed, or why it can't be. */
export function newModelSlug(
  typed: string,
  models: readonly IProviderModelRow[],
): { Slug: string } | { Error: string } {
  const slug = normalizeCustomModelSlug(typed);
  if (!slug) return { Error: "Enter a model slug." };
  const held = models.find((model) => model.Reported && model.Slug === slug);
  if (held?.Custom === false) return { Error: "That model is already built in." };
  if (slug.length > MAX_CUSTOM_MODEL_LENGTH) {
    return { Error: `Model slugs must be ${MAX_CUSTOM_MODEL_LENGTH} characters or less.` };
  }
  return held ? { Error: "That custom model is already saved." } : { Slug: slug };
}

export interface IChoiceDraft {
  Key: string;
  Id: string;
  Label: string;
  IsDefault: boolean;
  Description?: string;
}

export interface IOptionDraft {
  Key: string;
  Type: "select" | "boolean";
  Id: string;
  Label: string;
  Choices: readonly IChoiceDraft[];
  On?: boolean | undefined;
  Description?: string | undefined;
}

export interface IModelDraft {
  Slug: string;
  Name: string;
  Options: readonly IOptionDraft[];
}

export interface IOptionPreset {
  Id: string;
  Label: string;
  Type: "select" | "boolean";
  Choices?: ReadonlyArray<readonly [id: string, label: string]>;
  Default?: string;
}

const EFFORTS = [
  ["low", "Low"],
  ["medium", "Medium"],
  ["high", "High"],
  ["xhigh", "Extra High"],
] as const;

const FAST: IOptionPreset = { Id: "fastMode", Label: "Fast Mode", Type: "boolean" };
const THINKING: IOptionPreset = { Id: "thinking", Label: "Thinking", Type: "boolean" };

const reasoning = (id: string): IOptionPreset => ({
  Id: id,
  Label: "Reasoning",
  Type: "select",
  Choices: EFFORTS,
  Default: "medium",
});

export const OPTION_PRESETS: Record<string, readonly IOptionPreset[]> = {
  codex: [
    reasoning("reasoningEffort"),
    {
      Id: "serviceTier",
      Label: "Speed",
      Type: "select",
      Choices: [
        ["default", "Standard"],
        ["fast", "Fast"],
      ],
      Default: "default",
    },
  ],
  claudeAgent: [
    { ...reasoning("effort"), Choices: [...EFFORTS, ["max", "Max"]], Default: "high" },
    FAST,
    THINKING,
  ],
  cursor: [reasoning("reasoning"), FAST, THINKING],
  pi: [
    {
      Id: "thinking",
      Label: "Thinking",
      Type: "select",
      Choices: [["off", "Off"], ["minimal", "Minimal"], ...EFFORTS, ["max", "Max"]],
      Default: "medium",
    },
  ],
  opencode: [
    reasoning("variant"),
    {
      Id: "agent",
      Label: "Agent",
      Type: "select",
      Choices: [
        ["build", "Build"],
        ["plan", "Plan"],
      ],
      Default: "build",
    },
  ],
};

export const presetChoices = (preset: IOptionPreset): IChoiceDraft[] =>
  (preset.Choices ?? []).map(([id, label]) => ({
    Key: newRowId(),
    Id: id,
    Label: label,
    IsDefault: id === preset.Default,
  }));

export const presetOption = (preset: IOptionPreset): IOptionDraft => ({
  Key: newRowId(),
  Type: preset.Type,
  Id: preset.Id,
  Label: preset.Label,
  Choices: presetChoices(preset),
});

export const emptyOption = (): IOptionDraft => ({
  Key: newRowId(),
  Type: "select",
  Id: "",
  Label: "",
  Choices: [],
});

export const emptyChoice = (): IChoiceDraft => ({
  Key: newRowId(),
  Id: "",
  Label: "",
  IsDefault: false,
});

/** Leaves out the choices a runtime adds to the prompt itself, which a custom model can't do. */
function optionDraft(descriptor: ProviderOptionDescriptor): IOptionDraft {
  const choices =
    descriptor.type === "select"
      ? descriptor.options.filter(
          (option) => !(descriptor.promptInjectedValues ?? []).includes(option.id),
        )
      : [];
  const chosen =
    choices.find((option) => option.id === descriptor.currentValue) ??
    choices.find((option) => option.isDefault);
  return {
    Key: newRowId(),
    Type: descriptor.type,
    Id: descriptor.id,
    Label: descriptor.label,
    Description: descriptor.description,
    On: descriptor.type === "boolean" ? descriptor.currentValue : undefined,
    Choices: choices.map((option) => ({
      Key: newRowId(),
      Id: option.id,
      Label: option.label,
      IsDefault: option === chosen,
      ...(option.description === undefined ? {} : { Description: option.description }),
    })),
  };
}

export const modelDraft = (entry: CustomModelDefinition): IModelDraft => ({
  Slug: entry.slug,
  Name: entry.name === entry.slug ? "" : entry.name,
  Options: (entry.capabilities?.optionDescriptors ?? []).map(optionDraft),
});

/** A built-in model's options. Claude's context choice needs a mapping only built-ins carry. */
export const copiedOptions = (
  capabilities: ModelCapabilities | null | undefined,
  driver: string,
): IOptionDraft[] =>
  (capabilities?.optionDescriptors ?? [])
    .filter((descriptor) => driver !== "claudeAgent" || descriptor.id !== "contextWindow")
    .map(optionDraft);

/** Why the draft can't be saved, or null when it can. */
export function draftProblem(draft: IModelDraft): string | null {
  const ids = new Set<string>();
  for (const [index, option] of draft.Options.entries()) {
    const name = `Option ${index + 1}`;
    const id = option.Id.trim();
    if (id === "") return `${name} needs an id.`;
    if (ids.has(id)) return `${name}: id "${id}" is used twice.`;
    ids.add(id);
    if (option.Label.trim() === "") return `${name} needs a label.`;
    if (option.Type !== "select") continue;
    if (option.Choices.length === 0) return `${name} needs at least one choice.`;
    const values = new Set<string>();
    for (const choice of option.Choices) {
      const value = choice.Id.trim();
      if (value === "") return `${name} has a choice without a value.`;
      if (values.has(value)) return `${name}: choice "${value}" is used twice.`;
      values.add(value);
    }
  }
  return null;
}

function descriptorOf(option: IOptionDraft): ProviderOptionDescriptor {
  const shared = {
    id: option.Id.trim(),
    label: option.Label.trim(),
    ...(option.Description === undefined ? {} : { description: option.Description }),
  };
  if (option.Type === "boolean") {
    return {
      ...shared,
      type: "boolean",
      ...(option.On === undefined ? {} : { currentValue: option.On }),
    };
  }
  const options = option.Choices.map((choice) => ({
    id: choice.Id.trim(),
    label: choice.Label.trim() || choice.Id.trim(),
    ...(choice.Description === undefined ? {} : { description: choice.Description }),
    ...(choice.IsDefault ? { isDefault: true } : {}),
  }));
  const currentValue = options.find((choice) => choice.isDefault)?.id;
  return {
    ...shared,
    type: "select",
    options,
    ...(currentValue === undefined ? {} : { currentValue }),
  };
}

export const draftedModel = (draft: IModelDraft): CustomModelDefinition => ({
  slug: draft.Slug,
  name: draft.Name.trim() || draft.Slug,
  capabilities:
    draft.Options.length > 0
      ? createModelCapabilities({ optionDescriptors: draft.Options.map(descriptorOf) })
      : null,
});
