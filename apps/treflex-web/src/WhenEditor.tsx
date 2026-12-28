import type { KeybindingWhenNode } from "@t3tools/contracts";
import { createMemo, createSignal, For, Show, untrack } from "solid-js";

import { ChevronDown, CircleX, Minus, Plus, TriangleAlert } from "./icons";
import { Button } from "./ui/Button";
import { InputGroup, InputGroupAddon, InputGroupInput } from "./ui/InputGroup";
import { PopoverPopup } from "./ui/Popover";
import { Presence } from "./ui/Presence";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "./ui/Select";
import { Toggle } from "./ui/Toggle";
import {
  childrenOf,
  conditionNode,
  conditionOf,
  type IWhen,
  type IWhenOperator,
  isKnownVariable,
  joined,
  newCondition,
  newGroup,
  parseWhen,
  removeLabel,
  unknownVariables,
  WHEN_VARIABLES,
  whenText,
  withAlso,
} from "./whenExpression";

// Follows WhenClauseControl, WhenExpressionBuilder and WhenExpressionNodeEditor in
// apps/web/src/components/settings/KeybindingsSettings.tsx.

const WARNING =
  "inline-flex shrink-0 items-center justify-center rounded-sm text-warning outline-none transition-colors hover:bg-warning/10 focus-visible:ring-3 focus-visible:ring-inset focus-visible:ring-warning/25";

export function WarningIcon(props: {
  label: string;
  tip: string;
  small?: boolean;
  focusable?: boolean;
}) {
  return (
    <span
      class={`${WARNING} ${props.small === true ? "size-4.5" : "size-5"}`}
      role="img"
      tabindex={props.focusable === false ? undefined : 0}
      aria-label={props.label}
      data-tip={props.tip}
    >
      <TriangleAlert class="size-3.5" />
    </span>
  );
}

function UnknownWarning(props: { names: readonly string[]; focusable?: boolean }) {
  return (
    <WarningIcon
      small
      focusable={props.focusable !== false}
      label={`Unknown condition${props.names.length === 1 ? "" : "s"}: ${props.names.join(", ")}`}
      tip="T3 Code does not recognize this condition yet. It can still be saved, but it may not match unless the runtime provides it."
    />
  );
}

function RemoveButton(props: { label: string; class?: string; onRemove: () => void }) {
  return (
    <Button
      variant="ghost"
      size="icon-sm"
      class={props.class}
      aria-label={props.label}
      data-tip={props.label}
      onClick={() => props.onRemove()}
    >
      <Minus aria-hidden="true" class="size-3.5" />
    </Button>
  );
}

function AddButtons(props: {
  primary?: boolean;
  disabled?: boolean;
  onCondition: () => void;
  onGroup: () => void;
}) {
  return (
    <>
      <Button
        variant={props.primary === true ? "default" : "outline"}
        size="compact"
        disabled={props.disabled}
        onClick={() => props.onCondition()}
      >
        <Plus class="size-3.5" />
        Condition
      </Button>
      <Button
        variant="outline"
        size="compact"
        disabled={props.disabled}
        onClick={() => props.onGroup()}
      >
        <Plus class="size-3.5" />
        Group
      </Button>
    </>
  );
}

const branch = (depth: number) => (depth === 0 ? "bg-border" : "bg-border/70");

interface INodeProps {
  node: KeybindingWhenNode;
  depth: number;
  onChange: (node: KeybindingWhenNode) => void;
  onRemove?: (() => void) | undefined;
}

function NodeEditor(props: INodeProps) {
  const kind = createMemo(() =>
    conditionOf(props.node) !== null ? "condition" : props.node.type === "not" ? "not" : "group",
  );
  return (
    <Show
      when={kind() === "group"}
      fallback={
        <Show when={kind() === "condition"} fallback={<NotEditor {...props} />}>
          <ConditionEditor {...props} />
        </Show>
      }
    >
      <GroupEditor {...props} />
    </Show>
  );
}

