// Follows apps/web/src/components/issue/IssueThreadLinks.tsx.
import {
  AuthOrchestrationOperateScope,
  sessionGrantsScope,
  type IssueDetail,
  type IssueLinkedThreadsResult,
  type ThreadIssueLink,
  threadIssueKeysEqual,
} from "@t3tools/contracts";
import { createSignal, For, onSettled, Show, untrack, useContext } from "solid-js";
import { action, attempt, type Entity, open, type OpenGenerator } from "treflex";
import {
  createProvider,
  useDispatch,
  useEntity,
  useInFlight,
  useProvider,
  useSelect,
} from "treflex-solid";

import Environment, { openThreadLink, threadCommand } from "./Environment";
import { Link2, Link2Off, MessageSquare } from "./icons";
import { type IIssueReference, issueLinkedThreadsEffect } from "./Infrastructure/issues";
import { ServerError } from "./Infrastructure/serverError";
import { isLinkedHere } from "./LinkedIssues";
import { Threadless } from "./PullRequestParts";
import { ThreadLinkPicker } from "./ThreadLinkPicker";
import ThreadSession, { type IThreadSession } from "./ThreadSession";
import { Button } from "./ui/Button";
import { MenuItem, MenuItemDetail, MenuPopup, openMenuFromKeys } from "./ui/Menu";
import { Presence } from "./ui/Presence";

interface IIssueThreads extends Entity<IIssueThreads> {
  EnvironmentId: string;
  Reference: IIssueReference;
  Threads: IssueLinkedThreadsResult["threads"] | null;
  Failed: boolean;
}

const IssueThreads = createProvider<IIssueThreads>("IssueThreads", { component: true });

const readThreads = action(
  function* readThreads(draft: IIssueThreads): OpenGenerator {
    const [failure, threads] = yield* attempt(
      open(
        issueLinkedThreadsEffect({
          EnvironmentId: draft.EnvironmentId,
          Reference: { ...draft.Reference },
        }),
      ),
      ServerError,
    );
    draft.Failed = failure !== null;
    if (!failure) draft.Threads = threads;
  },
  { whileRunning: "restart" },
);

const issueLinkOf = ({ Tracker, Host, Scope, Key }: IIssueReference) =>
  ({ tracker: Tracker, host: Host, scope: Scope, key: Key }) as Pick<
    ThreadIssueLink,
    "tracker" | "host" | "scope" | "key"
  >;

/** The threads an issue is linked to, as a count that lists them. */
function LinkedThreads(props: { threads: IIssueThreads; onRead: () => void }) {
  const environment = useProvider(Environment);
  const dispatch = useDispatch();
  const [anchor, setAnchor] = createSignal<HTMLElement | null>(null);
  const threads = () => props.threads.Threads ?? [];
  const reading = useInFlight(readThreads, () => props.threads);
  const label = () =>
    `Linked from ${threads().length} ${threads().length === 1 ? "thread" : "threads"}`;
  return (
    <Show
      when={threads().length > 0}
      fallback={
        <Show when={props.threads.Failed && props.threads.Threads === null}>
          <Button
            size="xs"
            variant="ghost"
            aria-label="Could not read the linked threads. Try again."
            data-tip="Could not read the linked threads. Try again."
            disabled={reading()}
            onClick={() => props.onRead()}
          >
            <MessageSquare aria-hidden="true" class="size-3.5" />
            <span aria-hidden="true">?</span>
          </Button>
        </Show>
      }
    >
      <Button
        size="xs"
        variant="ghost"
        aria-label={label()}
        data-tip={label()}
        aria-haspopup="menu"
        aria-expanded={anchor() === null ? "false" : "true"}
        onClick={(event) => setAnchor(event.currentTarget as HTMLElement)}
        onKeyDown={(event) => {
          const trigger = event.currentTarget as HTMLElement;
          openMenuFromKeys(event, () => setAnchor(trigger));
        }}
      >
        <MessageSquare aria-hidden="true" class="size-3.5" />
        <span aria-hidden="true">{threads().length}</span>
      </Button>
      <Presence when={anchor()}>
        {(held) => (
          <MenuPopup anchor={held()} align="end" onClose={() => setAnchor(null)}>
            <For each={threads()} keyed={(thread) => thread.id}>
              {(thread) => (
                <MenuItem onClick={() => void dispatch(openThreadLink, environment, thread().id)}>
                  <MessageSquare aria-hidden="true" class="size-3.5" />
                  <span class="max-w-64 truncate" dir="auto">
                    {thread().title || "Untitled thread"}
                  </span>
                  <Show when={thread().archivedAt !== null}>
                    <MenuItemDetail>Archived</MenuItemDetail>
                  </Show>
                </MenuItem>
              )}
            </For>
          </MenuPopup>
        )}
      </Presence>
    </Show>
  );
}

