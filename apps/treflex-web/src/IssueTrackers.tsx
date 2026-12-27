// Follows apps/web/src/components/settings/IssueTrackerSettings.tsx.
import {
  hasIssueTrackerTeams,
  issueTrackerBindings,
  issueTrackerScopeOptions,
  issueTrackerSummary,
} from "@t3tools/client-runtime/state/issue-trackers";
import type { IssueTrackerConnection, IssueTrackerConnectionList } from "@t3tools/contracts";
import { createMemo, createSignal, For, Match, Show, Switch, untrack } from "solid-js";
import { useDispatch, useEntity, useInFlight, useProvider } from "treflex-solid";

import Environment from "./Environment";
import { ChevronDown, ExternalLink, Plus, X } from "./icons";
import type { IWireTracker, IWireTrackerList } from "./Infrastructure/sourceControlSettings";
import type { IWireProject } from "./Infrastructure/wire";
import { SecretInput } from "./SecretInput";
import { ISSUE_TRACKERS_ID } from "./settingsPages";
import { SettingsRowFrame, SettingsSection } from "./SettingsView";
import SourceControlPage, {
  bindTracker,
  boundScopes,
  connectTracker,
  loadTrackers,
} from "./SourceControlPage";
import { TrackerIcon } from "./trackerIcon";
import { Badge } from "./ui/Badge";
import { Button, inlineButtonVariants } from "./ui/Button";
import { Collapsible, CollapsiblePanel } from "./ui/Collapsible";
import { Input } from "./ui/Input";
import { MenuCheckboxItem, MenuPopup, openMenuFromKeys } from "./ui/Menu";
import { Presence } from "./ui/Presence";
import { Skeleton } from "./ui/Skeleton";

const TITLE = "Issue trackers";
const FIELD = "w-full min-w-0 md:w-56";

const asTracker = (tracker: IWireTracker) => tracker as unknown as IssueTrackerConnection;
const bindingsOf = (list: IWireTrackerList) =>
  issueTrackerBindings(list as unknown as IssueTrackerConnectionList);

export function IssueTrackers() {
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const page = useProvider(SourceControlPage);
  const state = useEntity(page);
  const dispatch = useDispatch();
  const loading = useInFlight(loadTrackers, () => state());
  const canAddAccounts = () =>
    environmentState().Replica.Config?.environment?.capabilities.issueTrackerAccounts === true;
  const rows = createMemo(() => {
    const list = state().Trackers;
    return (list?.trackers ?? []).flatMap((tracker) => {
      const added = (list?.accounts ?? []).filter((entry) => entry.tracker === tracker.tracker);
      // Another account is added from the first one's row, which stays while any is connected.
      const canAdd = canAddAccounts() && (tracker.connected || added.length > 0);
      return [tracker, ...added].map((entry) => ({
        Key: `${entry.tracker}-${entry.accountId ?? ""}`,
        Tracker: entry,
        CanAdd: canAdd && entry.accountId === undefined,
      }));
    });
  });
  return (
    <Switch>
      <Match when={state().Trackers === null && (loading() || state().TrackersError === null)}>
        <SettingsSection title={TITLE}>
          <div class="grid gap-3 px-4 py-3" data-setting-id={ISSUE_TRACKERS_ID}>
            <Skeleton class="h-4 w-40" />
            <Skeleton class="h-8 w-full" />
          </div>
        </SettingsSection>
      </Match>
      <Match when={state().Trackers === null}>
        <SettingsSection title={TITLE}>
          <SettingsRowFrame
            settingId={ISSUE_TRACKERS_ID}
            title="Could not load issue trackers"
            description={state().TrackersError}
            control={
              <Button size="xs" variant="outline" onClick={() => void dispatch(loadTrackers, page)}>
                Retry
              </Button>
            }
          />
        </SettingsSection>
      </Match>
      <Match when={rows().length > 0}>
        <SettingsSection title={TITLE}>
          <For each={rows()} keyed={(row) => row.Key}>
            {(row, index) => (
              <TrackerRow
                tracker={row().Tracker}
                canAdd={row().CanAdd}
                settingId={index() === 0 ? ISSUE_TRACKERS_ID : undefined}
              />
            )}
          </For>
        </SettingsSection>
      </Match>
    </Switch>
  );
}