function ConditionEditor(props: INodeProps) {
  const condition = createMemo<{ Name: string; Negated: boolean }>(
    (held) => conditionOf(props.node) ?? held ?? { Name: "", Negated: false },
  );
  const options = () =>
    isKnownVariable(condition().Name) ? WHEN_VARIABLES : [condition().Name, ...WHEN_VARIABLES];
  return (
    <div class="flex items-center gap-2 rounded-md border border-border/70 bg-background/60 px-2 py-2">
      <Toggle
        pressed={condition().Negated}
        aria-label={`Negate ${condition().Name}`}
        variant="outline"
        size="compact"
        class="w-10"
        onClick={() => props.onChange(conditionNode(condition().Name, !condition().Negated))}
      >
        Not
      </Toggle>
      <Select
        value={condition().Name}
        onValueChange={(name) => props.onChange(conditionNode(name, condition().Negated))}
      >
        <SelectTrigger size="compact" class="min-w-0 flex-1" aria-label="Condition">
          <SelectValue>{condition().Name}</SelectValue>
          <Show when={!isKnownVariable(condition().Name)}>
            <UnknownWarning names={[condition().Name]} focusable={false} />
          </Show>
        </SelectTrigger>
        <SelectPopup alignItemWithTrigger={false} matchTriggerWidth={false}>
          <For each={options()}>
            {(name) => (
              <SelectItem value={name}>
                <span class="truncate">{name}</span>
              </SelectItem>
            )}
          </For>
        </SelectPopup>
      </Select>
      <Show when={props.onRemove}>
        {(remove) => (
          <RemoveButton label={removeLabel(props.node, props.depth)} onRemove={() => remove()()} />
        )}
      </Show>
    </div>
  );
}

function NotEditor(props: INodeProps) {
  const inner = createMemo<KeybindingWhenNode>((held) =>
    props.node.type === "not" ? props.node.node : (held ?? newCondition()),
  );
  return (
    <div
      class={`space-y-2 rounded-lg border p-2 ${props.depth > 0 ? "border-border/50 bg-background/50" : "border-border/70 bg-muted/20"}`}
    >
      <div class="flex items-center gap-2">
        <Toggle
          pressed
          aria-label="Negate group"
          variant="outline"
          size="compact"
          class="w-10"
          onClick={() => props.onChange(inner())}
        >
          Not
        </Toggle>
        <Show when={props.onRemove}>
          {(remove) => (
            <RemoveButton
              class="ml-auto"
              label={removeLabel(props.node, props.depth)}
              onRemove={() => remove()()}
            />
          )}
        </Show>
      </div>
      <div class="relative pl-4">
        <span class="absolute top-0 bottom-0 left-1.5 w-px bg-border/70" aria-hidden="true" />
        <span class="absolute top-4 left-1.5 h-px w-2.5 bg-border/70" aria-hidden="true" />
        <NodeEditor
          node={inner()}
          depth={props.depth + 1}
          onChange={(next) => props.onChange({ type: "not", node: next })}
        />
      </div>
    </div>
  );
}

function GroupEditor(props: INodeProps) {
  const operator = (): IWhenOperator => (props.node.type === "or" ? "or" : "and");
  const children = createMemo(() => childrenOf(props.node, operator()));
  const change = (next: readonly KeybindingWhenNode[], by = operator()) =>
    props.onChange(joined(next, by));
  return (
    <div
      class={`space-y-2 rounded-lg border p-2 ${props.depth > 0 ? "border-border/70 bg-background/55" : "border-border/60 bg-muted/10"}`}
    >
      <div class="flex flex-wrap items-center gap-2">
        <Select
          value={operator()}
          onValueChange={(next) => change(children(), next === "or" ? "or" : "and")}
        >
          <SelectTrigger size="compact" class="w-24" aria-label="Match">
            <SelectValue>{operator()}</SelectValue>
          </SelectTrigger>
          <SelectPopup alignItemWithTrigger={false} matchTriggerWidth={false}>
            <SelectItem value="and">and</SelectItem>
            <SelectItem value="or">or</SelectItem>
          </SelectPopup>
        </Select>
        <AddButtons
          onCondition={() => change([...children(), newCondition()])}
          onGroup={() => change([...children(), newGroup(operator() === "and" ? "or" : "and")])}
        />
        <Show when={props.onRemove}>
          {(remove) => (
            <RemoveButton
              class="ml-auto"
              label={removeLabel(props.node, props.depth)}
              onRemove={() => remove()()}
            />
          )}
        </Show>
      </div>
      <div class="space-y-2">
        <For each={children()} keyed={false}>
          {(child, index) => (
            <div class="relative pl-4">
              <span
                class={`absolute top-0 bottom-0 left-1.5 w-px ${branch(props.depth)}`}
                aria-hidden="true"
              />
              <span
                class={`absolute top-4 left-1.5 h-px w-2.5 ${branch(props.depth)}`}
                aria-hidden="true"
              />
              <NodeEditor
                node={child()}
                depth={props.depth + 1}
                onChange={(next) => change(children().with(index, next))}
                onRemove={() => change(children().toSpliced(index, 1))}
              />
            </div>
          )}
        </For>
      </div>
    </div>
  );
}

