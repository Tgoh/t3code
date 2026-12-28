import {
  previewStreamModifiers,
  type PreviewStreamInput,
  type PreviewStreamMouseButton,
  type PreviewStreamProbe,
  type PreviewStreamViewport,
} from "@t3tools/client-runtime/preview/server-browser-stream";

// Follows the input handling in apps/web/src/browser/ServerBrowserSurface.tsx.

// Reuse nearby probes when a slow link would return the tap's answer after it ends.
const PROBE_REUSE_PX = 24;
const PROBE_REUSE_MS = 10_000;
const TAP_SLOP_PX = 8;
const MULTI_CLICK_MS = 500;
const MULTI_CLICK_SLOP_PX = 4;
const WHEEL_LINE_PX = 16;
const CTRL = 2;
const BUTTON_BITS = [1, 2, 4];

// Android keyboards report Backspace as text deletion, so the field keeps something to delete.
export const INPUT_SENTINEL = "\u200b";
const typedText = (text: string) => text.replace(/^\u200b/, "");

const BACKSPACE = { key: "Backspace", code: "Backspace", keyCode: 8 };
const DELETE = { key: "Delete", code: "Delete", keyCode: 46 };
const COPY = { key: "c", code: "KeyC", keyCode: 67 };
const CUT = { key: "x", code: "KeyX", keyCode: 88 };

type IKey = typeof BACKSPACE;
type IMouseInput = Extract<PreviewStreamInput, { type: "mouse" }>;
type IWheelInput = Extract<PreviewStreamInput, { type: "wheel" }>;

