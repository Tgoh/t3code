import {
  collectComposerModelMentions,
  modelNameWithoutSubProvider,
} from "@t3tools/client-runtime/composer-model-mentions";
import {
  providerSkillHasFile,
  type ProviderMentionSkill,
} from "@t3tools/client-runtime/providerSkills";
import { secretRequestPrivacyNote } from "@t3tools/client-runtime/secret-request";
import { formatProviderSkillDisplayName, matchInlineSkills } from "@t3tools/shared/inlineSkills";
import { parseThemeColor } from "@t3tools/shared/themeColors";
import type { JSX } from "@solidjs/web";
import { createMemo, createSignal, For, Match, Show, Switch } from "solid-js";
import type { Id } from "treflex";
import { useDispatch, useEntity, useProvider } from "treflex-solid";

import { ProviderIcon, providerLogoColor } from "./brand";
import Environment, { leaveWorkflows, workflowThreadId } from "./Environment";
import { attachmentSource } from "./FilePanel";
import { type IAgentReply, openFileLink, openLinkedFile } from "./Files";
import { useOffered } from "./FolderCatalog";
import { Lock, Package } from "./icons";
import type { IWireAttachment } from "./Infrastructure/commandEffects";
import { instanceEntries } from "./modelOptions";
import type { IFilesPlace } from "./RightPanel";
import { type IThreadSession, openAttachment } from "./ThreadSession";
import { Button } from "./ui/Button";
import { PopoverPopup } from "./ui/Popover";
import { Presence } from "./ui/Presence";

// Follows apps/web/src/components/ContextChip.tsx.
export const CONTEXT_CHIP =
  "group/chip inline-flex max-w-full cursor-pointer items-center gap-[0.2em] rounded-sm border-0 bg-transparent p-0 font-medium leading-[normal] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-current [&_svg]:block [&_svg]:size-[1em] [&_svg]:shrink-0 [&_svg]:self-center";

export const CONTEXT_CHIP_LABEL =
  "block min-w-0 self-baseline overflow-x-clip text-ellipsis whitespace-nowrap underline decoration-transparent decoration-1 underline-offset-[0.2em] transition-colors group-hover/chip:decoration-current motion-reduce:transition-none";

// Follows apps/web/src/components/chat/SavedSecretChip.tsx.
export function SecretChip(props: { name: string; copy?: string }) {
  return (
    <span
      class={`${CONTEXT_CHIP} ${props.copy === undefined ? "" : "select-all"}`}
      data-tip={secretRequestPrivacyNote({ delivery: "file" })}
      data-markdown-copy={props.copy}
    >
      <Lock class="text-success" />
      <span class={CONTEXT_CHIP_LABEL}>{props.name}</span>
    </span>
  );
}

/** Runs `open` on the thread whose right panel takes files and pages, which is always the selected one. */
export function usePanelHost() {
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const dispatch = useDispatch();
  return (open: (sessionId: Id<IThreadSession>) => void) => {
    const run = () => {
      const { SelectedThreadId, ThreadSessions } = environmentState().Local;
      const session = SelectedThreadId === null ? undefined : ThreadSessions[SelectedThreadId];
      if (session !== undefined) open(session.$Id);
    };
    if (workflowThreadId(environmentState()) === null) run();
    else void dispatch(leaveWorkflows, environment).then(run);
  };
}

export const useOpenInPanel = () => useOpenFile(() => "Right");

/** Opens a file in the right panel or the dialog over the chat, as `place` says at the click. */
export function useOpenFile(place: () => IFilesPlace) {
  const withHost = usePanelHost();
  const dispatch = useDispatch();
  /**
   * `lookupPath` is a link's own text for a path that may need finding in the workspace, or where
   * the agent that wrote `reply` worked.
   */
  return (
    path: string,
    line: number | null,
    lookupPath?: string,
    reply: IAgentReply | null = null,
  ) =>
    withHost((sessionId) => {
      if (lookupPath === undefined) void dispatch(openFileLink, sessionId, path, line, place());
      else void dispatch(openLinkedFile, sessionId, path, lookupPath, line, reply, place());
    });
}

