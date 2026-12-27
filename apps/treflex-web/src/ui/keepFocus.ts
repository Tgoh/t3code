import { cleanupRef } from "./cleanupRef";
import { tabbables } from "./floating";

/**
 * A ref for a container whose controls can go away while they have focus, which would drop it to
 * the page: a button that ends the state it acts on, such as Delete or Sign out. Focus moves to
 * the nearest control left in the same section, else to `fallback`. One that is only disabled gets
 * its focus back once it's enabled again. Call it as the `ref={...}` expression.
 */
export function keepFocus(fallback: (container: HTMLElement) => HTMLElement | null | undefined) {
  return cleanupRef<HTMLElement>((container) => {
    let held: { element: HTMLElement; ancestors: HTMLElement[]; disabled: boolean } | null = null;
    const onFocusIn = ({ target }: FocusEvent) => {
      if (!(target instanceof HTMLElement) || !container.contains(target)) {
        held = null;
        return;
      }
      const ancestors: HTMLElement[] = [];
      let above = target.parentElement;
      while (above !== null && above !== container && above.tagName !== "SECTION") {
        ancestors.push(above);
        above = above.parentElement;
      }
      held = { element: target, ancestors, disabled: false };
    };
    const onPointerDown = ({ target }: PointerEvent) => {
      if (target instanceof Node && held?.element.contains(target) !== true) held = null;
    };
    const observer = new MutationObserver(() => {
      if (held === null) return;
      const { element, ancestors } = held;
      const gone = !element.isConnected || element.closest("[inert]") !== null;
      if (!gone && element.matches(":disabled")) {
        held.disabled = true;
        return;
      }
      if (!gone && !held.disabled) return;
      held.disabled = false;
      const active = document.activeElement;
      if (active !== null && active !== document.body) return;
      const near = () => {
        for (const ancestor of ancestors) {
          const first = ancestor.isConnected ? tabbables(ancestor)[0] : undefined;
          if (first !== undefined) return first;
        }
        return fallback(container);
      };
      (gone ? near() : element)?.focus({ preventScroll: true });
    });
    observer.observe(container, {
      subtree: true,
      childList: true,
      attributeFilter: ["disabled", "inert"],
    });
    document.addEventListener("focusin", onFocusIn);
    document.addEventListener("pointerdown", onPointerDown, true);
    return () => {
      observer.disconnect();
      document.removeEventListener("focusin", onFocusIn);
      document.removeEventListener("pointerdown", onPointerDown, true);
    };
  });
}