interface IBox {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** Where the page is drawn inside its canvas, which letterboxes a frame of another shape. */
export function pageBox(canvas: HTMLCanvasElement, box: IBox): IBox | null {
  if (canvas.width < 1 || canvas.height < 1) return null;
  const fit = Math.min(box.width / canvas.width, box.height / canvas.height);
  const width = canvas.width * fit;
  const height = canvas.height * fit;
  if (!(width > 0 && height > 0)) return null;
  return {
    left: box.left + (box.width - width) / 2,
    top: box.top + (box.height - height) / 2,
    width,
    height,
  };
}

interface IPagePoint {
  x: number;
  y: number;
  /** Page pixels to one of the screen's. */
  scale: number;
}

const buttonOf = (button: number): PreviewStreamMouseButton =>
  button === 0 ? "left" : button === 1 ? "middle" : button === 2 ? "right" : "none";

const pressedButtonOf = (buttons: number): PreviewStreamMouseButton =>
  buttons & 1 ? "left" : buttons & 2 ? "right" : buttons & 4 ? "middle" : "none";

/** A mouse's thumb buttons, Back then Forward. */
const historyDeltaOf = (button: number): -1 | 1 | null =>
  button === 3 ? -1 : button === 4 ? 1 : null;

export interface IPageInputHost {
  send: (input: PreviewStreamInput) => void;
  /** This viewer controls the page. */
  controls: () => boolean;
  canvas: () => HTMLCanvasElement | undefined;
  /** The hidden field that takes the keyboard for the page. */
  field: () => HTMLTextAreaElement | undefined;
  /** The page's size, or null before its first frame. */
  viewport: () => PreviewStreamViewport | null;
}

/** Sends at most one move and one scroll a frame. */
function createMoveQueue(send: IPageInputHost["send"]) {
  let move: IMouseInput | null = null;
  let wheel: IWheelInput | null = null;
  let frame: number | null = null;
  const cancel = () => {
    if (frame !== null) cancelAnimationFrame(frame);
    frame = null;
  };
  const flush = () => {
    cancel();
    const held = [move, wheel];
    move = wheel = null;
    for (const input of held) if (input !== null) send(input);
  };
  const schedule = () => {
    frame ??= requestAnimationFrame(flush);
  };
  return {
    flush,
    clear: () => {
      cancel();
      move = wheel = null;
    },
    move: (input: IMouseInput) => {
      move = input;
      schedule();
    },
    wheel: (point: IPagePoint, deltaX: number, deltaY: number, modifiers: number) => {
      wheel = {
        type: "wheel",
        x: point.x,
        y: point.y,
        deltaX: (wheel?.deltaX ?? 0) + deltaX,
        deltaY: (wheel?.deltaY ?? 0) + deltaY,
        modifiers,
      };
      schedule();
    },
  };
}

type IMoveQueue = ReturnType<typeof createMoveQueue>;

function pagePoint(host: IPageInputHost, x: number, y: number, clamp: boolean): IPagePoint | null {
  const canvas = host.canvas();
  const viewport = host.viewport();
  if (canvas === undefined || viewport === null || !host.controls()) return null;
  const box = pageBox(canvas, canvas.getBoundingClientRect());
  if (box === null) return null;
  const scale = viewport.width / box.width;
  const pageX = (x - box.left) * scale;
  const pageY = (y - box.top) * (viewport.height / box.height);
  const inside = pageX >= 0 && pageY >= 0 && pageX <= viewport.width && pageY <= viewport.height;
  if (!inside && !clamp) return null;
  return {
    x: Math.min(Math.max(pageX, 0), viewport.width),
    y: Math.min(Math.max(pageY, 0), viewport.height),
    scale,
  };
}

function createClickCounter() {
  let last: {
    button: PreviewStreamMouseButton;
    time: number;
    x: number;
    y: number;
    count: number;
  } | null = null;
  return {
    clear: () => (last = null),
    count: (button: PreviewStreamMouseButton, event: PointerEvent): number => {
      const { clientX: x, clientY: y, timeStamp: time } = event;
      const again =
        last !== null &&
        last.button === button &&
        time - last.time < MULTI_CLICK_MS &&
        Math.hypot(x - last.x, y - last.y) < MULTI_CLICK_SLOP_PX;
      last = { button, time, x, y, count: again && last !== null ? last.count + 1 : 1 };
      return last.count;
    },
  };
}

type IClickCounter = ReturnType<typeof createClickCounter>;

/** A finger on the page: a tap clicks and a drag scrolls. */
function createTouch(host: IPageInputHost, queue: IMoveQueue, clicks: IClickCounter) {
  let finger: { id: number; startX: number; startY: number; x: number; y: number; pans: boolean };
  let down = false;
  let probe: {
    x: number;
    y: number;
    editable: boolean | null;
    answered: boolean;
    tapped: boolean;
  } | null = null;
  let lastProbe: (PreviewStreamProbe & { at: number }) | null = null;

  const press = (event: PointerEvent, point: IPagePoint | null) => {
    if (!event.isPrimary) return;
    const { clientX: x, clientY: y } = event;
    finger = { id: event.pointerId, startX: x, startY: y, x, y, pans: false };
    down = true;
    if (point === null) {
      probe = null;
      return;
    }
    const near =
      lastProbe !== null &&
      performance.now() - lastProbe.at < PROBE_REUSE_MS &&
      Math.hypot(point.x - lastProbe.x, point.y - lastProbe.y) < PROBE_REUSE_PX;
    probe = {
      x: point.x,
      y: point.y,
      editable: near && lastProbe !== null ? lastProbe.editable : null,
      answered: false,
      tapped: false,
    };
    host.send({ type: "probe", x: point.x, y: point.y });
  };

  const drag = (event: PointerEvent, point: IPagePoint | null) => {
    const { clientX: x, clientY: y } = event;
    if (!finger.pans && Math.hypot(x - finger.startX, y - finger.startY) < TAP_SLOP_PX) return;
    finger.pans = true;
    if (point !== null)
      queue.wheel(point, (finger.x - x) * point.scale, (finger.y - y) * point.scale, 0);
    finger.x = x;
    finger.y = y;
  };

  const lift = (event: PointerEvent, point: IPagePoint | null) => {
    down = false;
    const tapped = probe;
    if (finger.pans) {
      probe = null;
      return;
    }
    if (point === null) return;
    // iOS raises its keyboard only for a focus made during the tap, not once a late answer comes.
    if (tapped?.editable === true) host.field()?.focus({ preventScroll: true });
    else if (tapped?.editable === false) host.field()?.blur();
    if (tapped !== null && !tapped.answered) tapped.tapped = true;
    else probe = null;
    queue.flush();
    const clickCount = clicks.count("left", event);
    const at = { type: "mouse", x: point.x, y: point.y, modifiers: 0 } as const;
    host.send({ ...at, action: "move", button: "none", buttons: 0, clickCount: 0 });
    host.send({ ...at, action: "down", button: "left", buttons: 1, clickCount });
    host.send({ ...at, action: "up", button: "left", buttons: 0, clickCount });
  };

  return {
    clear: () => {
      down = false;
      probe = lastProbe = null;
    },
    cancel: (id: number): boolean => {
      if (!down || finger.id !== id) return false;
      down = false;
      probe = null;
      return true;
    },
    onPointer: (event: PointerEvent) => {
      const moving = event.type === "pointermove";
      const point = pagePoint(host, event.clientX, event.clientY, moving);
      if (event.type === "pointerdown") press(event, point);
      else if (down && finger.id === event.pointerId) (moving ? drag : lift)(event, point);
    },
    onProbe: (answer: PreviewStreamProbe) => {
      if (!host.controls()) return;
      lastProbe = { ...answer, at: performance.now() };
      if (probe === null || probe.x !== answer.x || probe.y !== answer.y) return;
      probe.editable = answer.editable;
      probe.answered = true;
      if (!probe.tapped) return;
      probe = null;
      if (answer.editable) host.field()?.focus({ preventScroll: true });
      else host.field()?.blur();
    },
  };
}

function createMouse(host: IPageInputHost, queue: IMoveQueue, clicks: IClickCounter) {
  let pressed = 0;
  let counts = { left: 1, middle: 1, right: 1, none: 1 };
  let last: { x: number; y: number } | null = null;
  const send = (
    action: "down" | "up",
    at: { x: number; y: number; modifiers: number },
    button: PreviewStreamMouseButton,
    buttons: number,
  ) => host.send({ type: "mouse", action, ...at, button, buttons, clickCount: counts[button] });
  return {
    clear: () => {
      pressed = 0;
      counts = { left: 1, middle: 1, right: 1, none: 1 };
      last = null;
    },
    release: () => {
      if (pressed === 0) return;
      queue.flush();
      const at = { ...(last ?? { x: 0, y: 0 }), modifiers: 0 };
      let left = pressed;
      pressed = 0;
      for (const bit of BUTTON_BITS) {
        if (!(left & bit)) continue;
        left ^= bit;
        send("up", at, pressedButtonOf(bit), left);
      }
    },
    onPointer: (event: PointerEvent) => {
      const cancelled = event.type === "pointercancel";
      const ends = cancelled || event.type === "pointerup";
      const previous = pressed;
      if (ends && previous === 0) return;
      if (ends) pressed = cancelled ? 0 : event.buttons & 7;
      const clamp = event.type !== "pointerdown" && (ends || previous !== 0 || event.buttons !== 0);
      const point = pagePoint(host, event.clientX, event.clientY, clamp);
      if (point === null) return;
      last = { x: point.x, y: point.y };
      const at = { ...last, modifiers: previewStreamModifiers(event) };
      const press = (button: PreviewStreamMouseButton, buttons: number) => {
        counts[button] = clicks.count(button, event);
        send("down", at, button, buttons);
      };
      if (event.type === "pointerdown") {
        host.field()?.focus({ preventScroll: true });
        host.canvas()?.setPointerCapture(event.pointerId);
        queue.flush();
        pressed = event.buttons & 7;
        press(buttonOf(event.button), event.buttons);
        return;
      }
      if (event.type === "pointerup") {
        queue.flush();
        send("up", at, buttonOf(event.button), event.buttons);
        return;
      }
      // A second button pressed or let go while one is down arrives as a move.
      const next = cancelled ? 0 : event.buttons & 7;
      const changed = previous ^ next;
      if (previous !== 0 && changed !== 0) {
        queue.flush();
        let buttons = previous;
        for (const bit of BUTTON_BITS) {
          if (!(changed & bit)) continue;
          buttons ^= bit;
          if (next & bit) press(pressedButtonOf(bit), buttons);
          else send("up", at, pressedButtonOf(bit), buttons);
        }
        pressed = next;
      }
      if (cancelled) return;
      queue.move({
        type: "mouse",
        action: "move",
        ...at,
        button: pressedButtonOf(event.buttons),
        buttons: event.buttons,
        clickCount: 0,
      });
    },
  };
}

function createKeyboard(host: IPageInputHost, appTakes: (event: KeyboardEvent) => boolean) {
  const pressed = new Map<string, IKey>();
  let keySent = false;
  const reset = () => {
    keySent = false;
    const field = host.field();
    if (field === undefined) return;
    field.value = INPUT_SENTINEL;
    field.setSelectionRange(INPUT_SENTINEL.length, INPUT_SENTINEL.length);
  };
  const tap = (key: IKey, modifiers = 0) => {
    host.send({ type: "key", action: "down", ...key, modifiers });
    host.send({ type: "key", action: "up", ...key, modifiers });
  };
  const type = (text: string) => {
    if (text !== "") host.send({ type: "text", text });
  };
  const release = () => {
    if (host.controls())
      for (const key of pressed.values())
        host.send({ type: "key", action: "up", ...key, modifiers: 0 });
    pressed.clear();
  };
  // The Edit menu's Copy and Cut fire no key, so this sends the shortcut the server copies on.
  const onClipboard = (key: IKey) => (event: ClipboardEvent) => {
    event.preventDefault();
    if (host.controls()) tap(key, CTRL);
  };
  const onKey = (action: "down" | "up") => (event: KeyboardEvent) => {
    if (!host.controls()) return;
    keySent = false;
    if (
      event.isComposing ||
      event.keyCode === 229 ||
      event.key === "Process" ||
      event.key === "Unidentified"
    )
      return;
    if (event.key === "Escape" && event.shiftKey) {
      event.preventDefault();
      event.stopPropagation();
      if (action === "down") host.field()?.blur();
      return;
    }
    const chord = event.ctrlKey || event.metaKey;
    if (chord && event.key.toLowerCase() === "v") return;
    if (event.shiftKey && event.key === "Insert") return;
    if (chord && action === "down" && appTakes(event)) return;
    // Enter carries "\r", as Puppeteer's key table has it, so forms submit and lines break.
    const text = chord
      ? undefined
      : [...event.key].length === 1
        ? event.key
        : event.key === "Enter"
          ? "\r"
          : undefined;
    const key: IKey = { key: event.key, code: event.code, keyCode: event.keyCode };
    const id = event.code || event.key;
    if (id !== "" && action === "down") pressed.set(id, key);
    else pressed.delete(id);
    host.send({
      type: "key",
      action,
      ...key,
      ...(action === "down" && text !== undefined ? { text } : {}),
      modifiers: previewStreamModifiers(event),
    });
    // Some Android keyboards edit the field even when the key press is prevented.
    keySent =
      action === "down" &&
      !chord &&
      (text !== undefined || event.key === "Backspace" || event.key === "Delete");
    // The page copies or cuts, so the browser's own copy or cut mustn't repeat it.
    const copies = ["c", "x"].includes(event.key.toLowerCase());
    if (event.ctrlKey !== event.metaKey && !event.altKey && !event.shiftKey && copies)
      event.preventDefault();
    if (chord) return;
    event.preventDefault();
    event.stopPropagation();
  };
  return {
    release,
    reset,
    clear: () => {
      pressed.clear();
      keySent = false;
      const field = host.field();
      if (field === undefined) return;
      field.value = INPUT_SENTINEL;
      field.blur();
    },
    onKeyDown: onKey("down"),
    onKeyUp: onKey("up"),
    onCopy: onClipboard(COPY),
    onCut: onClipboard(CUT),
    onPaste: (event: ClipboardEvent) => {
      event.preventDefault();
      type(event.clipboardData?.getData("text/plain") ?? "");
    },
    onInput: (event: InputEvent) => {
      if (event.isComposing) return;
      if (keySent) keySent = false;
      else if (event.inputType === "deleteContentBackward") tap(BACKSPACE);
      else if (event.inputType === "deleteContentForward") tap(DELETE);
      else type(typedText(host.field()?.value ?? ""));
      reset();
    },
    onCompositionEnd: (event: CompositionEvent) => {
      type(typedText(event.data));
      reset();
    },
  };
}

/** Turns the pointer and keyboard over a streamed page into what the server's browser takes. */
export function createPageInput(
  host: IPageInputHost,
  /** Whether the app has a shortcut for this chord, which then isn't the page's. */
  appTakes: (event: KeyboardEvent) => boolean,
) {
  const queue = createMoveQueue(host.send);
  const clicks = createClickCounter();
  const touch = createTouch(host, queue, clicks);
  const mouse = createMouse(host, queue, clicks);
  const keyboard = createKeyboard(host, appTakes);
  return {
    keyboard,
    onProbe: touch.onProbe,
    /** Lets go of every button and key the page thinks is down. */
    release: () => {
      if (host.controls()) mouse.release();
      keyboard.release();
    },
    clear: () => {
      queue.clear();
      clicks.clear();
      touch.clear();
      mouse.clear();
      keyboard.clear();
    },
    stop: queue.clear,
    onPointer: (event: PointerEvent) => {
      if (!host.controls() || historyDeltaOf(event.button) !== null) return;
      const cancelled = event.type === "pointercancel";
      if (cancelled && touch.cancel(event.pointerId)) return;
      if (event.pointerType === "touch" && !cancelled) touch.onPointer(event);
      else mouse.onPointer(event);
    },
    // Chromium moves this app's own history on a thumb button's mouseup unless it's cancelled.
    onMouseUp: (event: MouseEvent) => {
      const delta = historyDeltaOf(event.button);
      if (delta === null) return;
      event.preventDefault();
      host.send({ type: "history", delta });
    },
    onWheel: (event: WheelEvent) => {
      const point = pagePoint(host, event.clientX, event.clientY, false);
      if (point === null) return;
      event.preventDefault();
      const unit =
        event.deltaMode === WheelEvent.DOM_DELTA_LINE
          ? WHEEL_LINE_PX
          : event.deltaMode === WheelEvent.DOM_DELTA_PAGE
            ? (host.viewport()?.height ?? 0)
            : 1;
      queue.wheel(point, event.deltaX * unit, event.deltaY * unit, previewStreamModifiers(event));
    },
  };
}
