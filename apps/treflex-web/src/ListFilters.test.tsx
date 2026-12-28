import { render } from "@solidjs/web";
import { createSignal, flush, For } from "solid-js";
import { describe, expect, it, onTestFinished, vi } from "vite-plus/test";

import { Layers, Tag } from "./icons";
import { FiltersMenu, LabelItem, OptionMenu, OptionSub, SearchSub } from "./ListFilters";
import { ListSearchField } from "./ListSearchField";
import { type ISavedView, SavedViewsMenu } from "./SavedViews";

Element.prototype.getAnimations = () => [];
Element.prototype.scrollIntoView = () => {};
window.matchMedia = () =>
  ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }) as never;
globalThis.ResizeObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
};
HTMLDialogElement.prototype.show = HTMLDialogElement.prototype.showModal = function showModal() {
  this.open = true;
};
HTMLDialogElement.prototype.close = function close() {
  this.open = false;
};

function show(view: Parameters<typeof render>[0]) {
  const host = document.createElement("div");
  document.body.append(host);
  const dispose = render(view, host);
  onTestFinished(() => {
    dispose();
    host.remove();
  });
  flush();
}

const named = (selector: string, text: string) =>
  [...document.querySelectorAll<HTMLElement>(selector)].find((element) =>
    (element.getAttribute("aria-label") ?? element.textContent ?? "").includes(text),
  )!;
const press = (element: HTMLElement) => {
  element.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
  flush();
};
const key = (element: Element, name: string, init: KeyboardEventInit = {}) => {
  const event = new KeyboardEvent("keydown", {
    key: name,
    bubbles: true,
    cancelable: true,
    ...init,
  });
  element.dispatchEvent(event);
  flush();
  return event;
};
const type = (field: HTMLInputElement, text: string, inputType = "insertText") => {
  field.value = text;
  field.dispatchEvent(new InputEvent("input", { bubbles: true, inputType }));
  flush();
};

const OPTIONS = [
  { Value: "all", Label: "All", Icon: Layers },
  { Value: "open", Label: "Open", Icon: Layers },
  { Value: "gone", Label: "Gone", Icon: Layers, Unavailable: "Not signed in" },
];

describe("a list page's filters", () => {
  it("picks an option, but not one that's unavailable", () => {
    const picked = vi.fn();
    show(() => <OptionMenu label="State" value="all" options={OPTIONS} onChange={picked} />);
    press(named("button", "State"));
    press(named("[role=menuitemradio]", "Gone"));
    expect(picked).not.toHaveBeenCalled();
    expect(named("[role=menuitemradio]", "Gone").parentElement?.dataset["tip"]).toBe(
      "Not signed in",
    );
    press(named("[role=menuitemradio]", "Open"));
    expect(picked).toHaveBeenCalledExactlyOnceWith("open");
  });

  it("closes the submenu the pointer came from as the next one opens", async () => {
    show(() => (
      <FiltersMenu count={0}>
        <OptionSub label="State" value="all" options={OPTIONS} onChange={() => {}} />
        <OptionSub label="Involvement" value="all" options={OPTIONS} onChange={() => {}} />
      </FiltersMenu>
    ));
    press(named("button", "Filters"));
    const hover = async (label: string) => {
      const row = named("[role=menuitem]", label);
      for (const kind of ["pointerenter", "pointermove"])
        row.dispatchEvent(
          new PointerEvent(kind, { bubbles: kind === "pointermove", pointerType: "mouse" }),
        );
      await vi.waitUntil(() => row.getAttribute("aria-expanded") === "true");
    };
    await hover("State");
    await hover("Involvement");
    expect(named("[role=menuitem]", "State").getAttribute("aria-expanded")).toBe("false");
  });

  it("types in a submenu's search from its items, and leaves the menu above it alone", async () => {
    const opened = vi.fn();
    const [query, setQuery] = createSignal("");
    const labels = () => ["bug", "docs"].filter((name) => name.includes(query()));
    show(() => (
      <FiltersMenu count={2}>
        <OptionSub label="State" value="all" options={OPTIONS} onChange={() => {}} />
        <SearchSub
          icon={Tag}
          label="Labels"
          hint="Any"
          search={{ Label: "Search labels", Query: query(), Busy: false, onQuery: setQuery }}
          onOpen={opened}
        >
          <For each={labels()}>
            {(name) => (
              <LabelItem name={name} color="ff0000" checked={false} onCheckedChange={() => {}} />
            )}
          </For>
        </SearchSub>
      </FiltersMenu>
    ));
    expect(named("button", "Filters").textContent).toContain("2");
    press(named("button", "Filters"));
    press(named("[role=menuitem]", "Labels"));
    const field = await vi.waitUntil(() => {
      const found = named("input", "Search labels") as HTMLInputElement | undefined;
      return found !== undefined && document.activeElement === found && found;
    });
    expect(opened).toHaveBeenCalledOnce();

    key(field, "s");
    expect(document.activeElement).toBe(field);
    key(field, "ArrowDown");
    expect(document.activeElement).toBe(named("[role=menuitemcheckbox]", "bug"));
    key(document.activeElement!, "d");
    expect(document.activeElement).toBe(field);
    type(field, "do");
    expect(
      [...document.querySelectorAll("[role=menuitemcheckbox]")].map((item) => item.textContent),
    ).toEqual(["docs"]);

    // With text to move through, the arrow stays in the field; without any it goes back a menu.
    key(field, "ArrowLeft");
    expect(document.activeElement).toBe(field);
    type(field, "");
    key(field, "ArrowLeft");
    expect(document.activeElement).toBe(named("[role=menuitem]", "Labels"));
  });
});

