let loaded: typeof import("./pullsLogic") | undefined;

/** Loads the Pull requests page's logic, which isn't in the first download. The page and its lists wait for it. */
export const loadPulls = async () => {
  loaded ??= await import("./pullsLogic");
};

export function pullsLogic() {
  if (loaded === undefined)
    throw new Error("The Pull requests page was read before its logic loaded");
  return loaded;
}