/**
 * The threads an issue is linked to, and the control that links it to one more: the thread it's
 * shown beside, or one picked from a list when it's shown on its own.
 */
export function IssueThreadLinks(props: { reference: IIssueReference; issue: IssueDetail }) {
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const session = useContext(Threadless) ? null : useProvider(ThreadSession);
  const sessionState = session === null ? null : useEntity(session);
  const dispatch = useDispatch();
  const threads = useProvider(IssueThreads, () =>
    untrack(() => ({
      EnvironmentId: environmentState().EnvironmentId,
      Reference: { ...props.reference },
      Threads: null,
      Failed: false,
    })),
  );
  const threadsState = useEntity(threads);
  const listsThreads = () =>
    environmentState().Replica.Config?.environment?.capabilities.issueLinkedThreads === true;
  const read = () => {
    if (listsThreads()) void dispatch(readThreads, threads);
  };
  onSettled(() => untrack(read));

  const linkedHere = useSelect(
    (held: IThreadSession) => isLinkedHere(held, props.reference),
    () => session,
  );
  const here = () => linkedHere() ?? null;
  const [pending, setPending] = createSignal(false);
  const [picking, setPicking] = createSignal(false);
  const change = async (threadId: string, linked: boolean) => {
    if (pending()) return;
    setPending(true);
    const Reference = { ...props.reference };
    const { url: Url, displayKey: DisplayKey, title: Title } = props.issue;
    const taken = await dispatch(
      threadCommand,
      environment,
      threadId,
      linked
        ? { Kind: "unlinkIssue", Reference }
        : { Kind: "linkIssue", Reference, Url, DisplayKey, Title },
    );
    setPending(false);
    if (!taken) return;
    setPicking(false);
    read();
  };
  const press = () => {
    const linked = here();
    if (linked === null || sessionState === null) setPicking(true);
    else void change(sessionState().ThreadId, linked);
  };
  const says = () => {
    if (here() === null) return "Link to thread";
    return here() === true ? "Unlink from this thread" : "Link to this thread";
  };
  return (
    <>
      <LinkedThreads threads={threadsState()} onRead={read} />
      <Show when={sessionGrantsScope(environmentState().Session, AuthOrchestrationOperateScope)}>
        <Button
          size="icon-xs"
          variant="ghost"
          aria-label={here() === true ? "Unlink from thread" : "Link to thread"}
          aria-pressed={here() === null ? undefined : here() === true ? "true" : "false"}
          data-tip={says()}
          disabled={pending()}
          onClick={press}
        >
          <Show when={here() === true} fallback={<Link2 aria-hidden="true" class="size-3.5" />}>
            <Link2Off aria-hidden="true" class="size-3.5" />
          </Show>
        </Button>
      </Show>
      <Presence when={picking()}>
        {() => (
          <ThreadLinkPicker
            label="Link issue to a thread"
            pending={pending()}
            isLinked={(thread) =>
              ((thread.issues ?? []) as ThreadIssueLink[]).some((link) =>
                threadIssueKeysEqual(link, issueLinkOf(props.reference)),
              )
            }
            onSelect={(threadId) => void change(threadId, false)}
            onClose={() => setPicking(false)}
          />
        )}
      </Presence>
    </>
  );
}
