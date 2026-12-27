// Follows SourceControlTokenSettings.tsx, SourceControlHostSettings.tsx,
// SourceControlAccountSettings.tsx and SourceControlAppSignInSettings.tsx in
// apps/web/src/components/settings.
import {
  readHostCredentialSettings,
  type SourceControlAppSignIn,
  type SourceControlDefinition,
  type SourceControlHostCredentials,
  sourceControlHostSettingsFields,
} from "@t3tools/client-runtime/source-control-clients";
import {
  acceptsSecretReference,
  isSecretReference,
  type RepositoryIdentity,
  type ServerSettings,
  type SettingsSecretValue,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import type { JSX } from "@solidjs/web";
import {
  createMemo,
  createSignal,
  For,
  Match,
  Show,
  Switch as SolidSwitch,
  untrack,
} from "solid-js";
import { useDispatch, useEntity, useProvider, useSelect } from "treflex-solid";

import appIconUrl from "../../../assets/prod/t3-black-web-apple-touch-180.png";
import { copyText } from "./clipboard";
import { CopyButton } from "./CopyButton";
import Environment from "./Environment";
import { BookMarked, Check, ExternalLink, Eye, EyeOff, Plus, Users, X } from "./icons";
import type { IWireSettingsPatch } from "./Infrastructure/settings";
import { RedactedLogin, RedactedText } from "./RedactedText";
import { SecretSourceInput, useSecretSources } from "./SecretSourceInput";
import { saveSecretSettings, saveServerSettings, timestampFormat } from "./Settings";
import { SettingsRowFrame } from "./SettingsView";
import {
  changedHosts,
  hostLogins,
  hostRules,
  type IHostChange,
  type IHostLogins,
  type IRuleKind,
  newRuleAccount,
  ruleCandidates,
  ruleChange,
} from "./sourceControlAccounts";
import type { IDiscoveredHost } from "./sourceControlDiscovery";
import SourceControlPage, {
  cancelSignIn,
  scanSourceControl,
  signInToHost,
} from "./SourceControlPage";
import { shortTimestamp } from "./timestamps";
import { Button, buttonVariants, inlineButtonVariants } from "./ui/Button";
import { DraftInput } from "./ui/DraftInput";
import { Input } from "./ui/Input";
import { Label } from "./ui/Label";
import { MenuGroup, MenuGroupLabel, MenuItem, MenuPopup, openMenuFromKeys } from "./ui/Menu";
import { Presence } from "./ui/Presence";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "./ui/Select";
import { Spinner } from "./ui/Spinner";
import { Switch } from "./ui/Switch";

const CODE = "rounded bg-muted px-1 py-px text-2xs";
const FINE_PRINT = "m-0 text-xs text-muted-foreground";
const SPLIT = "flex items-center justify-between gap-3";
const FIELD = "w-full min-w-0 md:w-56";

const hasSecret = (value: SettingsSecretValue | undefined) =>
  typeof value === "string" ? value.length > 0 : value !== undefined;

function OutLink(props: { href: string; children: JSX.Element }) {
  return (
    <a class={inlineButtonVariants()} href={props.href} target="_blank" rel="noreferrer noopener">
      {props.children}
      <ExternalLink aria-hidden="true" class="size-3" />
    </a>
  );
}

function useHostSettings(kind: () => string) {
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const page = useProvider(SourceControlPage);
  const dispatch = useDispatch();
  const [saving, setSaving] = createSignal(false);
  const stored = () =>
    environmentState().Replica.Config?.settings.sourceControlHosts as
      | ServerSettings["sourceControlHosts"]
      | undefined;
  /** Saves some of the host's settings, then scans again to see what they changed. */
  const save = async (fields: Record<string, unknown>, holds: "secret" | "choice") => {
    const patch = { sourceControlHosts: { [kind()]: fields } } as IWireSettingsPatch;
    setSaving(true);
    const saved = await dispatch(
      holds === "secret" ? saveSecretSettings : saveServerSettings,
      environment,
      patch,
    );
    setSaving(false);
    if (saved !== true) return false;
    void dispatch(scanSourceControl, page);
    return true;
  };
  return {
    saving,
    save,
    fields: (): Record<string, unknown> => ({ ...stored()?.[kind()] }),
    credentials: createMemo(() =>
      readHostCredentialSettings({ sourceControlHosts: stored() ?? {} }, kind()),
    ),
  };
}

/** What's behind a provider's row: its sign-ins, tokens and accounts. */
export function SourceControlHostPanel(props: {
  definition: SourceControlDefinition;
  host: IDiscoveredHost;
}) {
  const appSignIn = () =>
    props.host.AppSignIn ? props.definition.credentials?.appSignIn : undefined;
  return (
    <Show
      when={props.definition.credentials}
      fallback={<HostFields definition={props.definition} />}
    >
      {(credentials) => (
        <div class="grid gap-6">
          <Show when={appSignIn()}>
            {(app) => (
              <>
                <AppSignIn definition={props.definition} app={app()} host={props.host} />
                <div class="flex items-center gap-3 text-2xs text-muted-foreground">
                  <span aria-hidden="true" class="h-px flex-1 bg-border" />
                  Or use your own credentials
                  <span aria-hidden="true" class="h-px flex-1 bg-border" />
                </div>
              </>
            )}
          </Show>
          <HostToken definition={props.definition} credentials={credentials()} />
          <Show when={props.host.Available}>
            <HostAccounts
              definition={props.definition}
              credentials={credentials()}
              host={props.host}
            />
          </Show>
        </div>
      )}
    </Show>
  );
}

function HostToken(props: {
  definition: SourceControlDefinition;
  credentials: SourceControlHostCredentials;
}) {
  const settings = useHostSettings(() => props.definition.kind);
  const publicHost = () => props.definition.publicHost ?? "";
  const [host, setHost] = createSignal(untrack(publicHost));
  const sources = useSecretSources();
  const [draft, setDraft] = createSignal<{ Host: string; Token: SettingsSecretValue } | null>(null);
  const target = () => host().trim().toLowerCase();
  const tokens = () => settings.credentials().tokens;
  const saved = () => tokens()[target()];
  // What was typed for one host never saves to another.
  const entered = (): SettingsSecretValue => {
    const held = draft();
    if (held !== null && held.Host === target()) return held.Token;
    const token = saved();
    return isSecretReference(token) ? token : "";
  };
  const submission = () => {
    const token = entered();
    return typeof token === "string" ? token.trim() : token;
  };
  const savedHosts = () =>
    Object.entries(tokens())
      .filter(([, token]) => hasSecret(token))
      .map(([name]) => name);
  const id = (part: string) => `${props.definition.kind}-token-${part}`;
  const save = async (token: SettingsSecretValue) => {
    // The whole map goes up: the other tokens' redaction markers keep their values.
    if (await settings.save({ tokens: { ...tokens(), [target()]: token } }, "secret")) {
      setDraft(null);
    }
  };
  return (
    <form
      class="grid gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (target() !== "" && submission() !== "") void save(submission());
      }}
    >
      <fieldset disabled={settings.saving()} class="contents">
        <p class={`max-w-2xl leading-relaxed ${FINE_PRINT}`}>
          A token saved here is used before{" "}
          <code class={CODE}>{props.credentials.tokenEnvVar}</code> and the{" "}
          <code class={CODE}>{props.credentials.cliName}</code> login, so {props.definition.label}{" "}
          works without the {props.credentials.cliLabel}. Give it {props.credentials.tokenAccess}.{" "}
          <Show when={target() || publicHost()}>
            {(name) => (
              <OutLink href={props.credentials.newTokenUrl(name())}>Create a token</OutLink>
            )}
          </Show>
        </p>
        <div class="grid gap-3 sm:grid-cols-[12rem_1fr]">
          <div class="grid gap-1.5">
            <Label for={id("host")}>Host</Label>
            <Input
              dir="ltr"
              id={id("host")}
              autocomplete="off"
              size="sm"
              placeholder={publicHost()}
              value={host()}
              onInput={(event) => setHost(event.currentTarget.value)}
            />
          </div>
          <div class="grid gap-1.5">
            <Label for={id("value")}>Token</Label>
            <SecretSourceInput
              id={id("value")}
              label={`${props.definition.label} token`}
              configured={hasSecret(saved()) && !isSecretReference(saved())}
              value={entered()}
              sources={sources()}
              onInput={(text) => setDraft({ Host: target(), Token: text })}
              onSecretChange={(secret) => setDraft({ Host: target(), Token: secret ?? "" })}
            />
          </div>
        </div>
        <div class={SPLIT}>
          <p class={FINE_PRINT}>
            {savedHosts().length === 0
              ? `No token saved; the server uses ${props.credentials.tokenEnvVar} or the ${props.credentials.cliName} login.`
              : `Saved for ${savedHosts().join(", ")}.`}
          </p>
          <div class="flex shrink-0 gap-2">
            <Show when={hasSecret(saved())}>
              <Button
                size="xs"
                variant="outline"
                disabled={settings.saving()}
                onClick={() => void save("")}
              >
                Remove
              </Button>
            </Show>
            <Button
              type="submit"
              size="xs"
              disabled={target() === "" || submission() === "" || settings.saving()}
            >
              Save
            </Button>
          </div>
        </div>
      </fieldset>
    </form>
  );
}

