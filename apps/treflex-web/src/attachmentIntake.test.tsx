import { expect, it } from "vite-plus/test";

import { clipboardHtmlImageContent } from "./attachmentIntake";

it("tells Copy Image from a chat message's text and image, and from rich text", () => {
  expect(clipboardHtmlImageContent("")).toBe("none");
  expect(clipboardHtmlImageContent('<img src="a.png">')).toBe("only-image");
  expect(clipboardHtmlImageContent('<p>Look</p><img src="a.png">')).toBe("image-and-text");
  expect(clipboardHtmlImageContent("<p>Quarterly notes</p>")).toBe("none");
});
