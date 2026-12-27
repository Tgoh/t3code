// Small office files, built in code so a test shows what it opens.

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return ~crc >>> 0;
}

interface IDeflated {
  /** Raw deflate data. */
  Data: Uint8Array;
  /** The expanded size the archive claims, which needn't be true. */
  Size: number;
}

/** An archive with its entries stored, apart from those given as already compressed. */
export function zip(
  files: Record<string, string | Uint8Array | IDeflated>,
): Uint8Array<ArrayBuffer> {
  const encoder = new TextEncoder();
  const parts: Uint8Array[] = [];
  const directory: Uint8Array[] = [];
  let offset = 0;
  for (const [path, content] of Object.entries(files)) {
    const name = encoder.encode(path);
    const deflated = typeof content === "object" && "Data" in content ? content : null;
    const data =
      deflated?.Data ??
      (typeof content === "string" ? encoder.encode(content) : (content as Uint8Array));
    const fields = new DataView(new ArrayBuffer(26));
    fields.setUint16(0, 20, true);
    fields.setUint16(4, deflated ? 8 : 0, true);
    fields.setUint16(8, 0x21, true);
    fields.setUint32(10, crc32(data), true);
    fields.setUint32(14, data.length, true);
    fields.setUint32(18, deflated?.Size ?? data.length, true);
    fields.setUint16(22, name.length, true);
    const shared = new Uint8Array(fields.buffer);
    const entry = new DataView(new ArrayBuffer(16));
    entry.setUint32(12, offset, true);
    const local = [Uint8Array.of(0x50, 0x4b, 3, 4), shared, name, data];
    parts.push(...local);
    directory.push(
      Uint8Array.of(0x50, 0x4b, 1, 2, 20, 0),
      shared,
      new Uint8Array(entry.buffer, 2),
      name,
    );
    offset += local.reduce((length, part) => length + part.length, 0);
  }
  const count = Object.keys(files).length;
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, count, true);
  end.setUint16(10, count, true);
  end.setUint32(
    12,
    directory.reduce((length, part) => length + part.length, 0),
    true,
  );
  end.setUint32(16, offset, true);
  const all = [...parts, ...directory, new Uint8Array(end.buffer)];
  const archive = new Uint8Array(all.reduce((length, part) => length + part.length, 0));
  let at = 0;
  for (const part of all) {
    archive.set(part, at);
    at += part.length;
  }
  return archive;
}

interface IChapter {
  /** Its entry in the book's contents; left out of them when null. */
  Title: string | null;
  /** The XHTML inside `body`. */
  Body: string;
  Head?: string;
  /** False for notes the book reaches only by a link. */
  Linear?: boolean;
  /** Recorded narration, by the id of the element each clip reads. */
  Narration?: { Audio: Uint8Array; Clips: readonly { Id: string; Begin: number; End: number }[] };
}

/** An EPUB whose chapters are `c1.xhtml`, `c2.xhtml` and so on. */
export function bookFile(
  chapters: readonly IChapter[],
  options: { RightToLeft?: boolean; Fixed?: boolean } = {},
): Uint8Array<ArrayBuffer> {
  const files: Record<string, string | Uint8Array> = {};
  const items: string[] = [];
  const references: string[] = [];
  chapters.forEach((chapter, at) => {
    const name = `c${at + 1}`;
    files[`${name}.xhtml`] =
      `<html xmlns="http://www.w3.org/1999/xhtml"><head>${chapter.Head ?? ""}</head><body>${chapter.Body}</body></html>`;
    const overlay = chapter.Narration ? ` media-overlay="${name}-smil"` : "";
    items.push(
      `<item id="${name}" href="${name}.xhtml" media-type="application/xhtml+xml"${overlay}/>`,
    );
    references.push(`<itemref idref="${name}"${chapter.Linear === false ? ' linear="no"' : ""}/>`);
    if (chapter.Narration) {
      files[`${name}.wav`] = chapter.Narration.Audio;
      const clips = chapter.Narration.Clips.map(
        (clip) =>
          `<par><text src="${name}.xhtml#${clip.Id}"/><audio src="${name}.wav" clipBegin="${clip.Begin}s" clipEnd="${clip.End}s"/></par>`,
      );
      files[`${name}.smil`] =
        `<smil xmlns="http://www.w3.org/ns/SMIL" version="3.0"><body>${clips.join("")}</body></smil>`;
      items.push(
        `<item id="${name}-smil" href="${name}.smil" media-type="application/smil+xml"/>`,
        `<item id="${name}-wav" href="${name}.wav" media-type="audio/wav"/>`,
      );
    }
  });
  const contents = chapters.map((chapter, at) =>
    chapter.Title === null ? "" : `<li><a href="c${at + 1}.xhtml">${chapter.Title}</a></li>`,
  );
  const layout = options.Fixed ? '<meta property="rendition:layout">pre-paginated</meta>' : "";
  return zip({
    mimetype: "application/epub+zip",
    "META-INF/container.xml":
      '<container xmlns="urn:oasis:names:tc:opendocument:xmlns:container" version="1.0"><rootfiles><rootfile full-path="book.opf" media-type="application/oebps-package+xml"/></rootfiles></container>',
    "book.opf": `<package xmlns="http://www.idpf.org/2007/opf" version="3.0"><metadata>${layout}</metadata><manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>${items.join("")}</manifest><spine${options.RightToLeft ? ' page-progression-direction="rtl"' : ""}>${references.join("")}</spine></package>`,
    "nav.xhtml": `<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><body><nav epub:type="toc"><ol>${contents.join("")}</ol></nav></body></html>`,
    ...files,
  });
}