const linkOf = (settings: NonNullable<SourceControlDefinition["settings"]>, key: string) => {
  const field = settings.fields[key]!;
  const annotations = Schema.resolveAnnotationsKey(field) ?? Schema.resolveAnnotations(field);
  return annotations?.providerSettingsForm?.descriptionLink;
};

/** The settings a host without a command line login declares, such as Bitbucket's tokens. */
function HostFields(props: { definition: SourceControlDefinition }) {
  const settings = useHostSettings(() => props.definition.kind);
  const declared = () => {
    const schema = props.definition.settings;
    if (schema === undefined) return [];
    return sourceControlHostSettingsFields(schema).map((field) => ({
      ...field,
      link: linkOf(schema, field.key),
      readsReference: acceptsSecretReference(schema.fields[field.key]!),
    }));
  };
  const sources = useSecretSources();
  const clearAll = () =>
    settings.save(
      Object.fromEntries(Object.keys(settings.fields()).map((key) => [key, ""])),
      "secret",
    );
  const savedAny = () => Object.values(settings.fields()).some((value) => value !== "");
  return (
    <fieldset disabled={settings.saving()} class="contents">
      <For each={declared()} keyed={(field) => field.key}>
        {(field) => {
          const id = () => `source-control-${props.definition.kind}-${field().key}`;
          const value = () => settings.fields()[field().key];
          const configured = () => hasSecret(value() as SettingsSecretValue | undefined);
          const reference = () => {
            const held = value();
            return isSecretReference(held) ? held : "";
          };
          return (
            <SettingsRowFrame
              title={<label for={id()}>{field().label}</label>}
              description={
                <>
                  {field().description}
                  <Show when={field().link}>
                    {(link) => (
                      <>
                        {" "}
                        <OutLink href={link().href}>{link().label}</OutLink>
                      </>
                    )}
                  </Show>
                </>
              }
              control={
                <Show
                  when={field().secret}
                  fallback={
                    <div class={FIELD}>
                      <DraftInput
                        id={id()}
                        size="sm"
                        spellcheck="false"
                        placeholder={field().placeholder}
                        value={typeof value() === "string" ? String(value()) : ""}
                        onCommit={(next) =>
                          void settings.save({ [field().key]: next.trim() }, "secret")
                        }
                      />
                    </div>
                  }
                >
                  <div
                    class={`flex items-start gap-2 w-full min-w-0 ${field().readsReference ? "md:w-80" : "md:w-56"}`}
                  >
                    <SecretSourceInput
                      id={id()}
                      label={field().label}
                      configured={configured() && !isSecretReference(value())}
                      value={reference()}
                      sources={field().readsReference ? sources() : []}
                      onCommit={(next) => void settings.save({ [field().key]: next }, "secret")}
                      onSecretChange={(secret) =>
                        void settings.save({ [field().key]: secret ?? "" }, "secret")
                      }
                    />
                    <Show when={configured()}>
                      <Button
                        size="icon-sm"
                        variant="ghost-destructive"
                        aria-label={`Clear ${field().label}`}
                        onClick={() => void settings.save({ [field().key]: "" }, "secret")}
                      >
                        <X class="size-3.5" />
                      </Button>
                    </Show>
                  </div>
                </Show>
              }
            />
          );
        }}
      </For>
      <Show when={savedAny()}>
        <div class="flex justify-end pt-2">
          <Button size="xs" variant="outline" onClick={() => void clearAll()}>
            Remove
          </Button>
        </div>
      </Show>
    </fieldset>
  );
}

