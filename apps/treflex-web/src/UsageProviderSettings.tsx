// Follows apps/web/src/components/settings/UsageProviderSettings.tsx.
import { createSignal, For, lazy, Loading, Show } from "solid-js";
import { useDispatch, useEntity, useProvider } from "treflex-solid";

import Environment from "./Environment";
import { Plus } from "./icons";
import type { IWireServerConfig, IWireSettingsPatch } from "./Infrastructure/settings";
import { saveServerSettings } from "./Settings";
import { USAGE_PROVIDERS_ID } from "./settingsPages";
import { SettingsRowFrame, SettingsSection } from "./SettingsView";
import { Button } from "./ui/Button";
import { Caught } from "./ui/Caught";
import { ConfirmDialog } from "./ui/ConfirmDialog";
import { keepFocus } from "./ui/keepFocus";
import { Presence } from "./ui/Presence";
import type { IUsageSourceKind } from "./usageSources";

const AddUsageSourceDialog = lazy(() => import("./AddUsageSourceDialog"));

const KINDS: Record<IUsageSourceKind, string> = {
  cliproxy: "CLI Proxy",
  http: "HTTP quota source",
};

/** Where the server reads usage limits from, beside the providers themselves. */
export function UsageProviderSettings(props: { config: IWireServerConfig; canManage: boolean }) {
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const dispatch = useDispatch();
  const [adding, setAdding] = createSignal<IUsageSourceKind | null>(null);
  const [removing, setRemoving] = createSignal<{ Id: string; Name: string } | null>(null);
  const sources = () => props.config.settings.usageLimitSources;
  const rows = () =>
    Object.entries(sources()).map(([Id, source]) => {
      const name = source.label?.trim() || source.url;
      const kind = source.enabled ? KINDS[source.kind] : `${KINDS[source.kind]} · Disabled`;
      return { Id, Name: name, Detail: name === source.url ? kind : `${kind} · ${source.url}` };
    });
  return (
    <div
      data-setting-id={USAGE_PROVIDERS_ID}
      ref={keepFocus((section) => section.querySelector<HTMLElement>("button"))}
    >
      <SettingsSection
        title="Usage providers"
        action={
          <Show when={props.canManage}>
            <div class="flex flex-wrap justify-end gap-2">
              <Button size="xs" variant="outline" onClick={() => setAdding("cliproxy")}>
                <Plus class="size-3" aria-hidden="true" />
                Add hub
              </Button>
              <Button size="xs" variant="outline" onClick={() => setAdding("http")}>
                <Plus class="size-3" aria-hidden="true" />
                Add HTTP source
              </Button>
            </div>
          </Show>
        }
      >
        <For
          each={rows()}
          keyed={(row) => row.Id}
          fallback={<SettingsRowFrame title="No usage sources configured." />}
        >
          {(row) => (
            <SettingsRowFrame
              title={<span class="wrap-anywhere">{row().Name}</span>}
              description={<span class="break-all">{row().Detail}</span>}
              control={
                <Show when={props.canManage}>
                  <Button
                    size="xs"
                    variant="ghost"
                    aria-label={`Remove ${row().Name}`}
                    onClick={() => setRemoving(row())}
                  >
                    Remove
                  </Button>
                </Show>
              }
            />
          )}
        </For>
      </SettingsSection>
      <Presence when={adding()}>
        {(kind) => (
          <Caught
            fallback={
              <p role="alert" class="mx-0 mt-3 mb-0 px-4 text-[0.8125rem] text-destructive">
                Couldn't load the dialog. Reload to try again.
              </p>
            }
          >
            <Loading fallback={null}>
              <AddUsageSourceDialog
                kind={kind()}
                sources={sources()}
                environmentLabel={environmentState().Label || "this environment"}
                onClose={() => setAdding(null)}
              />
            </Loading>
          </Caught>
        )}
      </Presence>
      <Presence when={removing()}>
        {(row) => (
          <ConfirmDialog
            question={`Remove ${row().Name}?`}
            consequence="The saved connection and its credentials are removed from this environment."
            action="Remove"
            onConfirm={() =>
              void dispatch(saveServerSettings, environment, {
                usageLimitSources: { [row().Id]: null },
              } as IWireSettingsPatch)
            }
            onClose={() => setRemoving(null)}
          />
        )}
      </Presence>
    </div>
  );
}
