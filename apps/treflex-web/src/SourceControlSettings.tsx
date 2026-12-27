// Follows apps/web/src/components/settings/SourceControlSettings.tsx.
import { isSourceControlProviderOffered } from "@t3tools/client-runtime/operations/projects";
import { sourceControlClients } from "@t3tools/client-runtime/source-control-clients";
import { SourceControlProviderKind } from "@t3tools/contracts";
import type { JSX } from "@solidjs/web";
import { createSignal, For, Match, onFlush, Show, Switch as SolidSwitch, untrack } from "solid-js";
import { useDispatch, useEntity, useInFlight, useProvider } from "treflex-solid";

import Environment from "./Environment";
import { ChevronDown, GitBranch, GitPullRequestArrow } from "./icons";
import { IssueTrackers } from "./IssueTrackers";
import { takeAwaitedSetting } from "./navigation";
import { RedactedText } from "./RedactedText";
import { saveServerSettings } from "./Settings";
import { hostSettingsId, SETTINGS_SECTIONS, VERSION_CONTROL_ID } from "./settingsPages";
import { Sections, SettingsSection } from "./SettingsView";
import {
  hostSummary,
  hostTone,
  type IDiscoveredHost,
  type IDiscoveredTool,
  type IDiscovery,
  type IToolTone,
  type IVersionControl,
  versionControlSummary,
  versionControlTone,
} from "./sourceControlDiscovery";
import { SourceControlHostPanel } from "./SourceControlHostPanel";
import { SourceControlIcon } from "./sourceControlIcon";
import SourceControlPage, { type ISourceControlPage, scanSourceControl } from "./SourceControlPage";
import { GitIcon } from "./trackerIcon";
import { Badge } from "./ui/Badge";
import { Button } from "./ui/Button";
import { Collapsible, CollapsiblePanel } from "./ui/Collapsible";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "./ui/Empty";
import { RefreshIcon } from "./ui/RefreshIcon";
import { Skeleton } from "./ui/Skeleton";
import { Switch } from "./ui/Switch";

const VERSION_CONTROL = "Version Control";
const PROVIDERS = "Source control providers";

const TONES: Record<IToolTone, string> = {
  ready: "bg-success",
  missing: "bg-warning",
  idle: "bg-muted-foreground/35",
};

export function SourceControlSettings(props: { state: ISourceControlPage }) {
  const sections = SETTINGS_SECTIONS["source-control"];
  return (
    <SourceControlPage value={props.state}>
      <Sections sections={sections.slice(0, 1)} />
      <Discovery />
      <IssueTrackers />
      <Sections sections={sections.slice(1)} />
    </SourceControlPage>
  );
}

function Discovery() {
  const page = useProvider(SourceControlPage);
  const state = useEntity(page);
  const dispatch = useDispatch();
  const scanning = useInFlight(scanSourceControl, () => state());
  const scan = () => void dispatch(scanSourceControl, page);
  const found = (): IDiscovery | null => {
    const held = state().Discovery;
    return held !== null && held.VersionControl.length + held.Hosts.length > 0 ? held : null;
  };
  const scanButton = () => (
    <Button
      size="icon-xs"
      variant="ghost-muted"
      disabled={scanning()}
      aria-label="Rescan server environment"
      data-tip="Rescan Git and hosting integrations"
      onClick={scan}
    >
      <RefreshIcon refreshing={scanning()} />
    </Button>
  );
  return (
    <SolidSwitch
      fallback={
        <SettingsSection title="Server environment">
          <Empty data-setting-id={VERSION_CONTROL_ID}>
            <EmptyMedia variant="icon">
              <GitPullRequestArrow />
            </EmptyMedia>
            <EmptyHeader>
              <EmptyTitle>
                {state().DiscoveryError === null
                  ? "Nothing detected yet"
                  : "Could not scan the server environment"}
              </EmptyTitle>
              <EmptyDescription>
                {state().DiscoveryError ??
                  "Install Git on the server, add optional hosting integrations or credentials your workspace needs, then rescan."}
              </EmptyDescription>
            </EmptyHeader>
            <EmptyContent>
              <Button size="sm" variant="outline" disabled={scanning()} onClick={scan}>
                <RefreshIcon size="sm" refreshing={scanning()} />
                Scan
              </Button>
            </EmptyContent>
          </Empty>
        </SettingsSection>
      }
    >
      <Match when={state().Discovery === null && (scanning() || state().DiscoveryError === null)}>
        <SettingsSection title={VERSION_CONTROL} action={scanButton()}>
          <SkeletonRows settingId={VERSION_CONTROL_ID} />
        </SettingsSection>
        <SettingsSection title={PROVIDERS}>
          <SkeletonRows />
        </SettingsSection>
      </Match>
      <Match when={found()}>
        {(discovery) => (
          <>
            <Show when={discovery().VersionControl.length > 0}>
              <SettingsSection title={VERSION_CONTROL} action={scanButton()}>
                <For each={discovery().VersionControl} keyed={(tool) => tool.Kind}>
                  {(tool, index) => (
                    <VersionControlRow
                      tool={tool()}
                      settingId={index() === 0 ? VERSION_CONTROL_ID : undefined}
                    />
                  )}
                </For>
              </SettingsSection>
            </Show>
            <Show when={discovery().Hosts.length > 0}>
              <SettingsSection
                title={PROVIDERS}
                action={discovery().VersionControl.length > 0 ? undefined : scanButton()}
              >
                <For each={discovery().Hosts} keyed={(host) => host.Kind}>
                  {(host) => <HostRow host={host()} />}
                </For>
              </SettingsSection>
            </Show>
          </>
        )}
      </Match>
    </SolidSwitch>
  );
}

