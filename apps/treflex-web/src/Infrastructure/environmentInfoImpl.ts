import * as Effect from "effect/Effect";
import { implementation } from "treflex";

import { fileAttachmentLimit, uploadRoute } from "../attachmentIntake";
import { loadDescriptor } from "./connection";
import { environmentInfo } from "./environmentInfo";
import { readSession } from "./sessionGrant";

const RETRY_MS = 1_000;

async function readInfo() {
  const [{ Session, BootstrapMethods }, descriptor] = await Promise.all([
    readSession(),
    Effect.runPromise(loadDescriptor),
  ]);
  return {
    Authenticated: Session.authenticated,
    BootstrapMethods,
    EnvironmentId: descriptor.environmentId,
    Label: descriptor.label,
    FileAttachmentLimit: fileAttachmentLimit(descriptor.capabilities, `${location.origin}/`),
    UploadRoute: uploadRoute(descriptor.capabilities, `${location.origin}/`),
    Hostname: location.hostname,
    Session,
  };
}

export const environmentInfoImpl = implementation(environmentInfo, async () => {
  for (;;) {
    try {
      return await readInfo();
    } catch {
      await Effect.runPromise(Effect.sleep(RETRY_MS));
    }
  }
});
