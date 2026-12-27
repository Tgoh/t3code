import { Show } from "solid-js";
import { useDispatch, useEntity, useProvider } from "treflex-solid";

import Environment from "./Environment";
import { TriangleAlert, X } from "./icons";
import { writeSetting } from "./Settings";
import { Alert, AlertAction, AlertDescription, AlertTitle } from "./ui/Alert";
import { Button } from "./ui/Button";

// Follows LabsNotice in apps/web/src/components/settings/LabsSettingsPanel.tsx.
export function LabsNotice() {
  const environment = useProvider(Environment);
  const dispatch = useDispatch();
  const environmentState = useEntity(environment);
  return (
    <Show when={environmentState().Local.ClientSettings?.labsWarningAccepted === false}>
      <Alert variant="warning" controlAlignment="first-line">
        <TriangleAlert />
        <AlertTitle>These are EXPERIMENTAL features.</AlertTitle>
        <AlertDescription>
          Things here can break, change and disappear at any point
        </AlertDescription>
        <AlertAction>
          <Button
            variant="ghost-muted"
            size="icon-xs"
            aria-label="Dismiss"
            onClick={() =>
              void dispatch(writeSetting, environment, {
                Store: "client",
                Patch: { labsWarningAccepted: true },
              })
            }
          >
            <X />
          </Button>
        </AlertAction>
      </Alert>
    </Show>
  );
}