const ROW = "transition-colors first:rounded-t-xl last:rounded-b-xl hover:bg-muted/20";
const SPLIT = "flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between";
const DOT = "pointer-events-none absolute -top-0.5 -left-0.5 size-2";

function SkeletonRows(props: { settingId?: string }) {
  return (
    <For each={[props.settingId, undefined]}>
      {(settingId) => (
        <div
          class="px-3 py-3 first:rounded-t-xl last:rounded-b-xl sm:px-4"
          data-setting-id={settingId}
        >
          <div class={SPLIT}>
            <div class="min-w-0 flex-1 space-y-2">
              <div class="flex items-center gap-2">
                <span class="relative inline-flex size-5 shrink-0 items-center justify-center">
                  <Skeleton class="size-4.5" />
                  <Skeleton shape="pill" class={DOT} aria-hidden="true" />
                </span>
                <Skeleton shape="pill" class="h-4 w-28" />
                <Skeleton shape="pill" class="h-5 w-14" />
              </div>
              <Skeleton shape="pill" class="h-3 w-full max-w-xs" />
            </div>
            <div class="flex shrink-0 items-center gap-2">
              <Skeleton class="size-7" />
              <Skeleton shape="pill" class="h-5 w-9" />
            </div>
          </div>
        </div>
      )}
    </For>
  );
}

/** A tool's mark, name, version, badge and summary, with its controls beside them. */
function ToolLine(props: {
  tool: IDiscoveredTool;
  icon: JSX.Element;
  tone: IToolTone;
  badge: JSX.Element;
  summary: JSX.Element;
  children: JSX.Element;
}) {
  return (
    <div class="px-3 py-3 sm:px-4">
      <div class={SPLIT}>
        <div class="min-w-0 flex-1 space-y-1">
          <div class="flex min-w-0 flex-wrap items-center gap-2">
            <span class="relative inline-flex size-5 shrink-0 items-center justify-center">
              {props.icon}
              <span
                aria-hidden="true"
                class={`${DOT} rounded-full ring-2 ring-background ${TONES[props.tone]}`}
              />
            </span>
            <span class="truncate text-sm font-medium text-foreground">{props.tool.Label}</span>
            <Show when={props.tool.Version}>
              <code class="text-xs text-muted-foreground">{props.tool.Version}</code>
            </Show>
            {props.badge}
          </div>
          <p class="m-0 flex min-w-0 flex-wrap items-center gap-x-1 text-xs leading-normal text-muted-foreground/80">
            {props.summary}
          </p>
        </div>
        <div class="flex w-full shrink-0 items-center gap-2 sm:w-auto sm:justify-end">
          {props.children}
        </div>
      </div>
    </div>
  );
}

const MARK = "size-4.5 text-foreground/80";