/** Opens an attachment in the right panel. */
export function useAttachmentPreview() {
  const withHost = usePanelHost();
  const dispatch = useDispatch();
  return (file: IWireAttachment) =>
    withHost((sessionId) => void dispatch(openAttachment, sessionId, attachmentSource(file)));
}

// Follows ContextChipPopover in apps/web/src/components/contextChipParts.tsx.
export function ChipPopover(props: {
  color: string;
  icon: JSX.Element;
  label: string;
  /** What the chip names, for a screen reader. */
  kind: string;
  copy?: string | undefined;
  /** What takes focus on open, as in `PopoverPopup`. */
  initialFocus?: ((popup: HTMLElement) => HTMLElement | null) | undefined;
  children: (close: () => void) => JSX.Element;
}) {
  const [open, setOpen] = createSignal(false);
  const [trigger, setTrigger] = createSignal<HTMLButtonElement>();
  return (
    <>
      <button
        ref={(element) => {
          setTrigger(element);
        }}
        type="button"
        class={CONTEXT_CHIP}
        style={{ color: props.color }}
        aria-label={`${props.kind} ${props.label}. Show details`}
        aria-haspopup="dialog"
        aria-expanded={open() ? "true" : "false"}
        data-markdown-copy={props.copy}
        onClick={() => setOpen((held) => !held)}
      >
        {props.icon}
        <span class={CONTEXT_CHIP_LABEL}>{props.label}</span>
      </button>
      <Presence when={open() && trigger()}>
        {(anchor) => (
          <PopoverPopup
            anchor={anchor()}
            side="top"
            width="lg"
            padding="compact"
            label={`${props.kind} ${props.label}`}
            {...(props.initialFocus === undefined ? {} : { initialFocus: props.initialFocus })}
            onClose={() => setOpen(false)}
          >
            {props.children(() => setOpen(false))}
          </PopoverPopup>
        )}
      </Presence>
    </>
  );
}

// Follows SkillChipPopover in apps/web/src/components/chat/SkillInlineText.tsx.
export function SkillChip(props: {
  name: string;
  skill: ProviderMentionSkill | undefined;
  /** These two stand in for a skill the provider no longer lists. */
  label?: string;
  description?: string | null;
}) {
  const openInPanel = useOpenInPanel();
  const label = () =>
    props.skill === undefined
      ? props.label || props.name
      : formatProviderSkillDisplayName(props.skill);
  const description = () =>
    props.skill === undefined
      ? props.description
      : props.skill.description?.trim() || props.skill.shortDescription?.trim();
  const file = () => {
    const path = props.skill?.path;
    return path !== undefined && providerSkillHasFile({ path }) ? path : undefined;
  };
  return (
    <ChipPopover
      color="var(--skill-link)"
      icon={<Package />}
      label={label()}
      kind="Skill"
      copy={`$${props.name}`}
    >
      {(close) => (
        <div class="space-y-3 p-2 text-sm">
          <p class="font-medium">{label()}</p>
          <p>{description() || "No description is available for this skill."}</p>
          <Show when={file()}>
            {(path) => (
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  close();
                  openInPanel(path(), null);
                }}
              >
                View instructions
              </Button>
            )}
          </Show>
        </div>
      )}
    </ChipPopover>
  );
}

type IProsePiece =
  | string
  | { Skill: ProviderMentionSkill }
  | { InstanceId: string; Model: string; Source: string };

