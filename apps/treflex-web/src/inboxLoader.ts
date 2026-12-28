let loaded: typeof import("./workflowInbox") | undefined;

/** Loads the inbox's logic, which isn't in the first download. The page and its runs both wait for it. */
export const loadInbox = async () => {
  loaded ??= await import("./workflowInbox");
};

export function inboxLogic() {
  if (loaded === undefined) throw new Error("The Workflows page was read before its logic loaded");
  return loaded;
}