function HostAccounts(props: {
  definition: SourceControlDefinition;
  credentials: SourceControlHostCredentials;
  host: IDiscoveredHost;
}) {
  const [revealed, setRevealed] = createSignal(false);
  const settings = useHostSettings(() => props.definition.kind);
  const groups = createMemo(() => hostLogins(props.host.Auth.Logins, settings.credentials().hosts));
  return (
    <Show
      when={groups().length > 0}
      fallback={
        <p class={FINE_PRINT}>
          Sign in with <code class={CODE}>{props.credentials.loginCommand}</code> on the server
          host, then rescan to choose accounts here.
        </p>
      }
    >
      <div class="grid gap-4">
        <div class={SPLIT}>
          <p class={`max-w-2xl leading-relaxed ${FINE_PRINT}`}>
            Choose which <code class={CODE}>{props.credentials.cliName}</code> login each{" "}
            {props.definition.label} host uses, or turn a host off.
          </p>
          <Button
            size="icon-xs"
            variant="ghost-muted"
            aria-label={`${revealed() ? "Hide" : "Reveal"} ${props.definition.label} accounts`}
            aria-pressed={revealed() ? "true" : "false"}
            onClick={() => setRevealed(!revealed())}
          >
            <Show when={revealed()} fallback={<Eye />}>
              <EyeOff />
            </Show>
          </Button>
        </div>
        <For each={groups()} keyed={(group) => group.Host}>
          {(group) => (
            <HostAccountGroup
              definition={props.definition}
              credentials={props.credentials}
              group={group()}
              settings={settings}
              revealed={revealed()}
              onToggleRevealed={() => setRevealed(!revealed())}
            />
          )}
        </For>
      </div>
    </Show>
  );
}