/** `seconds` of silence. */
export function silentWav(seconds: number): Uint8Array {
  const rate = 8_000;
  const length = rate * seconds;
  const wav = new Uint8Array(44 + length).fill(128, 44);
  const view = new DataView(wav.buffer);
  const write = (at: number, text: string) => wav.set(new TextEncoder().encode(text), at);
  write(0, "RIFF");
  view.setUint32(4, 36 + length, true);
  write(8, "WAVEfmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, rate, true);
  view.setUint32(28, rate, true);
  view.setUint16(32, 1, true);
  view.setUint16(34, 8, true);
  write(36, "data");
  view.setUint32(40, length, true);
  return wav;
}

/** An OpenDocument file of `body`, the XML inside `office:body`. */
export function openDocumentFile(
  kind: "text" | "spreadsheet" | "presentation",
  body: string,
): Uint8Array<ArrayBuffer> {
  const type = `application/vnd.oasis.opendocument.${kind}`;
  const names = ["office", "style", "text", "table", "drawing"]
    .map(
      (name) =>
        `xmlns:${name === "drawing" ? "draw" : name}="urn:oasis:names:tc:opendocument:xmlns:${name}:1.0"`,
    )
    .join(" ");
  return zip({
    mimetype: type,
    "META-INF/manifest.xml": `<manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0"><manifest:file-entry manifest:full-path="/" manifest:media-type="${type}"/><manifest:file-entry manifest:full-path="content.xml" manifest:media-type="text/xml"/></manifest:manifest>`,
    "content.xml": `<office:document-content ${names}><office:body><office:${kind}>${body}</office:${kind}></office:body></office:document-content>`,
  });
}

/** One sheet's rows; a row given as null is hidden. */
export const openSheet = (name: string, rows: readonly (readonly string[] | null)[]): string =>
  `<table:table table:name="${name}">${rows
    .map((row) => {
      const cells = (row ?? ["hidden"])
        .map(
          (cell) =>
            `<table:table-cell office:value-type="string"><text:p>${cell}</text:p></table:table-cell>`,
        )
        .join("");
      return `<table:table-row${row === null ? ' table:visibility="collapse"' : ""}>${cells}</table:table-row>`;
    })
    .join("")}</table:table>`;

const OFFICE = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const MAIN_TYPE = "application/vnd.openxmlformats-officedocument";

interface ILink {
  Id: string;
  Type: string;
  Target: string;
  External?: boolean;
}
const relationships = (links: readonly ILink[]) =>
  `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${links
    .map(
      (link) =>
        `<Relationship Id="${link.Id}" Type="${OFFICE}/${link.Type}" Target="${link.Target}"${link.External ? ' TargetMode="External"' : ""}/>`,
    )
    .join("")}</Relationships>`;

const contentTypes = (types: Record<string, string>) =>
  `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${Object.entries(
    types,
  )
    .map(([path, type]) => `<Override PartName="/${path}" ContentType="${MAIN_TYPE}.${type}+xml"/>`)
    .join("")}</Types>`;

const root = (target: string) =>
  relationships([{ Id: "rId1", Type: "officeDocument", Target: target }]);

/** One page per entry. The first page also links to `site` and to a bookmark on the last. */
export function wordFile(pages: readonly string[], site: string) {
  const run = (text: string, bold = false) =>
    `<w:r><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri"/>${bold ? "<w:b/>" : ""}<w:sz w:val="${bold ? 36 : 22}"/></w:rPr><w:t xml:space="preserve">${text}</w:t></w:r>`;
  const body = pages.map((text, index) => {
    const mark =
      index === pages.length - 1
        ? '<w:bookmarkStart w:id="1" w:name="last"/><w:bookmarkEnd w:id="1"/>'
        : "";
    const links =
      index === 0
        ? `<w:p><w:hyperlink r:id="rIdSite">${run("Visit the site")}</w:hyperlink></w:p><w:p><w:hyperlink w:anchor="last">${run("Jump to the end")}</w:hyperlink></w:p>`
        : "";
    const end = index < pages.length - 1 ? '<w:p><w:r><w:br w:type="page"/></w:r></w:p>' : "";
    return `<w:p>${mark}${run(`Part ${index + 1}`, true)}</w:p><w:p>${run(text)}</w:p>${links}${end}`;
  });
  return zip({
    "[Content_Types].xml": contentTypes({
      "word/document.xml": "wordprocessingml.document.main",
    }),
    "_rels/.rels": root("word/document.xml"),
    "word/document.xml": `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="${OFFICE}"><w:body>${body.join("")}<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/></w:sectPr></w:body></w:document>`,
    "word/_rels/document.xml.rels": relationships([
      { Id: "rIdSite", Type: "hyperlink", Target: site, External: true },
    ]),
  });
}

interface ISheet {
  Name: string;
  Rows: readonly (readonly (string | number)[])[];
  /** Cells that link, by address: to another cell, such as `Costs!B2`. */
  Links?: Record<string, string>;
  FrozenRows?: number;
}

export function workbookFile(sheets: readonly ISheet[]) {
  const column = (index: number) => String.fromCharCode(65 + index);
  const files: Record<string, string> = {};
  sheets.forEach((sheet, index) => {
    const rows = sheet.Rows.map(
      (cells, row) =>
        `<row r="${row + 1}">${cells
          .map((cell, at) => {
            const address = `${column(at)}${row + 1}`;
            return typeof cell === "number"
              ? `<c r="${address}"><v>${cell}</v></c>`
              : `<c r="${address}" t="inlineStr"><is><t>${cell}</t></is></c>`;
          })
          .join("")}</row>`,
    ).join("");
    const frozen = sheet.FrozenRows
      ? `<sheetViews><sheetView workbookViewId="0"><pane ySplit="${sheet.FrozenRows}" topLeftCell="A${sheet.FrozenRows + 1}" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>`
      : "";
    const links = Object.entries(sheet.Links ?? {})
      .map(([cell, location]) => `<hyperlink ref="${cell}" location="${location}"/>`)
      .join("");
    files[`xl/worksheets/sheet${index + 1}.xml`] =
      `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="${OFFICE}">${frozen}<sheetData>${rows}</sheetData>${links && `<hyperlinks>${links}</hyperlinks>`}</worksheet>`;
  });
  return zip({
    "[Content_Types].xml": contentTypes({
      "xl/workbook.xml": "spreadsheetml.sheet.main",
      ...Object.fromEntries(Object.keys(files).map((path) => [path, "spreadsheetml.worksheet"])),
    }),
    "_rels/.rels": root("xl/workbook.xml"),
    "xl/workbook.xml": `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="${OFFICE}"><sheets>${sheets
      .map(
        (sheet, index) =>
          `<sheet name="${sheet.Name}" sheetId="${index + 1}" r:id="rId${index + 1}"/>`,
      )
      .join("")}</sheets></workbook>`,
    "xl/_rels/workbook.xml.rels": relationships(
      sheets.map((_, index) => ({
        Id: `rId${index + 1}`,
        Type: "worksheet",
        Target: `worksheets/sheet${index + 1}.xml`,
      })),
    ),
    ...files,
  });
}

interface ISlide {
  Title: string;
  Colour: string;
  Notes?: string;
  Hidden?: boolean;
}

export function slidesFile(slides: readonly ISlide[]) {
  const names = `xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="${OFFICE}" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"`;
  const tree = (shapes: string) =>
    `<p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>${shapes}</p:spTree>`;
  const box = (text: string) =>
    `<p:sp><p:nvSpPr><p:cNvPr id="2" name="Title"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="914400" y="1828800"/><a:ext cx="7315200" cy="1371600"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr><p:txBody><a:bodyPr/><a:p><a:r><a:rPr lang="en-US" sz="4000"><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill><a:latin typeface="Calibri"/></a:rPr><a:t>${text}</a:t></a:r></a:p></p:txBody></p:sp>`;
  const colours = ["dk1", "lt1", "dk2", "lt2"]
    .concat(
      Array.from({ length: 6 }, (_, at) => `accent${at + 1}`),
      ["hlink", "folHlink"],
    )
    .map((name) => {
      const value = name.startsWith("lt") ? "FFFFFF" : "1F3864";
      return `<a:${name}><a:srgbClr val="${value}"/></a:${name}>`;
    })
    .join("");
  const thrice = (xml: string) => xml.repeat(3);
  const fill = '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>';
  const files: Record<string, string> = {
    "ppt/theme/theme1.xml": `<a:theme ${names} name="Plain"><a:themeElements><a:clrScheme name="Plain">${colours}</a:clrScheme><a:fontScheme name="Plain"><a:majorFont><a:latin typeface="Calibri"/><a:ea typeface=""/><a:cs typeface=""/></a:majorFont><a:minorFont><a:latin typeface="Calibri"/><a:ea typeface=""/><a:cs typeface=""/></a:minorFont></a:fontScheme><a:fmtScheme name="Plain"><a:fillStyleLst>${thrice(fill)}</a:fillStyleLst><a:lnStyleLst>${thrice(`<a:ln w="9525">${fill}</a:ln>`)}</a:lnStyleLst><a:effectStyleLst>${thrice("<a:effectStyle><a:effectLst/></a:effectStyle>")}</a:effectStyleLst><a:bgFillStyleLst>${thrice(fill)}</a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>`,
    "ppt/slideMasters/slideMaster1.xml": `<p:sldMaster ${names}><p:cSld>${tree("")}</p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/><p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst></p:sldMaster>`,
    "ppt/slideMasters/_rels/slideMaster1.xml.rels": relationships([
      { Id: "rId1", Type: "slideLayout", Target: "../slideLayouts/slideLayout1.xml" },
      { Id: "rId2", Type: "theme", Target: "../theme/theme1.xml" },
    ]),
    "ppt/slideLayouts/slideLayout1.xml": `<p:sldLayout ${names}><p:cSld>${tree("")}</p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`,
    "ppt/slideLayouts/_rels/slideLayout1.xml.rels": relationships([
      { Id: "rId1", Type: "slideMaster", Target: "../slideMasters/slideMaster1.xml" },
    ]),
  };
  const types: Record<string, string> = {
    "ppt/presentation.xml": "presentationml.presentation.main",
    "ppt/theme/theme1.xml": "theme",
    "ppt/slideMasters/slideMaster1.xml": "presentationml.slideMaster",
    "ppt/slideLayouts/slideLayout1.xml": "presentationml.slideLayout",
  };
  slides.forEach((slide, index) => {
    const number = index + 1;
    const path = `ppt/slides/slide${number}.xml`;
    types[path] = "presentationml.slide";
    files[path] =
      `<p:sld ${names}${slide.Hidden ? ' show="0"' : ""}><p:cSld><p:bg><p:bgPr><a:solidFill><a:srgbClr val="${slide.Colour}"/></a:solidFill><a:effectLst/></p:bgPr></p:bg>${tree(box(slide.Title))}</p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`;
    const links: ILink[] = [
      { Id: "rId1", Type: "slideLayout", Target: "../slideLayouts/slideLayout1.xml" },
    ];
    if (slide.Notes) {
      const notes = `ppt/notesSlides/notesSlide${number}.xml`;
      types[notes] = "presentationml.notesSlide";
      files[notes] =
        `<p:notes ${names}><p:cSld>${tree(`<p:sp><p:nvSpPr><p:cNvPr id="3" name="Notes"/><p:cNvSpPr/><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:p><a:r><a:t>${slide.Notes}</a:t></a:r></a:p></p:txBody></p:sp>`)}</p:cSld></p:notes>`;
      files[`ppt/notesSlides/_rels/notesSlide${number}.xml.rels`] = relationships([
        { Id: "rId1", Type: "slide", Target: `../slides/slide${number}.xml` },
      ]);
      links.push({
        Id: "rId2",
        Type: "notesSlide",
        Target: `../notesSlides/notesSlide${number}.xml`,
      });
    }
    files[`ppt/slides/_rels/slide${number}.xml.rels`] = relationships(links);
  });
  return zip({
    "[Content_Types].xml": contentTypes(types),
    "_rels/.rels": root("ppt/presentation.xml"),
    "ppt/presentation.xml": `<p:presentation ${names}><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rIdMaster"/></p:sldMasterIdLst><p:sldIdLst>${slides
      .map((_, index) => `<p:sldId id="${256 + index}" r:id="rId${index + 1}"/>`)
      .join(
        "",
      )}</p:sldIdLst><p:sldSz cx="9144000" cy="5143500"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>`,
    "ppt/_rels/presentation.xml.rels": relationships([
      ...slides.map((_, index) => ({
        Id: `rId${index + 1}`,
        Type: "slide",
        Target: `slides/slide${index + 1}.xml`,
      })),
      { Id: "rIdMaster", Type: "slideMaster", Target: "slideMasters/slideMaster1.xml" },
      { Id: "rIdTheme", Type: "theme", Target: "theme/theme1.xml" },
    ]),
    ...files,
  });
}
