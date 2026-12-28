import { stackedThreadToast, toastManager } from "./ui/toastStore";

export const themeRefused = (title: string) =>
  toastManager.add(stackedThreadToast({ type: "error", title, description: "Try again." }));

export const checkThemeSaved = async (saving: Promise<boolean | undefined>) => {
  if ((await saving) === false) themeRefused("Couldn’t save theme selection");
};
