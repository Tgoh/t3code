// Every file this client loads from apps/web, so an upstream rename breaks here alone. Import only
// files that reach no React and no `~/` module at run time. Listed in docs/stock-logic.md.

export { default as documentPageCss } from "../../web/src/components/files/documentPages.css?inline";
export { default as documentPageHtml } from "../../web/src/components/files/documentPages.html?raw";
export {
  officePreviewDownloadLimit,
  type NotebookCell,
  type OfficeWorkerRequest,
  type OfficeWorkerResult,
} from "../../web/src/components/files/officePreviewProtocol";
export { isPreviewError, type PreviewFailure } from "../../web/src/components/files/previewFailure";
export type { PreviewFailureCode } from "../../web/src/components/files/previewFailureMessages";
export { previewHtml } from "../../web/src/components/files/previewHtml";
export { readBoundedDocument } from "../../web/src/components/files/readBoundedDocument";

/** Opens a document with stock's limits on untrusted files, off the main thread. */
export const startOfficeWorker = () =>
  new Worker(new URL("../../web/src/components/files/officePreview.worker.ts", import.meta.url), {
    type: "module",
  });
