// Stands in for a type that apps/web/src/components/files/previewFailureMessages.ts imports by
// stock's own `~/` alias, so the types in officeStock.ts resolve. No build reads it.
declare module "~/i18n/messages" {
  export type MessageResolver = (message: string) => string;
}