function prosePieces(text: string, skills: readonly ProviderMentionSkill[]): IProsePiece[] {
  const found = [
    ...[...matchInlineSkills(text, skills)].map(({ start, end, skill }) => ({
      start,
      end,
      piece: { Skill: skill },
    })),
    ...collectComposerModelMentions(text).map(({ start, end, instanceId, model, source }) => ({
      start,
      end,
      piece: { InstanceId: instanceId, Model: model, Source: source },
    })),
  ].toSorted((left, right) => left.start - right.start);
  const pieces: IProsePiece[] = [];
  let cursor = 0;
  for (const { start, end, piece } of found) {
    if (start < cursor) continue;
    if (start > cursor) pieces.push(text.slice(cursor, start));
    pieces.push(piece);
    cursor = end;
  }
  if (cursor < text.length) pieces.push(text.slice(cursor));
  return pieces;
}

function MentionPieces(props: { text: string; skills: readonly ProviderMentionSkill[] }) {
  const pieces = createMemo(() => prosePieces(props.text, props.skills));
  return (
    <For each={pieces()} keyed={false}>
      {(piece) => {
        const skill = () => {
          const held = piece();
          return typeof held === "object" && "Skill" in held ? held.Skill : undefined;
        };
        const model = () => {
          const held = piece();
          return typeof held === "object" && "Model" in held ? held : undefined;
        };
        return (
          <Switch fallback={piece() as string}>
            <Match when={skill()}>
              {(held) => <SkillChip name={held().name} skill={held()} />}
            </Match>
            <Match when={model()}>
              {(held) => (
                <ModelChip
                  instanceId={held().InstanceId}
                  model={held().Model}
                  source={held().Source}
                />
              )}
            </Match>
          </Switch>
        );
      }}
    </For>
  );
}

function OfferedPieces(props: { text: string }) {
  const offered = useOffered();
  return <MentionPieces text={props.text} skills={offered().Skills} />;
}

// Follows SkillInlineText in apps/web/src/components/chat/SkillInlineText.tsx.
/** Plain text with the models it names as chips and, with `skills`, the skills too. */
export function MentionText(props: {
  text: string;
  /** Only inside a `FolderCatalog`, which knows the skills. */
  skills: boolean;
}) {
  return (
    <Switch fallback={props.text}>
      <Match when={props.skills && /\p{Sc}|model:/u.test(props.text)}>
        <OfferedPieces text={props.text} />
      </Match>
      <Match when={props.text.includes("model:")}>
        <MentionPieces text={props.text} skills={[]} />
      </Match>
    </Switch>
  );
}

function chipColor(driver: string): string {
  const logo = parseThemeColor(providerLogoColor(driver));
  return logo === null
    ? "currentColor"
    : `oklch(from var(--model-link) l ${logo.color.C.toFixed(4)} ${logo.color.h.toFixed(2)})`;
}

// Follows apps/web/src/components/chat/ModelMentionChip.tsx.
export function ModelChip(props: { instanceId: string; model: string; source: string }) {
  const environmentState = useEntity(useProvider(Environment));
  const shown = createMemo(
    () => {
      const provider = environmentState().Replica.Config?.providers.find(
        (candidate) => candidate.instanceId === props.instanceId,
      );
      const option = provider?.models.find((candidate) => candidate.slug === props.model);
      if (provider === undefined || option === undefined) return null;
      return {
        Label: modelNameWithoutSubProvider(option.name, option.subProvider),
        Provider: option.subProvider ?? instanceEntries([provider])[0]!.displayName,
        Driver: provider.driver as string,
      };
    },
    { equals: (left, right) => JSON.stringify(left) === JSON.stringify(right) },
  );
  return (
    <Show when={shown()} fallback={props.source}>
      {(held) => (
        <ChipPopover
          color={chipColor(held().Driver)}
          icon={<ProviderIcon driver={held().Driver} />}
          label={held().Label}
          kind="Model"
          copy={props.source}
        >
          {() => (
            <div class="space-y-1 p-2 text-sm">
              <p class="font-medium">{held().Label}</p>
              <p class="text-muted-foreground">{held().Provider}</p>
              <p class="font-mono text-xs text-muted-foreground">{props.source}</p>
            </div>
          )}
        </ChipPopover>
      )}
    </Show>
  );
}