// A value no login can have, since logins never contain spaces.
const ACTIVE_ACCOUNT = "active cli account";

function HostAccountGroup(props: {
  definition: SourceControlDefinition;
  credentials: SourceControlHostCredentials;
  group: IHostLogins;
  settings: ReturnType<typeof useHostSettings>;
  revealed: boolean;
  onToggleRevealed: () => void;
}) {
  const environmentState = useEntity(useProvider(Environment));
  const label = () => props.definition.label;
  const cliName = () => props.credentials.cliName;
  const hosts = () => props.settings.credentials().hosts;
  const choice = () => hosts()[props.group.Host];
  const enabled = () => choice()?.enabled ?? true;
  const pinned = () => choice()?.account;
  const stale = () => {
    const account = pinned();
    return account !== undefined && !props.group.Selectable.includes(account);
  };
  const selected = () => (stale() ? ACTIVE_ACCOUNT : (pinned() ?? ACTIVE_ACCOUNT));
  const locked = () => props.settings.saving() || !enabled();
  const rules = createMemo(() => hostRules(choice()));
  const candidates = createMemo(() =>
    ruleCandidates(
      props.definition.kind,
      props.group.Host,
      Object.values(environmentState().Replica.Shell.Projects).map(
        (project) => project.repositoryIdentity as RepositoryIdentity | null | undefined,
      ),
      choice(),
    ),
  );
  const save = (change: IHostChange) =>
    void props.settings.save({ hosts: changedHosts(hosts(), props.group.Host, change) }, "choice");
  const addRule = (kind: IRuleKind, name: string) => {
    const account = newRuleAccount(props.group, choice(), kind, name);
    if (account !== null) save(ruleChange(choice(), kind, name, account));
  };
  const activeLabel = () => (
    <span class="min-w-0 truncate">
      Active {cliName()} account
      <Show when={props.group.Active}>
        {(account) => (
          <>
            {" "}
            (<RedactedLogin revealed={props.revealed} account={account()} />)
          </>
        )}
      </Show>
    </span>
  );
  return (
    <div class="grid gap-2">
      <div class={SPLIT}>
        <div class="min-w-0 space-y-0.5">
          <span class="text-xs font-medium text-foreground">{props.group.Host}</span>
          <Show when={props.group.Selectable.length === 1 ? props.group.Selectable[0] : undefined}>
            {(account) => (
              <p class="m-0 flex min-w-0 items-center gap-1 text-xs text-muted-foreground">
                <span>Signed in as</span>
                <RedactedLogin
                  revealed={props.revealed}
                  account={account()}
                  onToggle={props.onToggleRevealed}
                />
              </p>
            )}
          </Show>
        </div>
        <Switch
          checked={enabled()}
          disabled={props.settings.saving()}
          aria-label={`Use ${label()} on ${props.group.Host}`}
          onCheckedChange={(checked) => save({ enabled: checked })}
        />
      </div>
      <Show when={props.group.Selectable.length > 1}>
        <div class={SPLIT}>
          <span class="text-xs text-muted-foreground">
            {props.credentials.accountRules ? "Default account" : "Account"}
          </span>
          <div class="w-64 max-w-full">
            <Select
              value={selected()}
              disabled={locked()}
              onValueChange={(value) => save({ account: value === ACTIVE_ACCOUNT ? null : value })}
            >
              <SelectTrigger size="sm" aria-label={`${label()} account for ${props.group.Host}`}>
                <SelectValue>
                  <Show when={selected() !== ACTIVE_ACCOUNT} fallback={activeLabel()}>
                    <RedactedLogin revealed={props.revealed} account={selected()} />
                  </Show>
                </SelectValue>
              </SelectTrigger>
              <SelectPopup align="end" alignItemWithTrigger={false}>
                <SelectItem value={ACTIVE_ACCOUNT}>{activeLabel()}</SelectItem>
                <LoginItems accounts={props.group.Selectable} revealed={props.revealed} />
              </SelectPopup>
            </Select>
          </div>
        </div>
      </Show>
      <Show when={stale()}>
        <div class={SPLIT}>
          <p class="m-0 text-xs text-warning">
            The chosen login is no longer signed in, so the active {cliName()} login is used.
          </p>
          <Button
            size="xs"
            variant="outline"
            disabled={props.settings.saving()}
            onClick={() => save({ account: null })}
          >
            Use active login
          </Button>
        </div>
      </Show>
      <For each={props.group.Broken} keyed={(login) => login.account}>
        {(login) => (
          <p class="m-0 flex min-w-0 flex-wrap items-center gap-1 text-xs text-muted-foreground/70">
            <RedactedLogin
              revealed={props.revealed}
              account={login().account}
              onToggle={props.onToggleRevealed}
            />
            <span>
              can't be used: {login().error ?? `${cliName()} reports this login as invalid.`}
            </span>
          </p>
        )}
      </For>
      <Show
        when={
          props.credentials.accountRules === true &&
          (props.group.Selectable.length > 1 || rules().length > 0)
        }
      >
        <div class="grid gap-2">
          <div class={SPLIT}>
            <span class="text-xs text-muted-foreground">Overrides</span>
            <AddRuleMenu
              candidates={candidates()}
              disabled={locked() || props.group.Selectable.length < 2}
              onAdd={addRule}
            />
          </div>
          <Show
            when={rules().length > 0}
            fallback={
              <p class={FINE_PRINT}>
                Every repository uses the default account. Add an override to use another login for
                one owner or repository.
              </p>
            }
          >
            <div class="divide-y divide-border/50 rounded-lg border border-border/60">
              <For each={rules()} keyed={(rule) => `${rule.Kind}:${rule.Name}`}>
                {(rule) => (
                  <RuleRow
                    kind={rule().Kind}
                    name={rule().Name}
                    account={rule().Account}
                    accounts={props.group.Selectable}
                    revealed={props.revealed}
                    disabled={locked()}
                    label={`${label()} account for ${rule().Name} on ${props.group.Host}`}
                    onChange={(account) =>
                      save(ruleChange(choice(), rule().Kind, rule().Name, account))
                    }
                  />
                )}
              </For>
            </div>
          </Show>
        </div>
      </Show>
      <Show when={props.group.EnvironmentVariable}>
        <p class="m-0 text-xs text-warning">
          {props.group.EnvironmentVariable} is set on the server, so it overrides the account chosen
          here until it is unset.
        </p>
      </Show>
    </div>
  );
}

