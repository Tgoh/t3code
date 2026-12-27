// Follows apps/web/src/components/settings/AcpRegistrySearchStep.tsx.
import {
  ACP_REGISTRY_SEARCH_QUERY_MAX_LENGTH,
  resolveOfficialAcpRegistryIconUrl,
} from "@t3tools/contracts";
import { For, Show } from "solid-js";

import { ACP_DRIVER } from "./addProvider";
import { ProviderIcon } from "./brand";
import { ExternalLink, Search } from "./icons";
import type { IRegistryAgent } from "./Infrastructure/acpRegistry";
import { Alert, AlertDescription } from "./ui/Alert";
import { Button, buttonVariants } from "./ui/Button";
import { InputGroup, InputGroupAddon, InputGroupInput } from "./ui/InputGroup";
import { ScrollArea } from "./ui/ScrollArea";

export function AcpRegistrySearch(props: {
  query: string;
  agents: readonly IRegistryAgent[] | null;
  searching: boolean;
  error: string | null;
  preparing: string | null;
  canAdd: boolean;
  isAdded: (agentId: string) => boolean;
  onType: (query: string) => void;
  onSearch: () => void;
  onAdd: (agent: IRegistryAgent) => void;
  onManual: () => void;
  onLocal: () => void;
}) {
  const busy = () => props.preparing !== null;
  const status = () => {
    if (props.searching) {
      return props.agents === null
        ? "Searching the ACP Registry."
        : "Refreshing ACP Registry results.";
    }
    const count = props.agents?.length;
    if (count === undefined) return "";
    return `${count} compatible ${count === 1 ? "agent" : "agents"} found.`;
  };
  return (
    <section class="grid gap-3" aria-label="Choose an agent">
      <form
        class="flex flex-wrap items-center gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          props.onSearch();
        }}
      >
        <InputGroup class="min-w-40 flex-1">
          <InputGroupAddon>
            <Search />
          </InputGroupAddon>
          <InputGroupInput
            type="text"
            role="searchbox"
            size="sm"
            enterkeyhint="search"
            aria-label="Search ACP Registry"
            placeholder="Search agents…"
            maxlength={ACP_REGISTRY_SEARCH_QUERY_MAX_LENGTH}
            disabled={busy()}
            value={props.query}
            onInput={(event) => props.onType(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key !== "Escape" || event.isComposing || props.query === "") return;
              // Prevented, the key doesn't also close the dialog.
              event.preventDefault();
              event.stopPropagation();
              props.onType("");
            }}
          />
        </InputGroup>
        <Button size="sm" variant="ghost-muted" disabled={busy()} onClick={() => props.onManual()}>
          Enter manually
        </Button>
        <Button size="sm" variant="outline" disabled={busy()} onClick={() => props.onLocal()}>
          Local ACP command
        </Button>
      </form>
      <div class="sr-only" role="status">
        {status()}
      </div>
      <Show when={props.error}>
        {(error) => (
          <Alert variant="error" role="status" aria-live="polite">
            <AlertDescription>{error()}</AlertDescription>
          </Alert>
        )}
      </Show>
      <Show
        when={props.agents}
        fallback={
          <Show when={props.searching}>
            <div class="flex min-h-20 items-center justify-center text-sm text-muted-foreground">
              Searching the registry...
            </div>
          </Show>
        }
      >
        {(agents) => (
          <Show
            when={agents().length > 0}
            fallback={
              <div class="flex min-h-28 flex-col items-center justify-center rounded-2xl border border-dashed px-4 text-center">
                <p class="m-0 text-sm font-medium">No compatible agents found</p>
                <p class="mx-0 mt-1 mb-0 text-xs text-muted-foreground">Try a broader search.</p>
              </div>
            }
          >
            <ScrollArea scrollFade class="max-h-64">
              <div class="pr-2.5">
                <For each={agents()} keyed={(agent) => agent.id}>
                  {(agent) => (
                    <AgentRow
                      agent={agent()}
                      added={props.isAdded(agent().id)}
                      canAdd={props.canAdd && !busy()}
                      preparing={props.preparing === agent().id}
                      onAdd={() => props.onAdd(agent())}
                    />
                  )}
                </For>
              </div>
            </ScrollArea>
          </Show>
        )}
      </Show>
    </section>
  );
}

function AgentRow(props: {
  agent: IRegistryAgent;
  added: boolean;
  canAdd: boolean;
  preparing: boolean;
  onAdd: () => void;
}) {
  const agent = () => props.agent;
  const about = () => agent().website || agent().repository;
  const progress = () => (agent().distribution === "binary" ? "Downloading" : "Preparing");
  const verb = () => (props.preparing ? progress() : "Add");
  return (
    <article class="flex min-w-0 items-center justify-between gap-3 py-2.5">
      <div class="grid min-w-0 flex-1 grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3">
        <span class="grid size-6 place-items-center [&_.provider-icon]:text-muted-foreground">
          <ProviderIcon
            driver={ACP_DRIVER}
            registryIcon={resolveOfficialAcpRegistryIconUrl(agent().icon)}
            size={24}
          />
        </span>
        <h4 dir="auto" class="m-0 min-w-0 truncate text-sm font-medium text-foreground">
          {agent().name}
        </h4>
        <Show when={agent().description}>
          <p dir="auto" class="col-start-2 mx-0 mt-0.5 mb-0 truncate text-xs text-muted-foreground">
            {agent().description}
          </p>
        </Show>
      </div>
      <div class="flex shrink-0 items-center gap-1.5">
        <Show when={about()}>
          {(url) => (
            <a
              class={buttonVariants({ variant: "ghost-muted", size: "icon-xs" })}
              href={url()}
              target="_blank"
              rel="noreferrer noopener"
              aria-label={`About ${agent().name}`}
              data-tip={`About ${agent().name}`}
            >
              <ExternalLink />
            </a>
          )}
        </Show>
        <Button
          size="xs"
          variant={props.preparing ? "secondary" : "outline"}
          disabled={!props.canAdd || props.added}
          aria-label={props.added ? `Already added ${agent().name}` : `${verb()} ${agent().name}`}
          onClick={() => props.onAdd()}
        >
          {props.added ? "Added" : verb()}
        </Button>
      </div>
    </article>
  );
}