describe("a list page's search", () => {
  it("empties itself when a paste was acted on, and searches any other", () => {
    const changed = vi.fn();
    const submitted = vi.fn((text: string) => text.startsWith("https://"));
    show(() => (
      <ListSearchField
        value=""
        busy={false}
        label="Search"
        placeholder="Search"
        onChange={changed}
        onSubmit={submitted}
      />
    ));
    const field = named("input", "Search") as HTMLInputElement;
    field.focus();
    type(field, "https://example.com/1", "insertFromPaste");
    expect(field.value).toBe("");
    type(field, "bug", "insertFromPaste");
    expect(field.value).toBe("bug");
    expect(submitted.mock.calls).toEqual([["https://example.com/1"], ["bug"]]);
  });

  it("clears on Escape, then lets the next one through", () => {
    const changed = vi.fn();
    const beyond = vi.fn();
    window.addEventListener("keydown", beyond);
    onTestFinished(() => window.removeEventListener("keydown", beyond));
    show(() => (
      <ListSearchField
        value=""
        busy={false}
        label="Search"
        placeholder="Search"
        onChange={changed}
        onSubmit={() => {}}
      />
    ));
    const field = named("input", "Search") as HTMLInputElement;
    field.focus();
    type(field, "bug");
    key(field, "Escape");
    expect(field.value).toBe("");
    expect(changed).toHaveBeenLastCalledWith("");
    expect(beyond).not.toHaveBeenCalled();
    key(field, "Escape");
    expect(beyond).toHaveBeenCalledOnce();
  });
});

describe("a list page's saved views", () => {
  const KIND = {
    MenuLabel: "Saved views",
    SaveTitle: "Save view",
    RenameTitle: "Rename view",
    Placeholder: "Mine",
    suggestedName: () => "",
    keyOf: (held: string) => held,
  };
  const button = () => named("button", "Saved views");

  function shown(held: ISavedView<string>[]) {
    const [views, setViews] = createSignal(held);
    const [current, setCurrent] = createSignal("everything");
    const updated = vi.fn();
    show(() => (
      <SavedViewsMenu
        kind={KIND}
        views={views()}
        preferences={current()}
        onApply={setCurrent}
        onSave={async (name) => {
          if (name === "full") return null;
          setViews((before) => [...before, { Id: name, Name: name, Preferences: current() }]);
          return name;
        }}
        onRename={async () => true}
        onUpdate={updated}
        onDelete={(id) => setViews((before) => before.filter((view) => view.Id !== id))}
      />
    ));
    return { current, setCurrent, setViews, updated };
  }
  const pick = (name: string) => {
    press(button());
    press(named("[role=menuitem]", name));
  };

  it("applies a view, and marks it once the filters move on from it", () => {
    const page = shown([{ Id: "1", Name: "Mine", Preferences: "mine" }]);
    expect(button().textContent).toBe("Views");
    pick("Mine");
    expect(page.current()).toBe("mine");
    expect(button().textContent).toBe("Mine");
    page.setCurrent("other");
    flush();
    expect(button().textContent).toBe("Mine*");
    pick("Update saved view");
    expect(page.updated).toHaveBeenCalledExactlyOnceWith("1");
    pick("Delete view");
    expect(button().textContent).toBe("Views");
  });

  it("keeps the name open when it couldn't be stored, and shows the view once it was", async () => {
    shown([]);
    pick("Save current view…");
    const field = document.querySelector<HTMLInputElement>("dialog input")!;
    const submit = async () => {
      field.form!.dispatchEvent(new SubmitEvent("submit", { bubbles: true, cancelable: true }));
      await Promise.resolve();
      flush();
    };
    type(field, "full");
    await submit();
    expect(document.querySelector("dialog input")).not.toBeNull();
    type(field, "New");
    await submit();
    await vi.waitUntil(() => button().textContent === "New");
  });

  it("saves a renamed view that's gone as a new one", async () => {
    const page = shown([{ Id: "1", Name: "Mine", Preferences: "everything" }]);
    pick("Rename view…");
    page.setViews([]);
    flush();
    const field = document.querySelector<HTMLInputElement>("dialog input")!;
    type(field, "Again");
    const submit = () =>
      field.form!.dispatchEvent(new SubmitEvent("submit", { bubbles: true, cancelable: true }));
    submit();
    flush();
    expect(document.querySelector("dialog h2")?.textContent).toBe("Save view");
    submit();
    await vi.waitUntil(() => button().textContent === "Again");
  });
});
