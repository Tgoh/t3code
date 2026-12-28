import type { JSX } from "@solidjs/web";
import {
  type Accessor,
  createContext,
  createRenderEffect,
  createSignal,
  createUniqueId,
  omit,
  onCleanup,
  onSettled,
  type Setter,
  Show,
  untrack,
  useContext,
} from "solid-js";

import { X } from "../icons";
import { useOverlays } from "../overlays";
import { lastPressWasTouch, raisesKeyboard } from "./touch";
import { Button, type ButtonVariant } from "./Button";
import {
  DIALOG_DESCRIPTION_CLASS,
  DIALOG_HEADER_CLASS,
  DIALOG_PANEL_CLASS,
  DIALOG_TITLE_CLASS,
  dialogBackdropClass,
  dialogFooterClass,
  dialogPopupClass,
  dialogViewportClass,
  type IDialogSize,
  type IDialogVariant,
} from "./DialogStyles";
import { floatingReturnTarget, tabbables } from "./floating";
import { usePresence } from "./Presence";
import { ScrollArea } from "./ScrollArea";

interface IDialogRoot {
  close: () => void;
  alert: boolean;
  closesOutside: boolean;
  titleId: Accessor<string | undefined>;
  setTitleId: Setter<string | undefined>;
  descriptionId: Accessor<string | undefined>;
  setDescriptionId: Setter<string | undefined>;
}

const DialogContext = createContext<IDialogRoot>();

function useDialogRoot(): IDialogRoot {
  return useContext(DialogContext);
}

export function DialogRoot(props: {
  alert: boolean;
  keepsOnOutsidePress?: boolean;
  onClose: () => void;
  children: JSX.Element;
}) {
  // The title and description set these from their component bodies as they mount.
  const [titleId, setTitleId] = createSignal<string | undefined>(undefined, { ownedWrite: true });
  const [descriptionId, setDescriptionId] = createSignal<string | undefined>(undefined, {
    ownedWrite: true,
  });
  const presence = usePresence();
  const root: IDialogRoot = {
    close: () => {
      if (!presence.exiting()) props.onClose();
    },
    alert: props.alert,
    closesOutside: !props.alert && props.keepsOnOutsidePress !== true,
    titleId,
    setTitleId,
    descriptionId,
    setDescriptionId,
  };
  return <DialogContext value={root}>{props.children}</DialogContext>;
}

/**
 * A dialog's open state lives with its caller: render it in a `Presence` so it plays its exit, and
 * close it from `onClose`, which Escape, a press outside the popup and `DialogClose` all call.
 * `keepsOnOutsidePress` leaves it open on a press outside, for a form that would lose its edits.
 */
export function Dialog(props: {
  onClose: () => void;
  keepsOnOutsidePress?: boolean;
  children: JSX.Element;
}) {
  return (
    <DialogRoot
      alert={false}
      keepsOnOutsidePress={props.keepsOnOutsidePress === true}
      onClose={props.onClose}
    >
      {props.children}
    </DialogRoot>
  );
}

const DIALOG_ACTION = '[data-slot="dialog-action"]:not(:disabled):not([aria-disabled="true"])';

const fieldFocus =
  (selector: "input" | "textarea") =>
  (popup: HTMLElement): HTMLElement | null => {
    if (raisesKeyboard()) return null;
    const field = popup.querySelector<HTMLInputElement | HTMLTextAreaElement>(selector);
    if (selector === "input") field?.select();
    return field;
  };

/** `initialFocus` for a dialog led by one field; touch gets none, as it raises a keyboard. */
export const focusTextarea = fieldFocus("textarea");
/** As `focusTextarea`, with the field's text selected. */
export const focusInput = fieldFocus("input");

/** What takes focus on open: the first `DialogAction`, else Base UI's default. */
function initialFocusTarget(popup: HTMLElement): HTMLElement | null {
  if (lastPressWasTouch()) return null;
  return popup.querySelector<HTMLElement>(DIALOG_ACTION) ?? tabbables(popup)[0] ?? null;
}

