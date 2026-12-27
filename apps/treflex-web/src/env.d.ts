interface ImportMeta {
  readonly env: { readonly MODE: string; readonly DEV: boolean; readonly PROD: boolean };
  glob<T>(
    pattern: string,
    options: { readonly query: string; readonly import: "default"; readonly eager: true },
  ): Record<string, T>;
}

declare module "*?url" {
  const url: string;
  export default url;
}

declare module "*?raw" {
  const text: string;
  export default text;
}

declare module "*.css";

declare module "*.css?inline" {
  const css: string;
  export default css;
}

declare module "*.png" {
  const url: string;
  export default url;
}

declare module "*.mp3" {
  const url: string;
  export default url;
}

declare module "*?worker" {
  const WorkerConstructor: new () => Worker;
  export default WorkerConstructor;
}

declare module "*?worker&url" {
  const url: string;
  export default url;
}
