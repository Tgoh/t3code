// Every file this client loads from apps/web, so an upstream rename breaks here alone. Import only
// files that reach no React and no `~/` module at run time, but for the three names tablePng.ts
// imports, which vite.config.ts and tsconfig.json each give a file without React. Listed in
// docs/stock-logic.md.

export {
  DEFAULT_CODE_FONT_STACK,
  DEFAULT_SANS_FONT_STACK,
  displayFontFamily,
  isFontFamilyAvailable,
  isMonospaceFamily,
  queryInstalledFontFamilies,
  resolveDefaultFamilyLabel,
} from "../../web/src/appearanceFonts";
export { resolveServerBackedAppStageLabel } from "../../web/src/branding.logic";
export { archiveImageUrl } from "../../web/src/components/files/archiveImageUrl";
export type {
  BinaryWorkerRequest,
  BinaryWorkerResult,
} from "../../web/src/components/files/binaryPreviewProtocol";
export { default as documentPageCss } from "../../web/src/components/files/documentPages.css?inline";
export { default as documentPageHtml } from "../../web/src/components/files/documentPages.html?raw";
export { default as broadcastCss } from "../../web/src/hooks/broadcast.css?inline";
export { epubSource, prepareEpubDocument } from "../../web/src/components/files/epubSource";
export {
  type EpubLocation,
  type EpubNarrationCue,
  type EpubPage,
  officePreviewDownloadLimit,
  type NotebookCell,
  type OfficeWorkerRequest,
  type OfficeWorkerResult,
} from "../../web/src/components/files/officePreviewProtocol";
export { isPreviewError, type PreviewFailure } from "../../web/src/components/files/previewFailure";
export type { PreviewFailureCode } from "../../web/src/components/files/previewFailureMessages";
export { previewHtml } from "../../web/src/components/files/previewHtml";
export {
  getProjectFilePickerMatches,
  groupMatchRanges,
  PROJECT_FILE_PICKER_RESULT_LIMIT,
} from "../../web/src/components/files/ProjectFilePicker.logic";
export { readBoundedDocument } from "../../web/src/components/files/readBoundedDocument";
export { isCommentSubmitShortcut } from "../../web/src/components/diffs/commentSubmitShortcut";
export {
  issueListPreferences,
  type IssueListPreferences,
  IssueListPreferencesSchema,
  readIssueListPreferences,
  writeIssueListPreferences,
} from "../../web/src/components/issue/issueListPreferences";
export {
  issueFilterAssigneeChoices,
  issueFilterLabelChoices,
  matchesIssueFilterQuery,
} from "../../web/src/components/issue/IssueListFilterPickers.logic";
export {
  pullRequestListPreferences,
  PullRequestListPreferencesSchema,
  type PullRequestListPreferences,
  type PullRequestListSort,
  readPullRequestListPreferences,
  writePullRequestListPreferences,
} from "../../web/src/components/pullRequest/pullRequestListPreferences";
export { captureAssistantMessageOpening } from "../../web/src/lib/assistantTextSelection";
export {
  isSelectionRectVisible,
  observeSelectionActions,
  resolveSelectionToolbarMaxWidth,
  resolveSelectionToolbarPosition,
} from "../../web/src/lib/selectionActions";
export { CONTEXT_CHIP_ACCENTS } from "../../web/src/lib/contextChipAccents";
export { applyThemeCss, readAppliedThemeCss } from "../../web/src/themeCss";
export { formatThreadFindCount } from "../../web/src/components/chat/threadFind";
export {
  EMPTY_FIND_SEARCH,
  findCountAt,
  type FindMatch,
  stepFindMatch,
  withActiveFindMatch,
} from "../../web/src/components/files/RenderedMarkdownFind.logic";

