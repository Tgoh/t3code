import {
  AuthOrchestrationReadScope,
  AuthProvidersManageScope,
  type ServerProvider,
  sessionGrantsScope,
} from "@t3tools/contracts";
import { createMemo, createSignal, Show } from "solid-js";
import { useDispatch, useEntity, useInFlight, useProvider, useSelect } from "treflex-solid";

import { FOCUS_OPEN_COMPOSER_EVENT } from "./composerFocus";
import { ComposerSetupDialogs } from "./ComposerSetupDialogs";
import Environment from "./Environment";
import { Info, X } from "./icons";
import { checkWorkspace, workspaceFolder } from "./missingWorkspace";
import { dismissProviderStatus, type IProviderNotice, providerNotice } from "./providerStatus";
import { checkProviders } from "./Settings";
import { ThreadErrorBanner } from "./ThreadErrorBanner";
import ThreadSession, { dismissThreadError, effectiveModel, threadError } from "./ThreadSession";
import { Alert, AlertAction, AlertDescription, AlertTitle } from "./ui/Alert";
import { Button, InlineButton } from "./ui/Button";
import { keepFocus } from "./ui/keepFocus";
import { RefreshIcon } from "./ui/RefreshIcon";

export const CONTENT_COLUMN =
  "mx-auto w-full max-w-(--chat-content-max-width) min-w-0 in-[.chat-stage.with-details]:max-w-[min(var(--chat-content-max-width),var(--details-lane,100%))] in-[.chat-stage.with-details]:translate-x-(--details-shift)";

function focusComposer(): null {
  window.dispatchEvent(new Event(FOCUS_OPEN_COMPOSER_EVENT));
  return null;
}

/** What needs saying above a thread. It floats, so showing or closing one moves no message. */
export function ThreadBanners() {
  const session = useProvider(ThreadSession);
  const sessionState = useEntity(session);
  const error = useSelect(threadError, session);
  const folder = useSelect(workspaceFolder, session);
  const checking = useInFlight(checkWorkspace, () => sessionState());
  const model = useSelect(effectiveModel, session);
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const dispatch = useDispatch();
  const [settingUp, setSettingUp] = createSignal<string | null>(null);
  const notice = createMemo(() => {
    const { Label, Local, Replica, Session } = environmentState();
    const provider = Replica.Config?.providers.find(
      (held) => held.instanceId === model()?.instanceId,
    );
    return provider === undefined
      ? null
      : providerNotice(provider as unknown as ServerProvider, {
          Computer: Label || "this computer",
          CanManage: sessionGrantsScope(Session, AuthProvidersManageScope),
          Dismissed: Local.DismissedProviderStatuses,
        });
  });
  return (
    <div
      ref={keepFocus(focusComposer)}
      class={`pointer-events-none absolute inset-x-0 top-0 z-30 flex flex-col ${CONTENT_COLUMN}`}
    >
      <Show when={notice()}>
        {(shown) => (
          <ProviderStatusBanner
            notice={shown()}
            onSetup={() => setSettingUp(shown().InstanceId)}
            onDismiss={() => void dispatch(dismissProviderStatus, environment, shown().Key)}
          />
        )}
      </Show>
      <Show when={error()}>
        {(shown) => (
          <ThreadErrorBanner
            error={shown()}
            folderCheck={
              folder() === "missing"
                ? {
                    checking: checking(),
                    onCheck: () => void dispatch(checkWorkspace, session),
                  }
                : null
            }
            onDismiss={() => void dispatch(dismissThreadError, session, shown())}
          />
        )}
      </Show>
      <div class="pointer-events-auto">
        <ComposerSetupDialogs
          shown={settingUp() === null ? null : { Kind: "setup", InstanceId: settingUp()! }}
          onClose={() => setSettingUp(null)}
        />
      </div>
    </div>
  );
}

function ProviderStatusBanner(props: {
  notice: IProviderNotice;
  onSetup: () => void;
  onDismiss: () => void;
}) {
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const dispatch = useDispatch();
  const refreshing = useInFlight(checkProviders, () => environmentState());
  const canRefresh = () =>
    sessionGrantsScope(environmentState().Session, AuthOrchestrationReadScope);
  const setup = () => props.notice.Kind === "setup";
  return (
    <div class="pointer-events-auto mx-auto w-fit max-w-[calc(100%-2rem)] pt-3">
      <Alert
        variant={props.notice.Kind === "setup" ? "default" : props.notice.Kind}
        role={props.notice.Urgent ? "alert" : "status"}
        surface="glass"
        controlAlignment="first-line"
      >
        <Info />
        <AlertTitle>{props.notice.Title}</AlertTitle>
        <AlertDescription>
          <Show
            when={setup()}
            fallback={
              <div class="flex flex-col gap-2">
                <div class="line-clamp-3" data-tip={props.notice.Message}>
                  {props.notice.Message}
                </div>
                <div class="flex flex-wrap items-center justify-end gap-3">
                  <Show when={props.notice.OffersSetup}>
                    <InlineButton onClick={() => props.onSetup()}>Open provider setup</InlineButton>
                  </Show>
                  <Button
                    size="xs"
                    variant="outline"
                    aria-label={`Refresh ${props.notice.Name} provider status`}
                    disabled={!canRefresh() || refreshing()}
                    onClick={() =>
                      void dispatch(checkProviders, environment, props.notice.InstanceId)
                    }
                  >
                    <RefreshIcon />
                    {refreshing() ? "Refreshing..." : "Refresh"}
                  </Button>
                </div>
              </div>
            }
          >
            <div class="flex flex-wrap items-center justify-between gap-3">
              <span>{props.notice.Message}</span>
              <Button size="xs" onClick={() => props.onSetup()}>
                Set up {props.notice.Name}
              </Button>
            </div>
          </Show>
        </AlertDescription>
        <AlertAction>
          <Button
            variant="ghost-muted"
            size="icon-xs"
            aria-label={props.notice.DismissLabel}
            onClick={() => props.onDismiss()}
          >
            <X />
          </Button>
        </AlertAction>
      </Alert>
    </div>
  );
}
