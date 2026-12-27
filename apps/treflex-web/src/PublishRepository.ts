import type { OfferedSourceControlProviders } from "@t3tools/client-runtime/operations/projects";
import { action, attempt, type Entity, open, type OpenGenerator } from "treflex";
import { createProvider } from "treflex-solid";

import { ServerError } from "./Infrastructure/serverError";
import {
  type IPublished,
  type IPublishRequest,
  publishHostEffect,
  publishProvidersEffect,
  publishRepositoryEffect,
} from "./Infrastructure/sourceControlEffects";
import { fixedPublishHost, type IPublishOption, publishOptions } from "./publishProviders";

/** The open publish dialog, which goes when it closes, so a dismissed attempt reports nowhere. */
export interface IPublishRepository extends Entity<IPublishRepository> {
  EnvironmentId: string;
  Cwd: string;
  /** Null until the server has looked for them. */
  Options: IPublishOption[] | null;
  Provider: string | null;
  Host: string | null;
  Error: string | null;
  Published: IPublished | null;
}

export function getDefaultPublishRepository(checkout: {
  EnvironmentId: string;
  Cwd: string;
}): Omit<IPublishRepository, "$Id"> {
  return {
    EnvironmentId: checkout.EnvironmentId,
    Cwd: checkout.Cwd,
    Options: null,
    Provider: null,
    Host: null,
    Error: null,
    Published: null,
  };
}

export const publishOption = (
  draft: Pick<IPublishRepository, "Options" | "Provider">,
): IPublishOption | null => draft.Options?.find((option) => option.Kind === draft.Provider) ?? null;

function* readHost(draft: IPublishRepository, option: IPublishOption): OpenGenerator {
  draft.Provider = option.Kind;
  draft.Host = fixedPublishHost(option);
  if (draft.Host !== null) return;
  const [failure, host] = yield* attempt(
    open(
      publishHostEffect({
        EnvironmentId: draft.EnvironmentId,
        Cwd: draft.Cwd,
        Provider: option.Kind,
      }),
    ),
    ServerError,
  );
  if (draft.Provider !== option.Kind) return;
  // The server settles the host itself when it publishes, so an unknown one only goes unshown.
  draft.Host = failure ? null : host;
}

export const choosePublishProvider = action(
  function* choosePublishProvider(
    draft: IPublishRepository,
    option: IPublishOption,
  ): OpenGenerator {
    yield* readHost(draft, option);
  },
  { whileRunning: "restart" },
);

export const loadPublishProviders = action(function* loadPublishProviders(
  draft: IPublishRepository,
  offered: OfferedSourceControlProviders | undefined,
): OpenGenerator {
  const [failure, found] = yield* attempt(
    open(publishProvidersEffect({ EnvironmentId: draft.EnvironmentId })),
    ServerError,
  );
  draft.Options = publishOptions(failure ? [] : found, offered);
  const first = draft.Options[0];
  if (first?.Ready === true) yield* readHost(draft, first);
});

/** The actions that settle which host a repository goes to, which publishing waits for. */
export const FindingPublishHost = [loadPublishProviders, choosePublishProvider];

export const publishRepository = action(
  function* publishRepository(draft: IPublishRepository, request: IPublishRequest): OpenGenerator {
    const option = publishOption(draft);
    if (option === null) return;
    draft.Error = null;
    const [failure, published] = yield* attempt(
      open(
        publishRepositoryEffect({
          EnvironmentId: draft.EnvironmentId,
          Cwd: draft.Cwd,
          ...request,
          ExpectedHost: fixedPublishHost(option) === null ? draft.Host : null,
        }),
      ),
      ServerError,
    );
    if (failure) draft.Error = failure.message;
    else draft.Published = published;
  },
  { whileRunning: "ignore" },
);

export default createProvider<IPublishRepository>("PublishRepository", { component: true });