export {
  isUsagePriceEdit,
  USAGE_PRICE_FIELDS,
} from "../../web/src/components/usage/usagePriceForm";
export {
  isEmptyUsagePriceDraft,
  usageAliasCell,
  usagePriceCell,
  type UsagePriceDraft,
  type UsagePriceField,
  usagePriceIssueMessage,
  usagePriceTableChanges,
  usagePriceTableErrors,
} from "../../web/src/components/usage/usagePriceTable";
export type { UsagePriceTarget } from "../../web/src/components/usage/usagePriceTargets";

export { externalUrl } from "../../web/src/components/files/office/links";
export {
  columnName,
  contains,
  coverMerges,
  extendSelection,
  hiddenSpan,
  lastCell,
  selectCell,
} from "../../web/src/components/files/office/sheet-cells";
export {
  headerHeight,
  paintCells,
  type Painted,
  paintHeaders,
  paintSelection,
  shiftGrid,
} from "../../web/src/components/files/office/sheet-paint";
export type {
  SheetFrameRequest,
  SheetLayout,
  SheetMethods,
  SheetTab,
} from "../../web/src/components/files/office/sheet-protocol";
export {
  bufferedViewport,
  cachedViewport,
  retainCachedViewport,
} from "../../web/src/components/files/office/sheet-viewport";
export type {
  SlideMethods,
  SlideSummary,
} from "../../web/src/components/files/office/slide-protocol";
export {
  rasterize,
  type VectorBitmap,
  type VectorRequest,
} from "../../web/src/components/files/office/vector-pictures";
export {
  layerFont,
  lineHeight,
  type WordLink,
  type WordMethods,
  type WordPageSize,
  type WordSpan,
} from "../../web/src/components/files/office/word-protocol";
export {
  createWorkerClient,
  SupersededError,
} from "../../web/src/components/files/office/worker-rpc";
// By path, because only apps/web depends on the package.
export {
  type CellAddr,
  cellAtPoint,
  extendTo,
  normalizeRange,
  parseHyperlinkLocation,
  safeExternalHyperlink,
  type Selection,
  selectionKeyReducer,
} from "../../web/node_modules/@betteroffice/xlsx/dist/headless.js";

export { browserClientOs, type BrowserIdentity } from "../../web/src/connection/clientMetadata";
export { type EncodeCanvas, encodeCanvasOnThisThread } from "../../web/src/lib/imageCanvas";
export {
  createIncrementalHighlightedDocument,
  highlightCodeToHast,
} from "../../web/src/lib/incrementalHighlighting";
export type {
  ImageWorkerResponse,
  ImageWorkerTask,
} from "../../web/src/lib/imageCompression.worker";

export const startImageWorker = () =>
  new Worker(new URL("../../web/src/lib/imageCompression.worker.ts", import.meta.url), {
    type: "module",
  });

/** Draws a table on the page as a PNG. The drawing code loads on the first call. */
export const renderTablePng = async (table: HTMLTableElement): Promise<Blob> => {
  const stock = await import("../../web/src/components/chat/tablePng");
  return stock.renderTablePng(table);
};

/** Loaded on demand, because it brings JSZip, which would join every Office file's download. */
export const loadBinaryProtocol = () =>
  import("../../web/src/components/files/binaryPreviewProtocol");

/** Opens an archive, disk image or database with stock's limits, off the main thread. */
export const startBinaryWorker = () =>
  new Worker(new URL("../../web/src/components/files/binaryPreview.worker.ts", import.meta.url), {
    type: "module",
  });

/** Opens a document with stock's limits on untrusted files, off the main thread. */
export const startOfficeWorker = () =>
  new Worker(new URL("../../web/src/components/files/officePreview.worker.ts", import.meta.url), {
    type: "module",
  });

export const startWordWorker = () =>
  new Worker(new URL("../../web/src/components/files/office/document.worker.ts", import.meta.url), {
    type: "module",
  });

export const startSlideWorker = () =>
  new Worker(
    new URL("../../web/src/components/files/office/presentation.worker.ts", import.meta.url),
    { type: "module" },
  );

export const startSheetWorker = () =>
  new Worker(
    new URL("../../web/src/components/files/office/spreadsheet.worker.ts", import.meta.url),
    { type: "module" },
  );
