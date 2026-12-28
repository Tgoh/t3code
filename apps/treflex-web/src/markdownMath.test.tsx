import { render } from "@solidjs/web";
import { maskMarkdownFrontmatter } from "@t3tools/shared/markdownFrontmatter";
import { flush } from "solid-js";
import { beforeAll, describe, expect, it } from "vite-plus/test";

import { Markdown } from "./Markdown";
import { everyToken, lexMarkdownFile } from "./markdownFootnotes";
import { createMarkdownLexer } from "./markdownLexer";
import { drawMath, type IMathToken, loadMath, mathElement, readyMath } from "./markdownMath";
import { withMarkdownTaskChecked } from "./markdownTasks";
import { blockTasks } from "./markdownTokens";
import { featureTree, setField } from "./testing/featureTree";

beforeAll(loadMath);

function formulas(text: string) {
  const { Blocks } = createMarkdownLexer(false)(text, false, readyMath(true));
  return [...everyToken(Blocks)]
    .filter(({ type }) => type === "math" || type === "mathBlock")
    .map((token) => [token.type, (token as unknown as IMathToken).Formula.Source]);
}

describe("reading formulas", () => {
  it("finds each kind where it's written", () => {
    expect(formulas("so $x^2$ and \\(y\\) hold")).toEqual([
      ["math", "$x^2$"],
      ["math", "\\(y\\)"],
    ]);
    expect(formulas("before\n$$\na + b\n$$\nafter")).toEqual([["mathBlock", "$$\na + b\n$$"]]);
    expect(formulas("\\[\nx\n\\]")).toEqual([["mathBlock", "\\[\nx\n\\]"]]);
    expect(
      formulas("**bold $a$**, *$b$*, [$c$](https://x.dev)").map(([, source]) => source),
    ).toEqual(["$a$", "$b$", "$c$"]);
    expect(formulas("# Of $n$")).toEqual([["math", "$n$"]]);
  });

  it("finds one in a quote, a list, a table and a footnote", () => {
    expect(formulas("> $$\n> a\n> + b\n> $$")).toHaveLength(1);
    expect(formulas("- one\n\n  $$\n  a\n  $$\n- $b$")).toHaveLength(2);
    expect(formulas("| a | b |\n| --- | --- |\n| $x \\| y$ | $z$ |")).toHaveLength(2);
    expect(formulas("a[^1]\n\n[^1]: Since $x$ holds")).toHaveLength(1);
  });

  it("leaves prices, code and escapes alone", () => {
    expect(formulas("costs $5 and $6")).toEqual([]);
    expect(formulas("`$x$` and \\$x\\$")).toEqual([]);
    expect(formulas("```sh\necho $a$\n```")).toEqual([]);
  });

  it("reads none without a reader, and reads a held block again once there is one", () => {
    const lex = createMarkdownLexer(false);
    const types = (math: Parameters<typeof lex>[2]) =>
      [...everyToken(lex("a $x$ b", false, math).Blocks)].map(({ type }) => type);
    expect(types(null)).not.toContain("math");
    expect(types(readyMath(true))).toContain("math");
    expect(types(null)).not.toContain("math");
  });

  it("leaves \\(…\\) as text on a pull request's page", () => {
    const reader = readyMath(false)!;
    expect(reader("$x$ \\(y\\)").map(({ Source }) => Source)).toEqual(["$x$"]);
  });
});

it("ticks the right task when a formula splits the blocks above it", () => {
  const text = "- [ ] a\n\ntext\n$$\nx\n$$\nmore\n\n- [ ] b";
  const math = readyMath(true);
  const blocks = lexMarkdownFile(text, undefined, math);
  const Block = blocks.findLastIndex((block) => blockTasks(block).length > 0);
  expect(
    withMarkdownTaskChecked(text, { Block, Task: 0, Math: math }, true, maskMarkdownFrontmatter),
  ).toBe(text.replace("[ ] b", "[x] b"));
});

