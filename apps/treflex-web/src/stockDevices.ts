// Every Device panel file this client loads from apps/web, under stockFiles.ts's rules: import only
// files that reach no React and no `~/` module. Only the panel's chunk may import values from here,
// or they join the first download. Listed in docs/stock-logic.md.

export { fitDeviceFrame } from "../../web/src/components/device/deviceFrameLayout";