function TrackerRow(props: {
  tracker: IWireTracker;
  canAdd: boolean;
  settingId: string | undefined;
}) {
  const page = useProvider(SourceControlPage);
  const state = useEntity(page);
  const dispatch = useDispatch();
  const [open, setOpen] = createSignal(false);
  const [busy, setBusy] = createSignal(false);
  // Which form failed, so the new account's error isn't shown under the saved one too.
  const [failure, setFailure] = createSignal<{ Adding: boolean; Text: string } | null>(null);
  const [drafts, setDrafts] = createSignal<Record<string, string>>(
    untrack(() => ({ ...props.tracker.fields })),
  );
  const usable = () => props.tracker.connected && props.tracker.account !== null;
  const inputId = () => `issue-tracker-${props.tracker.tracker}-${props.tracker.accountId ?? ""}`;
  const summary = () => {
    const list = state().Trackers;
    return list === null ? "" : issueTrackerSummary(asTracker(props.tracker), bindingsOf(list));
  };

  const submit = async (token: string | null, values: Record<string, string>, adding = false) => {
    const { tracker, accountId, credential } = props.tracker;
    const fields = credential.fields ?? [];
    const missing = fields.find((field) => !values[field.key]?.trim());
    if (token !== null && missing !== undefined) {
      setFailure({ Adding: adding, Text: `Enter the ${missing.label.toLowerCase()} first.` });
      return false;
    }
    setBusy(true);
    setFailure(null);
    const refusal = await dispatch(connectTracker, page, {
      Tracker: tracker,
      AccountId: adding ? null : (accountId ?? null),
      AddAccount: adding,
      Token: token,
      Fields: Object.fromEntries(
        fields.map((field) => [field.key, (values[field.key] ?? "").trim()]),
      ),
    });
    setBusy(false);
    if (refusal === null) return true;
    setFailure({ Adding: adding, Text: refusal ?? "The request failed." });
    return false;
  };
  const failureOf = (adding: boolean) => {
    const held = failure();
    return held !== null && held.Adding === adding ? held.Text : null;
  };

  return (
    <div
      class="transition-colors first:rounded-t-xl last:rounded-b-xl hover:bg-muted/20"
      data-setting-id={props.settingId}
    >
      <div class="flex items-center justify-between gap-3 px-3 py-3 sm:px-4">
        <div class="min-w-0 flex-1 space-y-1">
          <div class="flex min-w-0 flex-wrap items-center gap-2">
            <span class="relative inline-flex size-5 shrink-0 items-center justify-center">
              <TrackerIcon kind={props.tracker.tracker} class="size-4.5 text-foreground/80" />
              <span
                aria-hidden="true"
                class={`pointer-events-none absolute -top-0.5 -left-0.5 size-2 rounded-full ring-2 ring-background ${usable() ? "bg-success" : "bg-muted-foreground/35"}`}
              />
            </span>
            <span class="truncate text-sm font-medium text-foreground">
              {props.tracker.displayName}
            </span>
            <Show when={props.tracker.workspace}>
              <span class="truncate text-xs text-muted-foreground">{props.tracker.workspace}</span>
            </Show>
            <Show when={props.tracker.connected && props.tracker.account === null}>
              <Badge variant="destructive" size="sm">
                Credential rejected
              </Badge>
            </Show>
          </div>
          <p class="m-0 text-xs leading-normal text-muted-foreground/80">{summary()}</p>
        </div>
        <Button
          size="icon-xs"
          variant="ghost-muted"
          aria-expanded={open() ? "true" : "false"}
          aria-label={`Toggle ${props.tracker.displayName} details`}
          onClick={() => setOpen(!open())}
        >
          <ChevronDown class={`size-3.5 transition-transform ${open() ? "rotate-180" : ""}`} />
        </Button>
      </div>
      <Collapsible open={open()} onOpenChange={setOpen}>
        <CollapsiblePanel>
          <fieldset disabled={busy()} class="contents">
            <div class="px-3 pt-1 pb-4 sm:px-4">
              <CredentialFields
                tracker={props.tracker}
                inputId={inputId()}
                values={drafts()}
                onChange={(key, text) => setDrafts((held) => ({ ...held, [key]: text }))}
              />
              <SettingsRowFrame
                title={<label for={inputId()}>{props.tracker.credential.label}</label>}
                description={
                  <>
                    Stored on the server.
                    <Show when={props.tracker.credential.helpUrl}>
                      {(url) => (
                        <>
                          {" "}
                          <a
                            class={inlineButtonVariants()}
                            href={url()}
                            target="_blank"
                            rel="noreferrer noopener"
                          >
                            Create one
                            <ExternalLink aria-hidden="true" class="size-3" />
                          </a>
                        </>
                      )}
                    </Show>
                    <FailureText text={failureOf(false)} />
                  </>
                }
                control={
                  <div class={`flex items-center gap-2 ${FIELD}`}>
                    <SecretInput
                      id={inputId()}
                      size="sm"
                      class="min-w-0 flex-1"
                      configured={props.tracker.connected}
                      onCommit={(next) => void submit(next, drafts())}
                    />
                    <Show when={props.tracker.connected}>
                      <Button
                        size="icon-sm"
                        variant="ghost-destructive"
                        aria-label={`Disconnect ${props.tracker.displayName}`}
                        onClick={() => void submit(null, drafts())}
                      >
                        <X class="size-3.5" />
                      </Button>
                    </Show>
                  </div>
                }
              />
              <Show when={usable()}>
                <ProjectBindings tracker={props.tracker} />
              </Show>
              <Show when={props.canAdd}>
                <AddAccount
                  tracker={props.tracker}
                  failure={failureOf(true)}
                  onAdd={(token, values) => submit(token, values, true)}
                />
              </Show>
            </div>
          </fieldset>
        </CollapsiblePanel>
      </Collapsible>
    </div>
  );
}

