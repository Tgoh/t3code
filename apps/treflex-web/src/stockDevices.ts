// Every Device panel file this client loads from apps/web, under stockFiles.ts's rules: import only
// files that reach no React and no `~/` module. Only the panel's chunk may import values from here,
// or they join the first download. Listed in docs/stock-logic.md.

export { fitDeviceFrame } from "../../web/src/components/device/deviceFrameLayout";
export {
  appendDeviceEventLog,
  type DeviceAxElement,
  type DeviceEventLogEntry,
  type DeviceForegroundInfo,
  type DeviceHubTarget,
  fetchDeviceAxTree,
  subscribeDeviceEventLog,
  subscribeDeviceForeground,
} from "../../web/src/components/device/deviceHubApi";
export { deviceKeyboard, deviceModel } from "../../web/src/components/device/deviceModels";
export { bindPhoneTrackpad as phoneTrackpad } from "../../web/src/components/device/phoneTrackpad";