function LoginItems(props: { accounts: string[]; revealed: boolean }) {
  return (
    <For each={props.accounts}>
      {(account, index) => (
        <SelectItem value={account}>
          <RedactedLogin
            revealed={props.revealed}
            account={account}
            label={`Account ${index() + 1}`}
          />
        </SelectItem>
      )}
    </For>
  );
}

function RuleRow(props: {
  kind: IRuleKind;
  name: string;
  account: string;
  accounts: string[];
  revealed: boolean;
  disabled: boolean;
  label: string;
  onChange: (account: string | null) => void;
}) {
  const stale = () => !props.accounts.includes(props.account);
  return (
    <div class="flex items-center gap-3 px-3 py-2">
      <RuleIcon kind={props.kind} class="size-3.5 shrink-0 text-muted-foreground" />
      <div class="min-w-0 flex-1">
        <p class="m-0 truncate text-xs text-foreground">{props.name}</p>
        <SolidSwitch>
          <Match when={stale()}>
            <p class="m-0 text-2xs text-warning">
              This login is no longer signed in, so {props.name} uses the default account.
            </p>
          </Match>
          <Match when={props.kind === "owner"}>
            <p class="m-0 text-2xs text-muted-foreground">All of this owner's repositories</p>
          </Match>
        </SolidSwitch>
      </div>
      <div class="w-56 max-w-full">
        <Select value={props.account} disabled={props.disabled} onValueChange={props.onChange}>
          <SelectTrigger size="sm" aria-label={props.label}>
            <SelectValue>
              <RedactedLogin revealed={props.revealed} account={props.account} />
            </SelectValue>
          </SelectTrigger>
          <SelectPopup align="end" alignItemWithTrigger={false}>
            <LoginItems accounts={props.accounts} revealed={props.revealed} />
          </SelectPopup>
        </Select>
      </div>
      <Button
        size="icon-xs"
        variant="ghost-muted"
        disabled={props.disabled}
        aria-label={`Remove override for ${props.name}`}
        onClick={() => props.onChange(null)}
      >
        <X />
      </Button>
    </div>
  );
}