function FailureText(props: { text: string | null }) {
  return (
    <Show when={props.text}>
      <span role="alert" class="block text-destructive">
        {props.text}
      </span>
    </Show>
  );
}

/** What a tracker needs beside its secret, such as a Jira site and email. */
function CredentialFields(props: {
  tracker: IWireTracker;
  inputId: string;
  values: Record<string, string>;
  onChange: (key: string, text: string) => void;
}) {
  return (
    <For each={props.tracker.credential.fields ?? []} keyed={(field) => field.key}>
      {(field) => {
        const id = () => `${props.inputId}-${field().key}`;
        return (
          <SettingsRowFrame
            title={<label for={id()}>{field().label}</label>}
            control={
              <div class={FIELD}>
                <Input
                  id={id()}
                  size="sm"
                  autocomplete="off"
                  spellcheck="false"
                  placeholder={field().placeholder ?? undefined}
                  value={props.values[field().key] ?? ""}
                  onInput={(event) => props.onChange(field().key, event.currentTarget.value)}
                />
              </div>
            }
          />
        );
      }}
    </For>
  );
}

function AddAccount(props: {
  tracker: IWireTracker;
  failure: string | null;
  onAdd: (token: string, values: Record<string, string>) => Promise<boolean>;
}) {
  const [adding, setAdding] = createSignal(false);
  const [values, setValues] = createSignal<Record<string, string>>({});
  const inputId = () => `issue-tracker-${props.tracker.tracker}-add-account`;
  const add = async (token: string) => {
    if (!(await props.onAdd(token, values()))) return;
    setAdding(false);
    setValues({});
  };
  return (
    <Show
      when={adding()}
      fallback={
        <SettingsRowFrame
          title="Another account"
          description={`Connect a second ${props.tracker.displayName} workspace or user.`}
          control={
            <Button size="xs" variant="outline" onClick={() => setAdding(true)}>
              <Plus class="size-3.5" />
              Add account
            </Button>
          }
        />
      }
    >
      <CredentialFields
        tracker={props.tracker}
        inputId={inputId()}
        values={values()}
        onChange={(key, text) => setValues((held) => ({ ...held, [key]: text }))}
      />
      <SettingsRowFrame
        title={<label for={inputId()}>{props.tracker.credential.label}</label>}
        description={
          <>
            For the new {props.tracker.displayName} account.
            <FailureText text={props.failure} />
          </>
        }
        control={
          <div class={FIELD}>
            <SecretInput id={inputId()} size="sm" onCommit={(next) => void add(next)} />
          </div>
        }
      />
    </Show>
  );
}

