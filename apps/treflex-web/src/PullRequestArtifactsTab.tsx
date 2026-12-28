// Follows apps/web/src/components/pullRequest/PullRequestArtifactsTab.tsx.
import { pullRequestArtifactDocument } from "@t3tools/shared/pullRequestArtifact";
import { Dynamic } from "@solidjs/web";
import { createSignal, For, Show } from "solid-js";
import { useDispatch, useInFlight } from "treflex-solid";

import { ChevronRight, Code2, ExternalLink, Eye, FileText, PackageOpen } from "./icons";
import {
  artifactKey,
  artifactsUrl,
  type IPullRequestArtifact,
  loadArtifacts,
  showArtifactPage,
  toggleArtifact,
} from "./PullRequestArtifacts";
import { PullRequestMarkdown } from "./PullRequestBody";
import { openOnHost } from "./pullRequestLook";
import { scrollName, TabScroller, usePage } from "./PullRequestParts";
import { Button, buttonVariants } from "./ui/Button";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "./ui/Empty";
import { RefreshIcon } from "./ui/RefreshIcon";
import { Spinner } from "./ui/Spinner";
import { Toggle, ToggleGroup } from "./ui/ToggleGroup";

const ROW =
  "group flex w-full items-center gap-3 rounded-md px-2 py-2.5 text-left hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset";

/** The page as text until the person asks to run it, and again whenever it changes. */
function HtmlSource(props: { name: string; html: string }) {
  const [approved, setApproved] = createSignal<string | null>(null);
  const preview = () => approved() === props.html;
  return (
    <div class="mx-2 overflow-hidden rounded-lg border">
      <div class="flex items-center justify-between border-b p-1.5">
        <ToggleGroup
          aria-label={props.name}
          value={[preview() ? "preview" : "source"]}
          onValueChange={([mode]) => {
            if (mode) setApproved(mode === "preview" ? props.html : null);
          }}
        >
          <Toggle value="source">
            <Code2 />
            Source
          </Toggle>
          <Toggle value="preview">
            <Eye />
            Preview
          </Toggle>
        </ToggleGroup>
        <span class="px-2 font-mono text-xs text-muted-foreground">HTML</span>
      </div>
      <Show
        when={preview()}
        fallback={
          <pre class="max-h-80 overflow-auto bg-muted/30 p-3 font-mono text-xs leading-relaxed">
            {props.html}
          </pre>
        }
      >
        <iframe
          title={props.name}
          sandbox="allow-scripts"
          referrerpolicy="no-referrer"
          srcdoc={pullRequestArtifactDocument(props.html, true)}
          class="block h-[60dvh] w-full border-0 bg-white"
        />
      </Show>
    </div>
  );
}

function HtmlArtifact(props: { item: IPullRequestArtifact }) {
  const { panel } = usePage();
  const held = () => panel().Artifacts?.Html[artifactKey(props.item)];
  return (
    <Show
      when={held()?.Text}
      fallback={
        <div class="p-3 text-sm text-muted-foreground">
          <Show when={held()} fallback={<Spinner tone="muted" size="sm" />}>
            {(read) => read().Error ?? "Preview unavailable"}
          </Show>
        </div>
      }
    >
      {(html) => <HtmlSource name={props.item.name} html={html()} />}
    </Show>
  );
}

function ArtifactLabel(props: { item: IPullRequestArtifact }) {
  return (
    <>
      <Dynamic
        component={props.item.htmlUpdatedAt === undefined ? FileText : Code2}
        aria-hidden="true"
        class="size-4 shrink-0 text-muted-foreground"
      />
      <span class="min-w-0 flex-1">
        <span class="block text-sm font-medium wrap-anywhere">{props.item.name}</span>
        <span class="flex items-center gap-2 text-xs text-muted-foreground">
          <Show when={props.item.author}>
            {(author) => <span class="truncate">@{author()}</span>}
          </Show>
          <Show when={props.item.commitSha}>{(sha) => <code>{sha().slice(0, 7)}</code>}</Show>
        </span>
      </span>
    </>
  );
}