function RuleIcon(props: { kind: IRuleKind; class?: string }) {
  return (
    <Show
      when={props.kind === "owner"}
      fallback={<BookMarked aria-hidden="true" class={props.class ?? ""} />}
    >
      <Users aria-hidden="true" class={props.class ?? ""} />
    </Show>
  );
}

function AddRuleMenu(props: {
  candidates: ReturnType<typeof ruleCandidates>;
  disabled: boolean;
  onAdd: (kind: IRuleKind, name: string) => void;
}) {
  const [menu, setMenu] = createSignal<HTMLElement | null>(null);
  const toggle = (trigger: HTMLElement) => setMenu(menu() === null ? trigger : null);
  const groups = () =>
    [
      { Kind: "owner" as const, Label: "Repository owners", Names: props.candidates.Owners },
      { Kind: "repository" as const, Label: "Repositories", Names: props.candidates.Repositories },
    ].filter((group) => group.Names.length > 0);
  return (
    <>
      <Button
        size="xs"
        variant="outline"
        disabled={props.disabled || groups().length === 0}
        aria-haspopup="menu"
        aria-expanded={menu() === null ? "false" : "true"}
        onClick={(event) => toggle(event.currentTarget)}
        onKeyDown={(event) => {
          const trigger = event.currentTarget;
          openMenuFromKeys(event, () => toggle(trigger));
        }}
      >
        <Plus />
        Add override
      </Button>
      <Presence when={menu()} keyed>
        {(trigger) => (
          <MenuPopup anchor={trigger()} align="end" class="max-h-80" onClose={() => setMenu(null)}>
            <For each={groups()} keyed={(group) => group.Kind}>
              {(group) => (
                <MenuGroup>
                  <MenuGroupLabel>{group().Label}</MenuGroupLabel>
                  <For each={group().Names}>
                    {(name) => (
                      <MenuItem onClick={() => props.onAdd(group().Kind, name)}>
                        <RuleIcon kind={group().Kind} />
                        {name}
                      </MenuItem>
                    )}
                  </For>
                </MenuGroup>
              )}
            </For>
          </MenuPopup>
        )}
      </Presence>
    </>
  );
}