// Preflight leaves the UA's modal box on <dialog>; this one only holds the backdrop and viewport.
// Its z-index counts only while it exits, out of the top layer.
const DIALOG_ROOT =
  "fixed inset-0 z-[120] m-0 size-full max-h-none max-w-none overflow-visible border-0 bg-transparent p-0 text-inherit outline-none backdrop:bg-transparent data-ending-style:pointer-events-none";

export type IPopupProps = Omit<JSX.HTMLAttributes<HTMLDivElement>, "class" | "role" | "style"> & {
  /** What takes focus on open; null leaves it on the popup. */
  initialFocus?: (popup: HTMLElement) => HTMLElement | null;
  /** Layout only. */
  class?: string;
  closeButtonSize?: IButtonProps["size"];
  /** Shows the focus ring on return only if it showed on open, for an opener with a tip on focus. */
  returnsFocusQuietly?: boolean;
  children: JSX.Element;
};

/**
 * The surface every dialog kind shares: a modal `<dialog>` in the top layer holding stock's
 * backdrop, viewport and popup. Escape closes it; a press outside the popup closes only a plain
 * dialog. When the close starts, focus goes back to what had it on open.
 */
export function DialogSurface(
  props: IPopupProps & {
    slot: "dialog" | "alert-dialog" | "command-dialog";
    backdropClass: string;
    viewportClass: string;
    viewportStyle?: JSX.CSSProperties;
    popupClass: string;
    closeButton: boolean;
    /** Closes on a press of the backdrop, for a viewport that lets presses through to it. */
    closeOnBackdropPress?: boolean;
  },
) {
  const rest = omit(
    props,
    "slot",
    "backdropClass",
    "viewportClass",
    "viewportStyle",
    "popupClass",
    "closeButton",
    "closeOnBackdropPress",
    "closeButtonSize",
    "returnsFocusQuietly",
    "initialFocus",
    "class",
    "children",
  );
  const root = useDialogRoot();
  const presence = usePresence();
  const returnTarget = () => {
    const active = document.activeElement;
    if (!(active instanceof HTMLElement) || active === document.body) return undefined;
    return floatingReturnTarget(active) ?? active;
  };
  const [opener, setOpener] = createSignal(returnTarget());
  let ringShown = false;
  const [dialog, setDialog] = createSignal<HTMLDialogElement>();
  const [popup, setPopup] = createSignal<HTMLDivElement>();
  const [pressedOutside, setPressedOutside] = createSignal(false);
  const overlays = useOverlays();
  const overlay = {
    modal: true,
    close: () => root.close(),
    contains: (node: Node) => dialog()?.contains(node) === true,
  };
  let leaveStack: (() => void) | null = overlays.push(overlay);
  const returnFocus = () => {
    const element = untrack(dialog);
    const active = document.activeElement;
    const target = untrack(opener);
    const lost = active === null || active === document.body || element?.contains(active);
    if (lost !== true) return;
    if (target?.isConnected === true)
      target.focus({
        preventScroll: true,
        ...(props.returnsFocusQuietly === true ? { focusVisible: ringShown } : {}),
      });
    else if (active instanceof HTMLElement && element?.contains(active)) active.blur();
  };
  // The page is interactive again as soon as the close starts: the exiting dialog turns
  // non-modal and inert, so whatever the close leads to can take focus at once.
  const leave = (element: HTMLDialogElement) => {
    leaveStack?.();
    leaveStack = null;
    // Leaving the top layer cancels the transitions in flight, so each node is held where it was
    // and its exit starts again from there.
    const ending = [element, ...element.querySelectorAll<HTMLElement>("[data-ending-style]")]
      .filter((node) => node.hasAttribute("data-ending-style"))
      .map((node) => {
        const style = getComputedStyle(node);
        return { node, held: [style.opacity, style.scale, style.translate] as const };
      });
    for (const { node, held } of ending) {
      node.style.opacity = held[0];
      node.style.scale = held[1];
      node.style.translate = held[2];
      node.removeAttribute("data-ending-style");
    }
    element.inert = true;
    element.close();
    element.show();
    element.getBoundingClientRect();
    for (const { node } of ending) {
      node.style.removeProperty("opacity");
      node.style.removeProperty("scale");
      node.style.removeProperty("translate");
      node.setAttribute("data-ending-style", "");
    }
    returnFocus();
  };
  createRenderEffect(
    presence.exiting,
    (exiting, was) => {
      const element = untrack(dialog);
      if (element === undefined || !element.open) return;
      if (exiting) return leave(element);
      if (was !== true) return;
      element.inert = false;
      element.close();
      leaveStack = overlays.push(overlay);
      open(element);
    },
    { defer: true },
  );
  onCleanup(() => {
    leaveStack?.();
    dialog()?.close();
    returnFocus();
  });
  // Solid also hands the viewport the presses in a list or menu portalled from the popup.
  const outside = (event: PointerEvent & { currentTarget: HTMLElement }) => {
    const { target, currentTarget } = event;
    return (
      target instanceof Node &&
      currentTarget.contains(target) &&
      popup()?.contains(target) === false
    );
  };
  const open = (element: HTMLDialogElement) => {
    const surface = untrack(popup);
    if (!element.isConnected || element.open || surface === undefined || untrack(presence.exiting))
      return;
    const opened = returnTarget();
    if (opened !== undefined) setOpener(opened);
    ringShown = opened?.matches(":focus-visible") === true;
    element.showModal();
    const target =
      props.initialFocus === undefined ? initialFocusTarget(surface) : props.initialFocus(surface);
    (target ?? surface).focus({ preventScroll: true });
  };
  onSettled(() => {
    const element = untrack(dialog);
    if (element !== undefined) open(element);
  });
  return (
    <dialog
      ref={(element) => {
        setDialog(element);
        presence.track(element);
      }}
      class={DIALOG_ROOT}
      role={root.alert ? "alertdialog" : undefined}
      aria-labelledby={root.titleId()}
      aria-describedby={root.descriptionId()}
      onCancel={(event) => {
        event.preventDefault();
        root.close();
      }}
    >
      <div
        ref={(element) => presence.track(element)}
        class={props.backdropClass}
        data-slot={`${props.slot}-backdrop`}
        onPointerDown={() => {
          if (props.closeOnBackdropPress === true) root.close();
        }}
      />
      <div
        class={props.viewportClass}
        style={props.viewportStyle}
        data-slot={`${props.slot}-viewport`}
        onPointerDown={(event) => {
          setPressedOutside(root.closesOutside && event.button === 0 && outside(event));
        }}
        onPointerUp={(event) => {
          if (pressedOutside() && outside(event)) root.close();
          setPressedOutside(false);
        }}
      >
        <div
          {...rest}
          ref={(element) => {
            setPopup(element);
            presence.track(element);
          }}
          class={
            props.class === undefined ? props.popupClass : `${props.popupClass} ${props.class}`
          }
          style={{ "--nested-dialogs": "0" }}
          tabindex={-1}
          data-slot={`${props.slot}-popup`}
        >
          {props.children}
          <Show when={props.closeButton}>
            <DialogClose
              aria-label="Close"
              class="absolute end-2 top-2"
              size={props.closeButtonSize ?? "icon"}
              variant="ghost"
            >
              <X />
            </DialogClose>
          </Show>
        </div>
      </div>
    </dialog>
  );
}

