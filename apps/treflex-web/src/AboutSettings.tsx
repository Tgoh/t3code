// Follows AboutSettingsPanel in apps/web/src/components/settings/SettingsPanels.tsx.
import type { ManagedPolicySummary } from "@t3tools/contracts";
import type { JSX } from "@solidjs/web";
import { createSignal, For, Show } from "solid-js";
import { useDispatch, useEntity, useProvider } from "treflex-solid";

import { copyText } from "./clipboard";
import Environment from "./Environment";
import { openView } from "./Settings";
import { SettingsRowFrame, SettingsSection } from "./SettingsView";
import { Button, buttonVariants, InlineButton } from "./ui/Button";
import { PopoverPopup } from "./ui/Popover";
import { Presence } from "./ui/Presence";
import { QrCode } from "./ui/QrCode";
import { toastManager } from "./ui/toastStore";

export const PRIVACY_POLICY_URL = "https://t3.codes/privacy-policy";

const STORES = [
  {
    Label: "iPhone and iPad",
    Name: "App Store",
    Url: "https://apps.apple.com/us/app/t3-code-remote-claude-more/id6787819824",
    Icon: AppleIcon,
  },
  {
    Label: "Android",
    Name: "Google Play",
    Url: "https://play.google.com/store/apps/details?id=com.t3tools.t3code",
    Icon: AndroidIcon,
  },
];

function LinkButton(props: { href: string; children: JSX.Element }) {
  return (
    <a
      class={buttonVariants({ variant: "outline", size: "sm" })}
      href={props.href}
      target="_blank"
      rel="noreferrer noopener"
    >
      {props.children}
    </a>
  );
}

export function AboutSettings() {
  const environment = useProvider(Environment);
  const dispatch = useDispatch();
  const environmentState = useEntity(environment);
  const config = () => environmentState().Replica.Config;
  const version = () => config()?.environment.serverVersion ?? null;
  const policy = () => config()?.managedPolicy as ManagedPolicySummary | undefined;
  const [copied, setCopied] = createSignal(false);
  const copyVersion = async (text: string) => {
    if (await copyText(text)) return setCopied(true);
    toastManager.add({
      type: "error",
      title: "Could not copy version",
      description: "Failed to copy version to the clipboard.",
    });
  };
  return (
    <>
      <SettingsSection title="App">
        <Show when={policy()}>
          {(held) => (
            <SettingsRowFrame
              title="Organization"
              description={`This environment is managed by ${held().organization}. Some settings and features follow its policy.`}
              control={
                <Show when={held().supportUrl}>
                  {(url) => <LinkButton href={url()}>Get help</LinkButton>}
                </Show>
              }
            />
          )}
        </Show>
        <SettingsRowFrame
          settingId="version"
          title={
            <span class="inline-flex items-center gap-2">
              Version
              <Show when={version()}>
                {(text) => (
                  <code class="text-2xs font-medium">
                    <InlineButton
                      tone="muted"
                      aria-label={`Copy version ${text()}`}
                      data-tip={copied() ? "Copied" : "Copy version"}
                      onClick={() => void copyVersion(text())}
                    >
                      {text()}
                    </InlineButton>
                  </code>
                )}
              </Show>
            </span>
          }
          description="Current version of the application."
        />
        <SettingsRowFrame
          settingId="mobileApp"
          title="Mobile app"
          description="Connect to your server from your phone or tablet."
          control={<For each={STORES}>{(store) => <StoreButton store={store} />}</For>}
        />
      </SettingsSection>
      <SettingsSection title="Legal">
        <SettingsRowFrame
          settingId="privacyPolicy"
          title="Privacy policy"
          description={
            policy()?.limits?.telemetry === false
              ? `How we handle your data. ${policy()!.organization} turned off product usage data.`
              : "How we handle your data, including the pseudonymous product usage data T3 Code collects."
          }
          control={<LinkButton href={PRIVACY_POLICY_URL}>View policy</LinkButton>}
        />
        <SettingsRowFrame
          settingId="openSourceLicenses"
          title="Open source licenses"
          description="Notices for dependencies, assets, and optional tools used by T3 Code."
          control={
            <Button
              variant="outline"
              size="sm"
              onClick={() =>
                void dispatch(openView, environment, {
                  Kind: "settings",
                  Page: "open-source-licenses",
                })
              }
            >
              View licenses
            </Button>
          }
        />
      </SettingsSection>
    </>
  );
}

