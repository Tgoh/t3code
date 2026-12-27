// Follows apps/web/src/components/settings/TelemetryExportSettings.tsx.
import { AuthSettingsWriteScope, sessionGrantsScope } from "@t3tools/contracts";
import { createSignal, createUniqueId, For, Show } from "solid-js";
import { useDispatch, useEntity, useProvider } from "treflex-solid";

import DiagnosticsPage, {
  checkEndpoint,
  type IEndpointCheck,
  type IEndpointKey,
  type IEndpoints,
  isHttpUrl,
  runningOverride,
  SIGNALS,
} from "./DiagnosticsPage";
import Environment from "./Environment";
import { machineName } from "./MaintenancePage";
import { saveServerSettings } from "./Settings";
import { TELEMETRY_EXPORT_ID } from "./settingsPages";
import { SettingsSection } from "./SettingsView";
import { Button } from "./ui/Button";
import { Input } from "./ui/Input";
import { Label } from "./ui/Label";

const IDLE_DOT = "bg-muted-foreground/40";

function endpointStatus(url: string, check: IEndpointCheck | undefined) {
  if (url === "") return { Label: "Off", Dot: IDLE_DOT };
  if (check?.Url !== url) return { Label: "Not checked", Dot: IDLE_DOT };
  const result = check.Result;
  if (result === null) return { Label: "Checking…", Dot: "bg-warning" };
  switch (result._tag) {
    case "Accepted":
      return { Label: `Connected · ${Math.round(result.latencyMs)} ms`, Dot: "bg-success" };
    case "Rejected":
      return { Label: `Rejected · HTTP ${result.status}`, Dot: "bg-destructive" };
    case "Unreachable":
      return { Label: result.timedOut ? "Timed out" : "Unreachable", Dot: "bg-destructive" };
  }
}

const UNSET: IEndpoints = { otlpTracesUrl: "", otlpMetricsUrl: "", otlpLogsUrl: "" };