function Artifact(props: { item: IPullRequestArtifact; listUrl: string }) {
  const { panel, detail, host } = usePage();
  const dispatch = useDispatch();
  const url = () => `${props.listUrl}/${props.item.number}`;
  const expandable = () => props.item.markdown !== null || props.item.htmlUpdatedAt !== undefined;
  const opened = () => expandable() && panel().Artifacts?.Expanded === props.item.number;
  return (
    <section class="border-b border-border/60 py-1">
      <Show
        when={expandable()}
        fallback={
          <a href={url()} target="_blank" rel="noopener" class={ROW}>
            <ArtifactLabel item={props.item} />
            <ExternalLink aria-hidden="true" class="size-3.5 shrink-0 text-muted-foreground" />
          </a>
        }
      >
        <button
          type="button"
          class={ROW}
          aria-expanded={opened() ? "true" : "false"}
          onClick={() => void dispatch(toggleArtifact, panel().$Id, props.item.number)}
        >
          <ArtifactLabel item={props.item} />
          <ChevronRight
            aria-hidden="true"
            class="size-4 shrink-0 text-muted-foreground group-aria-expanded:rotate-90"
          />
        </button>
      </Show>
      <Show when={opened()}>
        <Show when={props.item.markdown}>
          {(text) => (
            <div class="p-2">
              <PullRequestMarkdown text={text()} host={host} />
            </div>
          )}
        </Show>
        <Show when={props.item.htmlUpdatedAt !== undefined}>
          <HtmlArtifact item={props.item} />
        </Show>
        <a
          href={url()}
          target="_blank"
          rel="noopener"
          class="inline-flex items-center gap-1 p-2 text-xs text-muted-foreground hover:text-foreground"
        >
          {openOnHost(detail().url)}
          <ExternalLink aria-hidden="true" class="size-3.5 shrink-0" />
        </a>
      </Show>
    </section>
  );
}

function Unavailable(props: { error: string; listUrl: string }) {
  const { panel, detail } = usePage();
  const dispatch = useDispatch();
  const loading = useInFlight(loadArtifacts, panel);
  return (
    <Empty class="min-h-0">
      <EmptyMedia variant="icon">
        <PackageOpen />
      </EmptyMedia>
      <EmptyHeader>
        <EmptyTitle>Could not load artifacts</EmptyTitle>
        <EmptyDescription>{props.error}</EmptyDescription>
      </EmptyHeader>
      <div class="flex flex-wrap justify-center gap-2">
        <Button
          size="sm"
          variant="outline"
          disabled={loading()}
          onClick={() => void dispatch(loadArtifacts, panel().$Id)}
        >
          <RefreshIcon size="sm" refreshing={loading()} />
          Retry
        </Button>
        <a
          href={props.listUrl}
          target="_blank"
          rel="noopener"
          class={buttonVariants({ size: "sm", variant: "outline" })}
        >
          <ExternalLink aria-hidden="true" class="size-3.5" />
          {openOnHost(detail().url)}
        </a>
      </div>
    </Empty>
  );
}

export function PullRequestArtifactsTab() {
  const { panel, detail } = usePage();
  const dispatch = useDispatch();
  const listUrl = () => artifactsUrl(detail()) ?? detail().url;
  const held = () => panel().Artifacts;
  const page = () => held()?.Page ?? 1;
  const more = () => held()?.More === true;
  const show = (next: number) => void dispatch(showArtifactPage, panel().$Id, next);
  const none = () => held()?.Error === undefined && held()?.Items?.length === 0 && page() === 1;
  return (
    <Show
      when={held()?.Items !== undefined && (held()!.Items !== null || held()!.Error !== undefined)}
      fallback={
        <div class="flex h-full items-center justify-center">
          <Spinner tone="muted" size="md" />
        </div>
      }
    >
      <Show
        when={!none()}
        fallback={
          <Empty class="h-full">
            <EmptyMedia variant="icon">
              <PackageOpen />
            </EmptyMedia>
            <EmptyHeader>
              <EmptyTitle>No artifacts for this revision</EmptyTitle>
            </EmptyHeader>
          </Empty>
        }
      >
        <Show when={page()} keyed>
          {(shown) => (
            <TabScroller name={scrollName(panel(), `artifacts:${shown}`)} class="px-4 pb-20">
              <Show when={held()?.Error}>
                {(error) => <Unavailable error={error()} listUrl={listUrl()} />}
              </Show>
              <For each={held()?.Items ?? []} keyed={(item) => item.number}>
                {(item) => <Artifact item={item()} listUrl={listUrl()} />}
              </For>
              <Show when={shown > 1 || more()}>
                <div class="flex justify-between py-3">
                  <Button
                    size="xs"
                    variant="outline"
                    disabled={shown === 1}
                    onClick={() => show(shown - 1)}
                  >
                    Previous
                  </Button>
                  <Button
                    size="xs"
                    variant="outline"
                    disabled={!more()}
                    onClick={() => show(shown + 1)}
                  >
                    Next
                  </Button>
                </div>
              </Show>
            </TabScroller>
          )}
        </Show>
      </Show>
    </Show>
  );
}
