// Follows CodexManagedRuntimeFields in apps/web/src/components/settings/CodexSetupSection.tsx.
import { onSettled } from "solid-js";
import { useDispatch, useEntity, useProvider } from "treflex-solid";

import Environment from "./Environment";
import type { IWireServerConfig } from "./Infrastructure/settings";
import ProviderSetup, { followSetup, getDefaultProviderSetup } from "./ProviderSetup";
import { SettingsRowFrame } from "./SettingsView";
import { useSetup } from "./SetupParts";
import { Input } from "./ui/Input";

type IProvider = IWireServerConfig["providers"][number];

/** Where the Codex that T3 Code manages keeps its program and state, which nobody edits here. */
export function CodexRuntimeRows(props: { instanceId: string; provider: IProvider | undefined }) {
  const environmentState = useEntity(useProvider(Environment));
  const setup = useProvider(ProviderSetup, () =>
    getDefaultProviderSetup(environmentState().EnvironmentId, props.instanceId),
  );
  return (
    <ProviderSetup value={setup}>
      <Rows provider={props.provider} />
    </ProviderSetup>
  );
}

function Rows(props: { provider: IProvider | undefined }) {
  const { setup, install, broken } = useSetup();
  const dispatch = useDispatch();
  onSettled(() => void dispatch(followSetup, setup, true));
  const paths = () => props.provider?.runtimePaths;
  return (
    <>
      <PathRow
        title="Binary path"
        description="Selected by T3 Code."
        label="Codex binary path"
        value={install()?.executablePath}
        placeholder={broken() === null ? "Not installed" : "Could not read runtime path"}
      />
      <PathRow
        title="CODEX_HOME path"
        description="Shared Codex config, sessions, and state."
        label="Codex home path"
        value={paths()?.homePath}
        placeholder="Unavailable"
      />
      <PathRow
        title="Shadow home path"
        description={
          paths()?.shadowHomePath
            ? "Account-specific home sharing the Codex state above."
            : "This instance uses the shared Codex home directly."
        }
        label="Codex shadow home path"
        value={paths()?.shadowHomePath}
        placeholder={paths() === undefined ? "Unavailable" : "Not used"}
      />
    </>
  );
}

function PathRow(props: {
  title: string;
  description: string;
  label: string;
  value: string | null | undefined;
  placeholder: string;
}) {
  return (
    <SettingsRowFrame
      title={props.title}
      description={props.description}
      control={
        <Input
          size="sm"
          class="w-full md:w-80"
          dir="ltr"
          aria-label={props.label}
          title={props.value ?? undefined}
          value={props.value ?? ""}
          placeholder={props.placeholder}
          disabled
        />
      }
    />
  );
}
