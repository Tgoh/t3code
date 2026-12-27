// Follows ProviderSettingsForm.tsx in apps/web/src/components/settings.
import type { providerClients } from "@t3tools/client-runtime/provider-clients";
import {
  acceptsSecretReference,
  isSecretSetting,
  type ProviderSettingsFormAnnotation,
  type ProviderSettingsFormControl,
  type ProviderSettingsFormOption,
  type SecretReference,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

export type ProviderClientDefinition = (typeof providerClients.definitions)[number];
export type IFormDefinition = Pick<ProviderClientDefinition, "settingsSchema"> & {
  readonly driverKind?: ProviderClientDefinition["driverKind"];
};
type IFieldSchema = ProviderClientDefinition["settingsSchema"]["fields"][string];
export type IConfig = Record<string, unknown>;

export interface IProviderField {
  Key: string;
  Control: ProviderSettingsFormControl;
  Label: string;
  Description: string | null;
  Link: { label: string; href: string } | null;
  Placeholder: string | undefined;
  /** Whether an emptied field is stored empty, rather than dropped for the driver's default. */
  KeepsEmpty: boolean;
  Secret: boolean;
  /** The secret may name a secret provider's reference instead of a value. */
  ReadsReference: boolean;
  DefaultOn: boolean;
  Options: readonly ProviderSettingsFormOption[];
  /** Whether the field's schema takes the typed text; text it rejects is never stored. */
  Accepts: (value: string) => boolean;
}

export const configOf = (config: unknown): IConfig =>
  config !== null && typeof config === "object" ? { ...(config as IConfig) } : {};

export function configText(config: unknown, key: string): string {
  const value = configOf(config)[key];
  return typeof value === "string" ? value : "";
}

const titleize = (key: string) =>
  key
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[-_]+/g, " ")
    .replace(/^./, (char) => char.toUpperCase());

const annotationsOf = (schema: IFieldSchema) =>
  Schema.resolveAnnotationsKey(schema) ?? Schema.resolveAnnotations(schema);

const formOf = (schema: IFieldSchema): ProviderSettingsFormAnnotation =>
  annotationsOf(schema)?.providerSettingsForm ?? {};

function annotatedText(schema: IFieldSchema, key: "title" | "description"): string | null {
  const value = annotationsOf(schema)?.[key];
  return typeof value === "string" ? value : null;
}

const decoderOf = (schema: IFieldSchema) =>
  Schema.decodeUnknownOption(schema as Schema.Decoder<unknown>);

/** An unset select shows, and acts as, its first option. */
export const selectValue = (
  config: unknown,
  key: string,
  options: readonly ProviderSettingsFormOption[] | undefined,
): string => configText(config, key) || (options?.[0]?.value ?? "");

export const isLocalAcp = (definition: IFormDefinition, config: unknown) =>
  definition.driverKind === "acpRegistry" && configText(config, "source") === "local";

/**
 * The fields a driver's settings show for `config`. One that belongs to another choice is hidden
 * only while empty: a leftover value still reaches the server, so it stays visible and clearable.
 */
export function providerFields(definition: IFormDefinition, config: unknown): IProviderField[] {
  const local = isLocalAcp(definition, config);
  const held = configOf(config);
  const { fields } = definition.settingsSchema;
  const order =
    Schema.resolveAnnotations(definition.settingsSchema)?.providerSettingsFormSchema?.order ?? [];
  const ranks = new Map<string, number>(order.map((key, index) => [key, index]));
  const rank = (key: string, index: number) => ranks.get(key) ?? order.length + index;
  return Object.keys(fields)
    .map((key, index) => ({ Key: key, Rank: rank(key, index) }))
    .toSorted((left, right) => left.Rank - right.Rank)
    .flatMap(({ Key: key }): IProviderField[] => {
      const schema = fields[key]!;
      const form = formOf(schema);
      if (form.hidden) return [];
      if (local && key !== "source" && key !== "commandPath") return [];
      const { visibleWhen } = form;
      if (visibleWhen !== undefined && (held[key] === undefined || held[key] === "")) {
        const controller = fields[visibleWhen.field];
        const chosen = selectValue(
          config,
          visibleWhen.field,
          controller && formOf(controller).options,
        );
        if (!visibleWhen.values.includes(chosen)) return [];
      }
      const decode = decoderOf(schema);
      const unset = form.control === "switch" ? decode(undefined) : Option.none();
      const localCommand = local && key === "commandPath";
      return [
        {
          Key: key,
          Control: form.control ?? "text",
          Label: localCommand ? "Executable" : (annotatedText(schema, "title") ?? titleize(key)),
          Description: localCommand
            ? "Executable name or path on this environment."
            : annotatedText(schema, "description"),
          Link: form.descriptionLink ?? null,
          Placeholder: localCommand ? "e.g. dsh" : form.placeholder,
          KeepsEmpty: form.clearWhenEmpty === "persist",
          Secret: isSecretSetting(schema),
          ReadsReference: acceptsSecretReference(schema),
          DefaultOn: Option.isSome(unset) && unset.value === true,
          Options: form.control === "select" ? (form.options ?? []) : [],
          Accepts: (value) => Option.isSome(decode(value)),
        },
      ];
    });
}

/** Whether the driver has any settings to show, whatever its config. */
export const hasProviderFields = (definition: IFormDefinition) =>
  Object.values(definition.settingsSchema.fields).some((schema) => !formOf(schema).hidden);

/** Text the field can't store. Emptying a field that drops its key is always allowed. */
export const rejectsText = (field: IProviderField, text: string) =>
  !(text.trim() === "" && !field.KeepsEmpty) && !field.Accepts(text);

/** The config with one field changed, or undefined once nothing is left in it. */
export function withField(
  config: unknown,
  field: IProviderField,
  value: string | boolean | SecretReference,
): IConfig | undefined {
  const next = configOf(config);
  const unset =
    typeof value === "boolean"
      ? value === field.DefaultOn
      : typeof value === "string" && value.trim() === "";
  if (unset && !field.KeepsEmpty) delete next[field.Key];
  else if (typeof value !== "string" || field.Accepts(value)) next[field.Key] = value;
  return Object.keys(next).length > 0 ? next : undefined;
}

export function commandArguments(config: unknown): string[] {
  const { commandArgs } = configOf(config);
  return Array.isArray(commandArgs)
    ? commandArgs.filter((argument): argument is string => typeof argument === "string")
    : [];
}