function VersionControlRow(props: { tool: IVersionControl; settingId: string | undefined }) {
  return (
    <div
      class={`${ROW} ${props.tool.Implemented ? "" : "opacity-80"}`}
      data-setting-id={props.settingId}
    >
      <ToolLine
        tool={props.tool}
        tone={versionControlTone(props.tool)}
        icon={
          <Show when={props.tool.Kind === "git"} fallback={<GitBranch class={MARK} />}>
            <GitIcon class={MARK} />
          </Show>
        }
        badge={
          <Show when={!props.tool.Implemented}>
            <Badge variant="warning" size="sm">
              Coming Soon
            </Badge>
          </Show>
        }
        summary={versionControlSummary(props.tool)}
      >
        <Show when={props.tool.Implemented}>
          <Switch
            checked={props.tool.Available}
            disabled
            aria-label={`${props.tool.Label} availability`}
            onCheckedChange={() => {}}
          />
        </Show>
      </ToolLine>
    </div>
  );
}

function HostRow(props: { host: IDiscoveredHost }) {
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const dispatch = useDispatch();
  const definition = () => sourceControlClients.find(props.host.Kind);
  const settingId = () => hostSettingsId(props.host.Kind);
  const awaited = untrack(() => takeAwaitedSetting(settingId()));
  const [open, setOpen] = createSignal(awaited);
  const offered = () =>
    isSourceControlProviderOffered(
      environmentState().Replica.Config?.settings.offeredSourceControlProviders,
      SourceControlProviderKind.make(props.host.Kind),
    );
  return (
    <div
      class={ROW}
      ref={(element) => {
        if (awaited) onFlush(() => element.scrollIntoView({ block: "center" }));
      }}
    >
      <ToolLine
        tool={props.host}
        tone={hostTone(props.host)}
        icon={<SourceControlIcon kind={props.host.Kind} class={MARK} />}
        badge={
          <Show when={props.host.Auth.Status === "unauthenticated"}>
            <Badge variant="secondary" size="sm">
              Not authenticated
            </Badge>
          </Show>
        }
        summary={<HostSummary host={props.host} />}
      >
        <Show when={definition()?.settings}>
          <Button
            size="icon-xs"
            variant="ghost-muted"
            data-setting-fold={settingId()}
            aria-expanded={open() ? "true" : "false"}
            aria-label={`Toggle ${props.host.Label} details`}
            onClick={() => setOpen(!open())}
          >
            <ChevronDown class={`size-3.5 transition-transform ${open() ? "rotate-180" : ""}`} />
          </Button>
        </Show>
        <Switch
          checked={offered()}
          aria-label={`Offer ${props.host.Label} when adding or publishing a project`}
          data-tip="Offer when adding or publishing a project"
          onCheckedChange={(checked) =>
            void dispatch(saveServerSettings, environment, {
              offeredSourceControlProviders: { [props.host.Kind]: checked },
            })
          }
        />
      </ToolLine>
      <Show when={definition()?.settings ? definition() : undefined}>
        {(held) => (
          <Collapsible open={open()} onOpenChange={setOpen}>
            <CollapsiblePanel>
              <div class="px-3 pt-1 pb-4 sm:px-4" data-setting-id={settingId()}>
                <SourceControlHostPanel definition={held()} host={props.host} />
              </div>
            </CollapsiblePanel>
          </Collapsible>
        )}
      </Show>
    </div>
  );
}

function HostSummary(props: { host: IDiscoveredHost }) {
  const summary = () => hostSummary(props.host);
  const account = () => {
    const held = summary();
    return held.Kind === "account" ? held : null;
  };
  const signIn = () => {
    const held = summary();
    return held.Kind === "sign-in" ? held : null;
  };
  const text = () => {
    const held = summary();
    return held.Kind === "text" ? held.Text : "";
  };
  return (
    <SolidSwitch fallback={<span>{text()}</span>}>
      <Match when={account()}>
        {(held) => (
          <>
            <span>
              Authenticated as{" "}
              <RedactedText
                value={held().Account}
                label="Toggle source control account visibility"
                revealTip="Click to reveal account"
                hideTip="Click to hide account"
              />
            </span>
            <Show when={held().Detail}>
              <span>· {held().Detail}</span>
            </Show>
          </>
        )}
      </Match>
      <Match when={signIn()}>
        {(held) => (
          <span>
            {props.host.Label} is not authenticated on this server. Sign in or configure credentials
            using the <code class="rounded bg-muted px-1 py-px text-2xs">{held().Tool}</code> tool
            on the server host to enable change request features.
          </span>
        )}
      </Match>
    </SolidSwitch>
  );
}