// Follows apps/web/src/components/settings/MobileAppSettingsRow.tsx.
function StoreButton(props: { store: (typeof STORES)[number] }) {
  const [anchor, setAnchor] = createSignal<HTMLElement | null>(null);
  const { Icon } = props.store;
  return (
    <>
      <Button
        size="sm"
        variant="outline"
        aria-haspopup="dialog"
        aria-expanded={anchor() === null ? "false" : "true"}
        onClick={(event) => {
          const button = event.currentTarget;
          setAnchor((held) => (held === null ? button : null));
        }}
      >
        <Icon />
        {props.store.Label}
      </Button>
      <Presence when={anchor()} keyed>
        {(trigger) => (
          <PopoverPopup
            anchor={trigger()}
            align="end"
            label={props.store.Name}
            onClose={() => setAnchor(null)}
          >
            <div class="flex flex-col items-center gap-3">
              <h2 class="text-sm leading-none font-semibold">{props.store.Name}</h2>
              <p class="text-xs text-muted-foreground">Scan with your phone camera.</p>
              <div class="rounded-lg bg-white p-1.5">
                <QrCode value={props.store.Url} size={128} title={`${props.store.Name} link`} />
              </div>
              <LinkButton href={props.store.Url}>Open {props.store.Name}</LinkButton>
            </div>
          </PopoverPopup>
        )}
      </Presence>
    </>
  );
}

function AppleIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" class="size-4">
      <path d="M12.152 6.896c-.948 0-2.415-1.078-3.96-1.04-2.04.027-3.91 1.183-4.961 3.014-2.117 3.675-.546 9.103 1.519 12.09 1.013 1.454 2.208 3.09 3.792 3.039 1.52-.065 2.09-.987 3.935-.987 1.831 0 2.35.987 3.96.948 1.637-.026 2.676-1.48 3.676-2.948 1.156-1.688 1.636-3.325 1.662-3.415-.039-.013-3.182-1.221-3.22-4.857-.026-3.04 2.48-4.494 2.597-4.559-1.429-2.09-3.623-2.324-4.39-2.376-2-.156-3.675 1.09-4.61 1.09zM15.53 3.83c.843-1.012 1.4-2.427 1.245-3.83-1.207.052-2.662.805-3.532 1.818-.78.896-1.454 2.338-1.273 3.714 1.338.104 2.715-.688 3.559-1.701" />
    </svg>
  );
}

function AndroidIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" class="size-4">
      <path
        d="m8 3-1-2m9 2 1-2"
        fill="none"
        stroke="currentColor"
        stroke-width="1.4"
        stroke-linecap="round"
      />
      <path
        fill-rule="evenodd"
        d="M5 10a7 7 0 0 1 14 0H5Zm4-4a.8.8 0 1 0 0 1.6A.8.8 0 0 0 9 6Zm6 0a.8.8 0 1 0 0 1.6A.8.8 0 0 0 15 6Z"
      />
      <path d="M5 11h14v7a2 2 0 0 1-2 2v2a1.5 1.5 0 0 1-3 0v-2h-4v2a1.5 1.5 0 0 1-3 0v-2a2 2 0 0 1-2-2v-7Z" />
      <rect x="1" y="11" width="3" height="8" rx="1.5" />
      <rect x="20" y="11" width="3" height="8" rx="1.5" />
    </svg>
  );
}
