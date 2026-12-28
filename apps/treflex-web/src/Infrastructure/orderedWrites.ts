import { errorText } from "../errorText";
import { inEnvironment } from "./commandsImpl";
import { isServerError, serverFailure } from "./serverError";

/**
 * Makes a sender, with a queue of its own, that sends a change once the ones before it are
 * answered, so a host applies them in order. An answer this client can't read is a failure like any
 * other: thrown as a bug, it would leave the control that sent the change waiting for good.
 */
export function orderedWrites() {
  const last = new Map<string, Promise<unknown>>();
  return <A, E>(...args: Parameters<typeof inEnvironment<A, E>>): Promise<A> => {
    const [environmentId] = args;
    const send = () =>
      inEnvironment(...args).catch((error: unknown) => {
        throw isServerError(error) ? error : serverFailure(errorText(error), { cause: error });
      });
    const sent = (last.get(environmentId) ?? Promise.resolve()).then(send, send);
    last.set(environmentId, sent);
    return sent;
  };
}