export function DialogPopup(
  props: IPopupProps & {
    showCloseButton?: boolean;
    bottomStickOnMobile?: boolean;
    variant?: IDialogVariant;
    size?: IDialogSize;
    mediaControlsPlacement?: "inside" | "outside";
  },
) {
  const rest = omit(
    props,
    "showCloseButton",
    "bottomStickOnMobile",
    "variant",
    "size",
    "mediaControlsPlacement",
  );
  const layout = () => ({
    variant: props.variant ?? "default",
    size: props.size ?? "default",
    bottomStickOnMobile: props.bottomStickOnMobile ?? true,
    mediaControlsPlacement: props.mediaControlsPlacement ?? "outside",
  });
  return (
    <DialogSurface
      {...rest}
      slot="dialog"
      backdropClass={dialogBackdropClass(layout().variant)}
      viewportClass={dialogViewportClass(layout())}
      popupClass={dialogPopupClass(layout())}
      closeButton={props.showCloseButton ?? true}
    />
  );
}

type IButtonProps = Parameters<typeof Button>[0];

export function DialogClose(props: IButtonProps) {
  const root = useDialogRoot();
  const rest = omit(props, "onClick");
  return (
    <Button
      {...rest}
      data-slot={root.alert ? "alert-dialog-close" : "dialog-close"}
      onClick={(event) => {
        if (typeof props.onClick === "function") props.onClick(event);
        root.close();
      }}
    />
  );
}