export function TelemetryExport() {
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const page = useProvider(DiagnosticsPage);
  const pageState = useEntity(page);
  const dispatch = useDispatch();
  const id = createUniqueId();
  const config = () => environmentState().Replica.Config;
  const saved = (): IEndpoints => config()?.settings.observability ?? UNSET;
  const running = () => config()?.observability;
  const canEdit = () => sessionGrantsScope(environmentState().Session, AuthSettingsWriteScope);
  const canCheck = () =>
    canEdit() && config()?.environment?.capabilities.otlpEndpointCheck === true;
  const [draft, setDraft] = createSignal<Partial<IEndpoints>>({});
  const [saving, setSaving] = createSignal(false);
  const [message, setMessage] = createSignal("");
  const value = (key: IEndpointKey) => draft()[key] ?? saved()[key];
  const changes = () =>
    Object.fromEntries(
      SIGNALS.filter(({ Key }) => value(Key).trim() !== saved()[Key]).map(({ Key }) => [
        Key,
        value(Key),
      ]),
    );
  const changed = () => Object.keys(changes()).length > 0;

  const edit = (key: IEndpointKey, text: string) => {
    // Clear restored drafts so later saves cannot overwrite another client's changes.
    setDraft(({ [key]: _, ...rest }) =>
      text.trim() === saved()[key] ? rest : { ...rest, [key]: text },
    );
    setMessage("");
  };
  const save = async () => {
    if (saving() || !changed()) return;
    setSaving(true);
    setMessage("");
    const taken = await dispatch(saveServerSettings, environment, { observability: changes() });
    setSaving(false);
    if (taken !== true) return;
    setDraft({});
    setMessage("Saved. Restart the server to apply.");
  };
  const discard = () => {
    setDraft({});
    setMessage("");
    if (!canCheck()) return;
    for (const { Key, Signal } of SIGNALS) {
      const url = saved()[Key];
      if (runningOverride(running(), Key) === null && pageState().Checks[Signal]?.Url !== url)
        void dispatch(checkEndpoint, page, Signal, url);
    }
  };

  return (
    <div data-setting-id={TELEMETRY_EXPORT_ID}>
      <SettingsSection title="OpenTelemetry export">
        <form
          class="grid gap-4 px-4 py-4 sm:px-5"
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <p class="text-xs text-muted-foreground">
            Send traces, metrics, and logs to an OTLP HTTP receiver. Restart the server to apply.
            Environment variables override these settings.
          </p>
          <Show when={!canEdit()}>
            <p class="text-xs text-muted-foreground">
              This connection lacks permission to change settings on{" "}
              {machineName(environmentState())}.
            </p>
          </Show>
          <For each={SIGNALS}>
            {({ Key, Label: label, Signal }) => {
              const override = () => runningOverride(running(), Key);
              const url = () => override()?.Url ?? value(Key).trim();
              const check = () => pageState().Checks[Signal];
              const status = () => {
                const checked = canCheck() ? endpointStatus(url(), check()) : null;
                const set = override()?.Label;
                if (set === undefined) return checked;
                return {
                  Label: checked === null ? set : `${set} · ${checked.Label}`,
                  Dot: checked?.Dot ?? IDLE_DOT,
                };
              };
              return (
                <div class="grid gap-1.5">
                  <div class="flex items-center justify-between gap-3">
                    <div class="flex items-center gap-1.5">
                      <Show when={status()}>
                        {(held) => (
                          <span class="relative flex size-3 shrink-0 items-center justify-center">
                            <span
                              class={`relative inline-flex size-2 rounded-full ${held().Dot}`}
                            />
                          </span>
                        )}
                      </Show>
                      <Label for={`${id}-${Key}`}>{label}</Label>
                    </div>
                    <Show when={status()}>
                      {(held) => <span class="text-xs text-muted-foreground">{held().Label}</span>}
                    </Show>
                  </div>
                  <div class="flex gap-2">
                    <Input
                      id={`${id}-${Key}`}
                      size="sm"
                      type="url"
                      pattern="[Hh][Tt][Tt][Pp][Ss]?://.*"
                      title="Enter an HTTP or HTTPS endpoint, or leave empty to disable export."
                      placeholder={`http://localhost:4318/v1/${Signal}`}
                      value={value(Key)}
                      disabled={saving() || !canEdit()}
                      onInput={(event) => edit(Key, event.currentTarget.value)}
                    />
                    <Show when={canCheck()}>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={
                          !isHttpUrl(url()) || (check()?.Url === url() && check()?.Result === null)
                        }
                        onClick={() => void dispatch(checkEndpoint, page, Signal, url())}
                      >
                        Test
                      </Button>
                    </Show>
                  </div>
                  <Show
                    when={
                      saved()[Key] !== (running()?.[Key] ?? "") ||
                      override()?.Variable !== undefined
                    }
                  >
                    <p class="break-all text-xs text-muted-foreground">
                      Running: {running()?.[Key] ?? "Disabled"}
                      <Show when={override()?.Variable}>
                        {(variable) => (
                          <>
                            {" "}
                            from <code class="font-mono">{variable()}</code>
                          </>
                        )}
                      </Show>
                    </p>
                  </Show>
                </div>
              );
            }}
          </For>
          <div class="flex items-center justify-between gap-3">
            <p role="status" class="text-xs text-muted-foreground">
              {message()}
            </p>
            <div class="flex shrink-0 gap-2">
              <Button
                size="xs"
                variant="outline"
                disabled={!changed() || saving() || !canEdit()}
                onClick={discard}
              >
                Discard
              </Button>
              <Button type="submit" size="xs" disabled={!changed() || saving() || !canEdit()}>
                {saving() ? "Saving…" : "Save"}
              </Button>
            </div>
          </div>
        </form>
      </SettingsSection>
    </div>
  );
}
