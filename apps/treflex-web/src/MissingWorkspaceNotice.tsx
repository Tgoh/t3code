// Follows MissingWorkspaceWarning and the scratch mode of ThreadWorkspaceDialog in
// apps/web/src/components/chat/ThreadWorkspaceDialog.tsx.
import { AuthOrchestrationOperateScope, sessionGrantsScope } from "@t3tools/contracts";
import { Portal } from "@solidjs/web";
import { createSignal, Show } from "solid-js";
import { useDispatch, useEntity, useInFlight, useProvider, useSelect } from "treflex-solid";

import { AddProjectPalette } from "./AddProject";
import Environment from "./Environment";
import { FolderX } from "./icons";
import type { IFolderOwner } from "./Infrastructure/threadWorkspace";
import { checkWorkspace, missingWorkspace } from "./missingWorkspace";
import { moveThread } from "./moveThread";
import ThreadSession from "./ThreadSession";
import { Alert, AlertDescription, AlertTitle } from "./ui/Alert";
import { Button } from "./ui/Button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "./ui/Dialog";
import { Presence } from "./ui/Presence";

type IChoice = { ThreadId: string; Choice: IFolderOwner | "scratch" };

/** What stands in the way of the thread's next message while its folder is gone, and the ways on. */
export function MissingWorkspaceNotice() {
  const session = useProvider(ThreadSession);
  const sessionState = useEntity(session);
  const missing = useSelect(missingWorkspace, session);
  const checking = useInFlight(checkWorkspace, () => sessionState());
  const environmentState = useEntity(useProvider(Environment));
  const dispatch = useDispatch();
  const mayMove = () =>
    sessionGrantsScope(environmentState().Session, AuthOrchestrationOperateScope);
  const [choosing, setChoosing] = createSignal<IChoice | null>(null);
  const choose = (Choice: IChoice["Choice"]) =>
    setChoosing({ ThreadId: sessionState().ThreadId, Choice });
  const chosen = () => {
    const held = choosing();
    return held?.ThreadId === sessionState().ThreadId ? held : null;
  };
  const folderOwner = () => {
    const held = chosen();
    return held === null || held.Choice === "scratch"
      ? null
      : { ThreadId: held.ThreadId, Owner: held.Choice };
  };
  const leaving = () => {
    const held = chosen();
    return held?.Choice === "scratch" ? held : null;
  };
  const close = () => setChoosing(null);
  return (
    <>
      <Show when={missing()}>
        {(held) => (
          <div class="py-3">
            <Alert variant="warning" controlAlignment="first-line" class="px-3! py-2! text-xs!">
              <FolderX />
              <AlertTitle>Workspace folder missing</AlertTitle>
              <AlertDescription>
                <code class="break-all">{held().Path}</code>
                <div class="flex flex-wrap gap-1.5">
                  <Show when={held().CanMove && mayMove()}>
                    <Button size="xs" onClick={() => choose(held().Owner)}>
                      {held().Owner === "project" ? "Change project folder" : "Choose folder"}
                    </Button>
                    <Show when={held().CanLeaveProject}>
                      <Button size="xs" variant="outline" onClick={() => choose("scratch")}>
                        Continue without project
                      </Button>
                    </Show>
                  </Show>
                  <Button
                    size="xs"
                    variant="ghost"
                    disabled={checking()}
                    onClick={() => void dispatch(checkWorkspace, session)}
                  >
                    {checking() ? "Checking…" : "Check again"}
                  </Button>
                </div>
              </AlertDescription>
            </Alert>
          </div>
        )}
      </Show>
      <Presence when={folderOwner()} keyed>
        {(held) => (
          <Portal>
            <AddProjectPalette moving={held()} onClose={close} />
          </Portal>
        )}
      </Presence>
      <Presence when={leaving()} keyed>
        {(held) => (
          <Portal>
            <LeaveProjectDialog threadId={held().ThreadId} onClose={close} />
          </Portal>
        )}
      </Presence>
    </>
  );
}

function LeaveProjectDialog(props: { threadId: string; onClose: () => void }) {
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const dispatch = useDispatch();
  const moving = useInFlight(moveThread, () => environmentState());
  const [error, setError] = createSignal<string | null>(null);
  const submit = async () => {
    if (moving()) return;
    setError(null);
    const refusal = await dispatch(moveThread, environment, props.threadId, { ProjectId: null });
    if (typeof refusal === "string") setError(refusal);
    else if (refusal === null) props.onClose();
  };
  return (
    <Dialog
      onClose={() => {
        if (!moving()) props.onClose();
      }}
    >
      <DialogPopup>
        <DialogHeader>
          <DialogTitle>Continue without project</DialogTitle>
          <DialogDescription>
            This thread will continue in an empty folder. Its conversation stays here.
          </DialogDescription>
        </DialogHeader>
        <Show when={error()}>
          {(message) => (
            <DialogPanel>
              <p role="alert" class="text-sm text-destructive">
                {message()}
              </p>
            </DialogPanel>
          )}
        </Show>
        <DialogFooter>
          <Button variant="outline" disabled={moving()} onClick={() => props.onClose()}>
            Cancel
          </Button>
          <Button disabled={moving()} onClick={() => void submit()}>
            {moving() ? "Saving…" : "Continue"}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