function AppSignIn(props: {
  definition: SourceControlDefinition;
  app: SourceControlAppSignIn;
  host: IDiscoveredHost;
}) {
  const environment = useProvider(Environment);
  const page = useProvider(SourceControlPage);
  const state = useEntity(page);
  const dispatch = useDispatch();
  const times = useSelect(timestampFormat, environment);
  const settings = useHostSettings(() => props.definition.kind);
  const host = () => props.app.hosts[0] ?? "";
  const signedIn = () => (settings.credentials().signIns[host()] ?? "").length > 0;
  const tokenOverrides = () => hasSecret(settings.credentials().tokens[host()]);
  const attempt = () => {
    const held = state().SignIn;
    return !signedIn() && held?.Provider === props.definition.kind ? held : null;
  };
  const prompt = () => attempt()?.Prompt ?? null;
  const failed = () => attempt()?.Failed ?? null;
  const starting = () => attempt() !== null && prompt() === null && failed() === null;
  const signOut = async () => {
    await dispatch(cancelSignIn, page);
    // The whole map goes up: the other hosts' redaction markers keep their sessions.
    await settings.save({ signIns: { ...settings.credentials().signIns, [host()]: "" } }, "secret");
  };
  return (
    <div
      class={`overflow-hidden rounded-xl border bg-card ${failed() === null ? "border-border" : "border-destructive/40"}`}
    >
      <div class="flex items-center gap-3 p-3">
        <div class="relative size-10 shrink-0">
          <img src={appIconUrl} alt="" class="size-full" />
          <Show when={signedIn()}>
            <span class="absolute -right-1 -bottom-1 grid size-4 place-items-center rounded-full bg-success text-white ring-2 ring-card">
              <Check aria-hidden="true" class="size-2.5" stroke-width={3} />
            </span>
          </Show>
        </div>
        <div class="min-w-0 flex-1 space-y-0.5">
          <p class="m-0 text-sm font-medium text-foreground">{props.app.appName}</p>
          <div class="text-xs text-muted-foreground">
            <SolidSwitch fallback="A far higher GitHub API rate limit than a personal token or gh login.">
              <Match when={signedIn() && tokenOverrides()}>
                Signed in, but the token saved below is used while it can be read.
              </Match>
              <Match when={signedIn() ? props.host.Auth.Account : null}>
                {(account) => (
                  <span class="flex min-w-0 items-center gap-1">
                    Signed in as
                    <RedactedText
                      value={account()}
                      label="Signed-in GitHub account"
                      revealTip="Show account"
                      hideTip="Hide account"
                    />
                  </span>
                )}
              </Match>
              <Match when={signedIn()}>Signed in</Match>
              <Match when={prompt()}>Approve the app on GitHub to finish signing in.</Match>
            </SolidSwitch>
          </div>
        </div>
        <div class="shrink-0">
          <SolidSwitch
            fallback={
              <Button
                size="xs"
                disabled={starting()}
                onClick={() => void dispatch(signInToHost, page, props.definition.kind, host())}
              >
                <Show when={starting()}>
                  <Spinner />
                </Show>
                {failed() === null ? "Sign in with GitHub" : "Try again"}
              </Button>
            }
          >
            <Match when={signedIn()}>
              <Button
                size="xs"
                variant="outline"
                disabled={settings.saving()}
                onClick={() => void signOut()}
              >
                Sign out
              </Button>
            </Match>
            <Match when={prompt()}>
              <Button size="xs" variant="ghost" onClick={() => void dispatch(cancelSignIn, page)}>
                Cancel
              </Button>
            </Match>
          </SolidSwitch>
        </div>
      </div>
      <Show when={prompt()}>
        {(held) => (
          <div class="grid gap-4 border-t border-border bg-muted/40 px-3 py-4 sm:grid-cols-[auto_1fr] sm:items-center sm:gap-6">
            <div class="flex items-center gap-2">
              <DeviceCode code={held().UserCode} />
              <CopyButton text={held().UserCode} label="Copy code" size="icon-xs" />
            </div>
            <div class="grid gap-2 sm:justify-items-end">
              <a
                class={buttonVariants({ size: "sm" })}
                href={held().VerificationUri}
                target="_blank"
                rel="noreferrer noopener"
                onClick={() => void copyText(held().UserCode)}
              >
                Copy code & open GitHub
                <ExternalLink aria-hidden="true" class="size-3.5" />
              </a>
              <p class="m-0 flex items-center gap-1.5 text-xs text-muted-foreground">
                <span aria-hidden="true" class="size-1.5 rounded-full bg-warning" />
                Waiting for approval · code expires at{" "}
                {shortTimestamp(new Date(held().ExpiresAt).toISOString(), times())}
              </p>
            </div>
          </div>
        )}
      </Show>
      <Show when={signedIn()}>
        <div class="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
          <span class="min-w-0 flex-1">
            Reaches repositories in accounts and organizations that installed the app.
          </span>
          <OutLink href={props.app.installUrl}>Install on an organization</OutLink>
          <OutLink href={props.app.revokeUrl}>Manage on GitHub</OutLink>
        </div>
      </Show>
      <Show when={failed()}>
        <p
          role="alert"
          class="m-0 border-t border-destructive/20 bg-destructive/5 px-3 py-2 text-xs text-destructive"
        >
          {failed()}
        </p>
      </Show>
    </div>
  );
}

/** The code one cell to a character, as GitHub prints it. */
function DeviceCode(props: { code: string }) {
  return (
    <div class="flex items-center gap-1 font-mono text-lg font-medium">
      <span class="sr-only">{props.code}</span>
      <For each={[...props.code]} keyed={false}>
        {(char) => (
          <Show
            when={char() !== "-"}
            fallback={
              <span aria-hidden="true" class="px-0.5 text-muted-foreground">
                –
              </span>
            }
          >
            <span
              aria-hidden="true"
              class="grid h-10 w-8 place-items-center rounded-md border border-border bg-background shadow-xs"
            >
              {char()}
            </span>
          </Show>
        )}
      </For>
    </div>
  );
}
