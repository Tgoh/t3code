import { gitCommandErrorDetail } from "@t3tools/client-runtime/errors";
import { downloadError } from "@t3tools/client-runtime/file-preview";
import * as Cause from "effect/Cause";
import * as Exit from "effect/Exit";
import type { Kind } from "treflex";

import { errorText } from "../errorText";

const NAME = "ServerError";

/** A request the server refused or the network dropped, with text a user can read. */
export interface ServerError extends Error {
  readonly name: typeof NAME;
}

/**
 * A plain `Error` named `ServerError`, not a subclass: treflex hands an action a copy of what an
 * effect rejects with, which keeps the name but not an app class, so the name is the mark.
 */
export function serverFailure(message: string, options?: ErrorOptions): ServerError {
  const error = new Error(message, options);
  error.name = NAME;
  return error as ServerError;
}

export const isServerError = (error: unknown): error is ServerError =>
  error instanceof Error && error.name === NAME;

/** Names the server's failures in `attempt`, which lets a bug or a treflex refusal go on up. */
export const ServerError: Kind<ServerError> = { is: isServerError };

/** For a `redact` effect: the server's refusal of the request as an answer, or null once it's taken. */
export async function refusalOf(request: Promise<unknown>): Promise<string | null> {
  try {
    await request;
    return null;
  } catch (error) {
    if (isServerError(error)) return error.message;
    throw error;
  }
}

export type IAnswer<T> = { Data: T; Error: null } | { Data: null; Error: string };

/** `refusalOf` for a request that answers with something. */
export async function answerOf<T>(request: Promise<T>): Promise<IAnswer<T>> {
  try {
    return { Data: await request, Error: null };
  } catch (error) {
    if (isServerError(error)) return { Data: null, Error: error.message };
    throw error;
  }
}

const UNANSWERED = "The connection dropped before the server answered. Try again.";

/** A failure after which the server may still have run the command. */
export const unansweredFailure = () => serverFailure(UNANSWERED);

export const isUnanswered = (error: unknown) =>
  isServerError(error) && error.message === UNANSWERED;

/**
 * A typed failure is the server's answer, and so is an interrupt: one the action asked for never
 * reaches it, so this one is a dropped connection. A defect is thrown as it is.
 */
export function thrownOf(cause: Cause.Cause<unknown>): unknown {
  if (Cause.hasInterruptsOnly(cause)) return unansweredFailure();
  const squashed = Cause.squash(cause);
  if (Cause.hasDies(cause) || !Cause.hasFails(cause)) return squashed;
  return serverFailure(gitCommandErrorDetail(squashed) ?? errorText(squashed), { cause: squashed });
}

export async function settle<A, E>(exit: Promise<Exit.Exit<A, E>>): Promise<A> {
  const result = await exit;
  if (Exit.isSuccess(result)) return result.value;
  throw thrownOf(result.cause);
}

/** `fetch`, whose network failure is a `TypeError`, the class a bug throws. */
export async function serverFetch(input: string, init?: RequestInit): Promise<Response> {
  try {
    return await fetch(input, init);
  } catch (error) {
    throw serverFailure(errorText(error), { cause: error });
  }
}

/** `serverFetch` for a file: a refusal, or a drop partway through the body, is a server failure too. */
export async function serverDownload(input: string, init?: RequestInit): Promise<Response> {
  const response = await serverFetch(input, init);
  if (!response.ok) {
    // A streamed error body holds the connection open until GC otherwise.
    void response.body?.cancel().catch(() => undefined);
    throw downloadError(
      response,
      serverFailure("The file could not be loaded. Reconnect and try again."),
    );
  }
  if (response.body === null) return response;
  const reader = response.body.getReader();
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const next = await reader.read();
        if (next.done) controller.close();
        else controller.enqueue(next.value);
      } catch (error) {
        controller.error(serverFailure(errorText(error), { cause: error }));
      }
    },
    cancel: (reason) => reader.cancel(reason),
  });
  return new Response(body, { status: response.status, headers: response.headers });
}
