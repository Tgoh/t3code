import type { IWireServerConfig } from "./Infrastructure/settings";
import { useInstanceEdits } from "./instanceEdits";
import { InstanceSetup, useInstance } from "./InstanceSetup";
import { Button } from "./ui/Button";
import { Dialog } from "./ui/Dialog";
import { keepFocus } from "./ui/keepFocus";
import { WizardFooter, WizardHeader, WizardPanel, WizardPopup } from "./ui/Wizard";

/** Installs a provider and signs in to it without leaving the thread. */
export default function ProviderSetupDialog(props: {
  config: IWireServerConfig;
  instanceId: string;
  onSettings: () => void;
  onClose: () => void;
}) {
  const { edit } = useInstanceEdits();
  const held = useInstance(
    () => props.config,
    () => props.instanceId,
  );
  return (
    <Dialog keepsOnOutsidePress onClose={props.onClose}>
      <WizardPopup size="wide">
        <WizardHeader
          title={`Set up ${held.name()}`}
          description={`Install it and sign in on ${held.environmentLabel()}.`}
        />
        <WizardPanel>
          <div
            ref={keepFocus((rows) => rows.closest<HTMLElement>('[data-slot="dialog-popup"]'))}
            class="rounded-xl border border-border/60 bg-card/40 [&>*+*]:border-t"
          >
            <InstanceSetup
              config={props.config}
              instanceId={props.instanceId}
              offersCli
              onEdit={edit}
            />
          </div>
        </WizardPanel>
        <WizardFooter>
          <Button size="sm" variant="ghost-muted" onClick={() => props.onSettings()}>
            Provider settings
          </Button>
          <Button
            size="sm"
            variant={held.signedIn() ? "default" : "outline"}
            onClick={() => props.onClose()}
          >
            {held.signedIn() ? "Done" : "Close"}
          </Button>
        </WizardFooter>
      </WizardPopup>
    </Dialog>
  );
}