function WhenBuilder(props: {
  value: IWhen;
  onChange: (value: IWhen) => void;
  onValidity: (valid: boolean) => void;
}) {
  const [text, setText] = createSignal(untrack(() => whenText(props.value)));
  const parsed = createMemo(() => parseWhen(text()));
  const invalid = () => parsed() === null;
  const unknown = () => unknownVariables(parsed()?.When);
  const type = (next: string) => {
    setText(next);
    const result = parseWhen(next);
    props.onValidity(result !== null);
    if (result !== null) props.onChange(result.When);
  };
  const set = (next: IWhen) => {
    setText(whenText(next));
    props.onValidity(true);
    props.onChange(next);
  };
  const addCondition = () => set(withAlso(props.value, newCondition()));
  const addGroup = () => set(withAlso(props.value, newGroup("or")));
  return (
    <div class="w-[min(34rem,calc(100vw-2rem))] space-y-3">
      <div class="flex items-start justify-between gap-3">
        <div class="min-w-0 text-sm font-medium text-foreground">When</div>
        <div class="flex shrink-0 items-center gap-2">
          <AddButtons disabled={invalid()} onCondition={addCondition} onGroup={addGroup} />
        </div>
      </div>
      <div class="space-y-1.5">
        <InputGroup>
          <InputGroupInput
            size="compact"
            font="mono"
            placeholder="Always"
            aria-label="When expression"
            aria-invalid={invalid() ? "true" : undefined}
            value={text()}
            onInput={(event) => type(event.currentTarget.value)}
          />
          <Show when={unknown().length > 0}>
            <InputGroupAddon align="inline-end">
              <UnknownWarning names={unknown()} />
            </InputGroupAddon>
          </Show>
        </InputGroup>
        <Show when={invalid()}>
          <div class="flex items-center gap-1.5 text-2xs text-destructive" role="alert">
            <CircleX class="size-3.5" />
            Use variables with !, &&, ||, and parentheses.
          </div>
        </Show>
      </div>
      <div class="relative">
        <div inert={invalid()}>
          <Show
            when={props.value}
            fallback={
              <div class="rounded-md border border-dashed border-border/80 bg-muted/15 p-3">
                <div class="flex flex-wrap gap-2">
                  <AddButtons primary onCondition={addCondition} onGroup={addGroup} />
                </div>
              </div>
            }
          >
            {(node) => (
              <NodeEditor node={node()} depth={0} onChange={set} onRemove={() => set(undefined)} />
            )}
          </Show>
        </div>
        <Show when={invalid()}>
          <div class="pointer-events-none absolute inset-0 flex items-center justify-center rounded-lg border border-destructive/30 bg-background/75 p-4 text-center text-xs text-destructive backdrop-blur-xs">
            Fix the expression above to continue editing visually.
          </div>
        </Show>
      </div>
    </div>
  );
}

/** A shortcut's condition, edited as text or as a tree in a popover. */
export function WhenControl(props: {
  label: string;
  value: IWhen;
  onChange: (value: IWhen) => void;
  /** Says when the typed text doesn't parse; closing drops that text, so it's valid again. */
  onValidity: (valid: boolean) => void;
}) {
  const [open, setOpen] = createSignal<HTMLElement | null>(null);
  return (
    <>
      <Button
        variant={props.value ? "ghost" : "ghost-muted"}
        size="micro"
        class="min-w-0 shrink"
        aria-label={props.label}
        aria-haspopup="dialog"
        aria-expanded="false"
        onClick={(event) => {
          const trigger = event.currentTarget;
          setOpen((held) => (held === null ? trigger : null));
        }}
      >
        <span class="truncate font-mono">{whenText(props.value) || "Always"}</span>
        <ChevronDown class="size-3.5 shrink-0 opacity-60" />
      </Button>
      <Presence when={open()} keyed>
        {(trigger) => (
          <PopoverPopup
            anchor={trigger()}
            align="start"
            sideOffset={6}
            label="When"
            onClose={() => {
              setOpen(null);
              props.onValidity(true);
            }}
          >
            <WhenBuilder
              value={props.value}
              onChange={(value) => props.onChange(value)}
              onValidity={(valid) => props.onValidity(valid)}
            />
          </PopoverPopup>
        )}
      </Presence>
    </>
  );
}
