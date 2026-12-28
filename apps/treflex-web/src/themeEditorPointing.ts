// Follows the inspector effects of apps/web/src/components/settings/ThemeEditorPanel.tsx.
import type { ThemeColorRole } from "@t3tools/shared/themePalettes";
import { createEffect } from "solid-js";

import {
  clearHover,
  clearSpotlight,
  drawSpotlight,
  EDITOR_SELECTOR,
  type IInspection,
  inspectClasses,
  inspectElement,
  showHover,
  SPOTLIGHT_ID,
  spotlightRoles,
} from "./themeInspector";
import { familyLabel } from "./themeRoles";

/** Each refresh reads the style of the whole page twice. */
const REFRESH_MS = 500;
/** A color only the painted style can tell waits this long, so a moving pointer costs nothing. */
const REST_MS = 140;

/** Spotlights what the roles paint, keeping up as the page changes, scrolls and resizes. */
export function createSpotlight(options: {
  /** Null while nothing is spotlit. */
  roles: () => readonly ThemeColorRole[] | null;
  onCount: (count: number) => void;
}) {
  createEffect(
    () => options.roles()?.join(",") ?? null,
    (key) => {
      if (key === null) return;
      const roles = key.split(",") as ThemeColorRole[];
      let timer: ReturnType<typeof setTimeout> | null = null;
      let frame: number | null = null;
      const refresh = () => {
        timer = null;
        options.onCount(spotlightRoles(roles));
      };
      refresh();
      const observer = new MutationObserver((mutations) => {
        const ours = mutations.every(
          ({ target }) =>
            target instanceof Element && target.closest(`#${SPOTLIGHT_ID}, ${EDITOR_SELECTOR}`),
        );
        if (!ours) timer ??= setTimeout(refresh, REFRESH_MS);
      });
      observer.observe(document.body, { childList: true, subtree: true });
      const redraw = () => {
        frame ??= requestAnimationFrame(() => {
          frame = null;
          drawSpotlight();
        });
      };
      window.addEventListener("resize", redraw);
      window.addEventListener("scroll", redraw, true);
      return () => {
        observer.disconnect();
        if (timer !== null) clearTimeout(timer);
        if (frame !== null) cancelAnimationFrame(frame);
        window.removeEventListener("resize", redraw);
        window.removeEventListener("scroll", redraw, true);
        clearSpotlight();
      };
    },
  );
}

/** While on, pointing at the page names the color there, and a press picks it. */
export function createInspector(options: {
  on: () => boolean;
  onPick: (role: ThemeColorRole) => void;
  onDone: () => void;
  onCancel: () => void;
}) {
  createEffect(options.on, (on) => {
    if (!on) return;
    let pointed: Element | null = null;
    let found: IInspection | null = null;
    let picked = false;
    let resting: ReturnType<typeof setTimeout> | undefined;
    let frame: number | null = null;
    const clear = () => {
      clearTimeout(resting);
      pointed = null;
      found = null;
      clearHover();
    };
    const show = (inspection: IInspection) => {
      found = inspection;
      showHover(inspection, familyLabel(inspection.Role));
    };
    const onPage = (target: EventTarget | null): target is Element =>
      target instanceof Element && target.closest(EDITOR_SELECTOR) === null;
    const block = (event: Event) => {
      event.preventDefault();
      event.stopPropagation();
    };
    const onPointerOver = ({ target }: PointerEvent) => {
      clear();
      if (!onPage(target)) return;
      pointed = target;
      const inspection = inspectClasses(target);
      if (inspection) return show(inspection);
      resting = setTimeout(() => {
        const slow = target.isConnected ? inspectElement(target) : null;
        if (slow) show(slow);
      }, REST_MS);
    };
    const onPointerOut = (event: PointerEvent) => {
      if (event.relatedTarget === null) clear();
    };
    const onPointerDown = (event: PointerEvent) => {
      if (!onPage(event.target)) return;
      block(event);
      const inspection = pointed === event.target && found ? found : inspectElement(event.target);
      if (!inspection) return;
      clear();
      // The press leaves the focus where it was, and a color field keeps its typing until it blurs.
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
      options.onPick(inspection.Role);
      picked = true;
    };
    const onClick = (event: MouseEvent) => {
      if (!onPage(event.target)) return;
      block(event);
      if (picked) options.onDone();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.isComposing || event.keyCode === 229) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      clear();
      options.onCancel();
    };
    const onResize = () => {
      frame ??= requestAnimationFrame(() => {
        frame = null;
        if (found) show(found);
      });
    };
    // On the window, to come before the document's own capture listeners for overlays and menus.
    const listeners = new AbortController();
    const capture = { capture: true, signal: listeners.signal };
    window.addEventListener("pointerover", onPointerOver, capture);
    window.addEventListener("pointerout", onPointerOut, capture);
    window.addEventListener("pointerdown", onPointerDown, capture);
    window.addEventListener("click", onClick, capture);
    window.addEventListener("keydown", onKeyDown, capture);
    window.addEventListener("scroll", clear, capture);
    window.addEventListener("resize", onResize, capture);
    return () => {
      listeners.abort();
      if (frame !== null) cancelAnimationFrame(frame);
      clear();
    };
  });
}