/** A button that takes focus when the dialog opens. A destructive action never does. */
export function DialogAction(
  props: Omit<IButtonProps, "variant"> & {
    variant?: Exclude<ButtonVariant, `${string}destructive${string}`>;
  },
) {
  return <Button {...props} data-slot="dialog-action" />;
}

export function DialogHeader(props: JSX.HTMLAttributes<HTMLDivElement>) {
  const rest = omit(props, "class");
  return (
    <div
      {...rest}
      class={`${DIALOG_HEADER_CLASS} ${props.class ?? ""}`}
      data-slot="dialog-header"
    />
  );
}

export function DialogFooter(
  props: JSX.HTMLAttributes<HTMLDivElement> & { variant?: "default" | "bare" },
) {
  const rest = omit(props, "class", "variant");
  return (
    <div
      {...rest}
      class={`${dialogFooterClass(props.variant ?? "default")} ${props.class ?? ""}`}
      data-slot="dialog-footer"
    />
  );
}

export function useTitleId(): string {
  const root = useDialogRoot();
  const id = createUniqueId();
  root.setTitleId(id);
  onCleanup(() => root.setTitleId(undefined));
  return id;
}

export function useDescriptionId(): string {
  const root = useDialogRoot();
  const id = createUniqueId();
  root.setDescriptionId(id);
  onCleanup(() => root.setDescriptionId(undefined));
  return id;
}

export function DialogTitle(props: Omit<JSX.HTMLAttributes<HTMLHeadingElement>, "id">) {
  const rest = omit(props, "class");
  return (
    <h2
      {...rest}
      id={useTitleId()}
      class={`${DIALOG_TITLE_CLASS} ${props.class ?? ""}`}
      data-slot="dialog-title"
    />
  );
}

export function DialogDescription(props: Omit<JSX.HTMLAttributes<HTMLParagraphElement>, "id">) {
  const rest = omit(props, "class");
  return (
    <p
      {...rest}
      id={useDescriptionId()}
      class={`${DIALOG_DESCRIPTION_CLASS} ${props.class ?? ""}`}
      data-slot="dialog-description"
    />
  );
}

/** Scrolls when the popup runs out of height. */
export function DialogPanel(props: JSX.HTMLAttributes<HTMLDivElement> & { scrollFade?: boolean }) {
  const rest = omit(props, "class", "scrollFade");
  return (
    <ScrollArea overlayScrollbars scrollFade={props.scrollFade ?? true}>
      <div
        {...rest}
        class={`${DIALOG_PANEL_CLASS} ${props.class ?? ""}`}
        data-slot="dialog-panel"
      />
    </ScrollArea>
  );
}