describe("drawing", () => {
  it("keeps only the drawing", () => {
    const element = mathElement(
      '<svg xmlns="http://www.w3.org/2000/svg" aria-label="x" style="display:block;background:url(//evil);position:fixed" onload="alert(1)"><script>alert(1)</script><a href="javascript:alert(1)"><text x="1" onclick="alert(1)">x</text></a><image href="//evil"/><foreignObject><img src=x onerror=alert(1)></foreignObject><style>*{}</style></svg>',
    );
    expect(element.innerHTML).not.toMatch(
      /on\w+=|script|href|image|img|foreign|evil|fixed|<style/i,
    );
    expect(element.querySelector("text")?.textContent).toBe("x");
    expect(element.dataset.markdownCopy).toBe("\\[\nx\n\\]\n\n");
  });

  async function show(
    text: string,
    fromUser = false,
    place: Partial<Parameters<typeof Markdown>[0]> = {},
  ) {
    const { Features, runtime } = featureTree();
    await runtime.dispatch(setField, runtime.state.Environment.Local, "ClientSettings", {
      mathRenderingEnabled: true,
    });
    const host = document.createElement("div");
    const dispose = render(
      () => (
        <Features>
          <Markdown text={text} fromUser={fromUser} threadless {...place} />
        </Features>
      ),
      host,
    );
    flush();
    return { host, dispose };
  }
  const drawn = (host: Element) =>
    [...host.querySelectorAll<HTMLElement>("[data-markdown-math]")].map(
      (place) => [place.dataset.markdownMath, place.dataset.markdownCopy] as const,
    );

  it("shows a formula in place of its source, among raw HTML too, but not in a sent message", async () => {
    const page = await show("Let $x^2$ be\n\n$$\ny\n$$");
    expect(drawn(page.host)).toEqual([
      ["inline", "\\(x^2\\)"],
      ["display", "\\[\ny\n\\]\n\n"],
    ]);
    expect(page.host.querySelectorAll("svg text, svg path").length).toBeGreaterThan(0);
    expect(page.host.textContent).not.toContain("$");
    page.dispose();

    const html = await show("<details><summary>a</summary>\n\nLet $x^2$ be\n\n</details>");
    expect(drawn(html.host)).toEqual([["inline", "\\(x^2\\)"]]);
    expect(html.host.querySelector("details svg")).not.toBeNull();
    html.dispose();

    const sent = await show("Let $x^2$ be", true);
    expect(sent.host.textContent).toBe("Let $x^2$ be");
    sent.dispose();
  });

  const HOST = { Repository: "acme/app", Cwd: "/w", References: null, Emoji: false, Breaks: false };

  it.each([
    ["a message", {}],
    ["a pull request's body", { host: HOST }],
  ])("keeps prices as text beside a formula in %s", async (_, place) => {
    const prices = "$1.15 and $2, up to US$3, £4 or €5, $6-$7, **$8** and $9";
    const page = await show(`${prices.replaceAll("**", "")} for $x^2$`, false, place);
    expect(page.host.textContent).toContain(prices.replaceAll("**", ""));
    expect(drawn(page.host)).toEqual([["inline", "\\(x^2\\)"]]);
    page.dispose();

    const bold = await show(prices, false, place);
    expect(drawn(bold.host)).toEqual([]);
    expect(bold.host.textContent).toBe(prices.replaceAll("**", ""));
    expect(bold.host.querySelector("strong")?.textContent).toBe("$8");
    bold.dispose();
  });

  it("does nothing a formula or its lookalike asks for", async () => {
    const hostile = [
      "$\\href{javascript:alert(1)}{x}$",
      "$\\text{<img src=x onerror=alert(1)>}$",
      "$<script>alert(1)</script>$",
      '<span data-markdown-math="inline" onclick="alert(1)">x</span>',
      '<a href="javascript:alert(1)">$x$</a>',
      "<script>alert(1)</script>",
      "[x](javascript:alert(1))",
    ];
    for (const text of [...hostile, hostile.join("\n\n")]) {
      const page = await show(text);
      expect(page.host.querySelector("script, img, foreignObject")).toBeNull();
      for (const element of page.host.querySelectorAll("*"))
        for (const { name, value } of element.attributes) {
          expect(name).not.toMatch(/^on/);
          if (name === "href") expect(value).not.toMatch(/^\s*javascript:/i);
        }
      page.dispose();
    }
  });

  it("draws only what the lexer marked", () => {
    const host = document.createElement("div");
    host.innerHTML = '<span data-math-abc="&lt;svg&gt;&lt;/svg&gt;">text</span>';
    drawMath(host);
    expect(host.textContent).toBe("text");
  });
});