/** One picker per project: which of the tracker's scopes it reads, if any. */
function ProjectBindings(props: { tracker: IWireTracker }) {
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const state = useEntity(useProvider(SourceControlPage));
  const projects = createMemo(() => Object.values(environmentState().Replica.Shell.Projects));
  const offered = () => {
    const list = state().Trackers;
    return (
      projects().length > 0 &&
      list !== null &&
      hasIssueTrackerTeams(asTracker(props.tracker), bindingsOf(list))
    );
  };
  return (
    <Show when={offered()}>
      <SettingsRowFrame
        title="Projects"
        description={`Pick one or more ${props.tracker.displayName} ${props.tracker.scopeNoun}s for each project. Their issues list beside the repository's own, and agents file new issues in the first one unless asked for another.`}
      />
      <For each={projects()} keyed={(project) => project.id}>
        {(project) => <ProjectBinding tracker={props.tracker} project={project()} />}
      </For>
    </Show>
  );
}

function ProjectBinding(props: { tracker: IWireTracker; project: IWireProject }) {
  const page = useProvider(SourceControlPage);
  const state = useEntity(page);
  const dispatch = useDispatch();
  const saving = useInFlight(bindTracker, () => state());
  const [menu, setMenu] = createSignal<HTMLElement | null>(null);
  const toggle = (trigger: HTMLElement) => setMenu(menu() === null ? trigger : null);
  const bound = () => {
    const list = state().Trackers;
    return list === null ? [] : boundScopes(list, props.tracker, props.project.id);
  };
  const nameOf = (key: string) =>
    props.tracker.scopes.find((scope) => scope.key === key)?.name ?? key;
  const change = (key: string, checked: boolean) => {
    if (saving()) return;
    const scopes = checked ? [...bound(), key] : bound().filter((held) => held !== key);
    void dispatch(bindTracker, page, props.tracker, props.project.id, scopes);
  };
  return (
    <>
      <SettingsRowFrame
        title={props.project.title}
        control={
          <Button
            variant="outline"
            size="sm"
            class={FIELD}
            aria-label={`${props.tracker.displayName} ${props.tracker.scopeNoun} for ${props.project.title}`}
            aria-haspopup="menu"
            aria-expanded={menu() === null ? "false" : "true"}
            onClick={(event) => toggle(event.currentTarget)}
            onKeyDown={(event) => {
              const trigger = event.currentTarget;
              openMenuFromKeys(event, () => toggle(trigger));
            }}
          >
            <span class="min-w-0 truncate">
              {bound().length === 0 ? "Not bound" : bound().map(nameOf).join(", ")}
            </span>
            <ChevronDown aria-hidden="true" class="ms-auto" />
          </Button>
        }
      />
      <Presence when={menu()} keyed>
        {(trigger) => (
          <MenuPopup anchor={trigger()} align="end" onClose={() => setMenu(null)}>
            <For
              each={issueTrackerScopeOptions(asTracker(props.tracker), bound())}
              keyed={(scope) => scope.key}
            >
              {(scope) => (
                <MenuCheckboxItem
                  checked={bound().includes(scope().key)}
                  disabled={!scope().addable}
                  onCheckedChange={(checked) => change(scope().key, checked)}
                >
                  {scope().name} ({scope().key})
                </MenuCheckboxItem>
              )}
            </For>
          </MenuPopup>
        )}
      </Presence>
    </>
  );
}
