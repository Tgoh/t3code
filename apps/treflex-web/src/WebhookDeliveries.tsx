// Follows WebhookDeliveriesDialog in apps/web/src/components/settings/ScheduledTasksSettings.tsx.
import type {
  ScheduledTask,
  ScheduledTaskWebhookDelivery,
  ScheduledTaskWebhookDeliverySummary,
} from "@t3tools/contracts";
import type { JSX } from "@solidjs/web";
import { type Accessor, createSignal, For, Show } from "solid-js";
import { useDispatch, useProvider } from "treflex-solid";

import type { IAnswer } from "./Infrastructure/scheduledTasks";
import { deliveryLabel, deliveryVariant, scheduledRelativeLabel } from "./scheduledTaskDraft";
import ScheduledTasksPage, { readDeliveries, readDelivery } from "./ScheduledTasksPage";
import { Badge } from "./ui/Badge";
import { Button } from "./ui/Button";
import {
  Dialog,
  DialogClose,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "./ui/Dialog";
import { Label } from "./ui/Label";
import { Presence } from "./ui/Presence";

type IDeliveries = IAnswer<readonly ScheduledTaskWebhookDeliverySummary[]>;

/**
 * A task's recent webhook requests. They hold whatever callers sent, secrets included, so they
 * stay in this component rather than main state.
 */
export function createDeliveries(now: Accessor<number>) {
  const page = useProvider(ScheduledTasksPage);
  const dispatch = useDispatch();
  const [task, setTask] = createSignal<ScheduledTask | null>(null);
  const [list, setList] = createSignal<IDeliveries | null>(null);
  const [loading, setLoading] = createSignal(false);
  const [picked, setPicked] = createSignal<{
    Id: string;
    Answer: IAnswer<ScheduledTaskWebhookDelivery> | null;
  } | null>(null);
  let listRead = 0;

  const load = async (taskId: string) => {
    const read = ++listRead;
    setLoading(true);
    const answer = await dispatch(readDeliveries, page, taskId);
    if (read !== listRead) return;
    setLoading(false);
    if (answer) setList(answer);
  };
  const pick = async (taskId: string, id: string) => {
    const pending = { Id: id, Answer: null };
    setPicked(pending);
    const answer = await dispatch(readDelivery, page, taskId, id);
    if (answer) setPicked((held) => (held === pending ? { Id: id, Answer: answer } : held));
  };

  return {
    open: (opened: ScheduledTask) => {
      setTask(opened);
      setList(null);
      setPicked(null);
      void load(opened.id);
    },
    Dialog: () => (
      <Presence when={task()}>
        {(shown) => (
          <Dialog onClose={() => setTask(null)}>
            <DialogPopup size="2xl">
              <DialogHeader>
                <DialogTitle>
                  Deliveries · <bdi>{shown().title}</bdi>
                </DialogTitle>
                <DialogDescription>Recent requests to this task's webhook URL.</DialogDescription>
              </DialogHeader>
              <DialogPanel>
                <Show
                  when={picked()}
                  fallback={
                    <DeliveryList
                      answer={list()}
                      now={now()}
                      onPick={(id) => void pick(shown().id, id)}
                    />
                  }
                >
                  {(held) => (
                    <Show when={held().Answer} fallback={<Status>Loading delivery…</Status>}>
                      {(answer) => (
                        <Show
                          when={answer().Data}
                          fallback={<Failure text={answer().Error ?? ""} />}
                        >
                          {(delivery) => <Delivery delivery={delivery()} now={now()} />}
                        </Show>
                      )}
                    </Show>
                  )}
                </Show>
              </DialogPanel>
              <DialogFooter>
                <Show
                  when={picked() !== null}
                  fallback={
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={loading()}
                      onClick={() => void load(shown().id)}
                    >
                      Refresh
                    </Button>
                  }
                >
                  <Button variant="outline" size="sm" onClick={() => setPicked(null)}>
                    Back
                  </Button>
                </Show>
                <DialogClose size="sm">Done</DialogClose>
              </DialogFooter>
            </DialogPopup>
          </Dialog>
        )}
      </Presence>
    ),
  };
}

const Status = (props: { children: JSX.Element }) => (
  <p class="text-sm text-muted-foreground" role="status">
    {props.children}
  </p>
);

const Failure = (props: { text: string }) => <p class="text-sm text-destructive">{props.text}</p>;

const placeholders = (count: number) =>
  `${count} empty ${count === 1 ? "placeholder" : "placeholders"}`;

function DeliveryList(props: {
  answer: IDeliveries | null;
  now: number;
  onPick: (id: string) => void;
}) {
  const deliveries = () => props.answer?.Data ?? [];
  return (
    <Show when={props.answer} fallback={<Status>Loading deliveries…</Status>}>
      {(answer) => (
        <Show when={answer().Data} fallback={<Failure text={answer().Error ?? ""} />}>
          <Show when={deliveries().length > 0} fallback={<Status>No requests yet.</Status>}>
            <ul class="divide-y divide-border">
              <For each={deliveries()}>
                {(delivery) => (
                  <li>
                    <button
                      type="button"
                      class="flex w-full cursor-pointer flex-wrap items-center gap-2 border-0 bg-transparent px-0 py-2 text-left text-sm text-foreground hover:bg-accent/40"
                      onClick={() => props.onPick(delivery.id)}
                    >
                      <Badge variant={deliveryVariant(delivery)}>{deliveryLabel(delivery)}</Badge>
                      <span>{delivery.method}</span>
                      <span class="text-muted-foreground">
                        {scheduledRelativeLabel(delivery.receivedAt, props.now)}
                      </span>
                      <Show when={delivery.outcome === "filtered" && delivery.error}>
                        <span class="text-muted-foreground">{delivery.error}</span>
                      </Show>
                      <Show when={delivery.missingFields.length > 0}>
                        <span class="text-muted-foreground">
                          {placeholders(delivery.missingFields.length)}
                        </span>
                      </Show>
                    </button>
                  </li>
                )}
              </For>
            </ul>
          </Show>
        </Show>
      )}
    </Show>
  );
}

function Delivery(props: { delivery: ScheduledTaskWebhookDelivery; now: number }) {
  const window = () => props.delivery.pendingWindow === true;
  return (
    <div class="space-y-4">
      <div class="flex flex-wrap items-center gap-2 text-sm">
        <Badge variant={deliveryVariant(props.delivery)}>{deliveryLabel(props.delivery)}</Badge>
        <span>
          {props.delivery.method} · {scheduledRelativeLabel(props.delivery.receivedAt, props.now)}
        </span>
        <Show when={props.delivery.signatureVerified}>
          <span class="text-muted-foreground">Signature verified</span>
        </Show>
      </div>
      <Show when={props.delivery.error}>
        <p
          class={`text-sm ${props.delivery.outcome === "filtered" ? "text-muted-foreground" : "text-destructive"}`}
        >
          {props.delivery.error}
        </p>
      </Show>
      <Block title={window() ? "Scheduled run" : "Prompt sent to the agent"}>
        {props.delivery.renderedPrompt ??
          (window()
            ? "Run scheduled when the window closes; no run started yet."
            : "No run was started for this request.")}
      </Block>
      <Show when={props.delivery.missingFields.length > 0}>
        <p class="text-sm text-muted-foreground">
          Empty placeholders: {props.delivery.missingFields.join(", ")}
        </p>
      </Show>
      <Block title="Headers">
        {Object.entries(props.delivery.headers)
          .map(([name, value]) => `${name}: ${value}`)
          .join("\n")}
      </Block>
      <Show when={props.delivery.query}>
        <Block title="Query">{props.delivery.query}</Block>
      </Show>
      <Block title={props.delivery.bodyTruncated ? "Body (truncated)" : "Body"}>
        {props.delivery.body || "(empty)"}
      </Block>
    </div>
  );
}

const Block = (props: { title: string; children: JSX.Element }) => (
  <div class="space-y-1">
    <Label>{props.title}</Label>
    <pre class="max-h-64 overflow-auto rounded-md bg-muted p-2 text-xs whitespace-pre-wrap break-all">
      {props.children}
    </pre>
  </div>
);
