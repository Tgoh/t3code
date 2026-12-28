// Follows DeviceMiniPlayer in apps/web/src/components/preview/ThreadPreviewMiniPlayer.tsx.
import type { DevicePlatform } from "@t3tools/contracts";
import { untrack } from "solid-js";
import { useDispatch, useEntity, useProvider } from "treflex-solid";

import type { ISize } from "./browserFloatLayout";
import type { IDetailsStage } from "./detailsStage";
import { createDeviceStream, screenAspect } from "./deviceStream";
import { DeviceStreamView } from "./DeviceStreamView";
import { showDevice } from "./DeviceTabs";
import Environment from "./Environment";
import { FloatingPlayer } from "./FloatingPlayer";
import { deviceSurfaceId, type IDeviceTarget } from "./RightPanel";
import ThreadSession from "./ThreadSession";

const SOURCE_WIDTH = 1_000;
const CORNER_RADIUS = 12;

/** Android's picture has black corners, which a matching radius cuts off. */
const cornerRadius = (platform: DevicePlatform, { width, height }: ISize): number =>
  platform === "android"
    ? Math.max(CORNER_RADIUS, Math.round(Math.min(width, height) * 0.14))
    : CORNER_RADIUS;

/** A device's live screen in a small player over the chat. */
export default function DeviceFloat(props: { target: IDeviceTarget; stage: IDetailsStage }) {
  const environmentState = useEntity(useProvider(Environment));
  const session = useProvider(ThreadSession);
  const dispatch = useDispatch();
  const devices = () => environmentState().Local.Devices.State;
  const target = untrack(() => ({ ...props.target }));
  const host = () => devices()?.hosts.find((one) => one.id === target.HostId);
  const device = () =>
    devices()?.devices.find((one) => one.hostId === target.HostId && one.id === target.DeviceId);
  const stream = createDeviceStream({
    ...target,
    ServeSimOnly: untrack(host)?.kind === "simlock",
  });
  const source = (): ISize => ({
    width: SOURCE_WIDTH,
    height: SOURCE_WIDTH / screenAspect(target.Platform, stream.state().Screen),
  });
  return (
    <FloatingPlayer
      floatId={deviceSurfaceId(target)}
      label="Floating device preview"
      stage={props.stage}
      source={source()}
      cornerRadius={(frame) => cornerRadius(target.Platform, frame)}
      onDock={() => void dispatch(showDevice, session, target)}
    >
      <DeviceStreamView
        stream={stream}
        view={null}
        platform={target.Platform}
        name={device()?.name ?? target.Name}
        description={`${host()?.label ?? "Device host"} · ${device()?.version ?? target.Platform}`}
        axTarget={null}
      />
    </FloatingPlayer>
  );
}
