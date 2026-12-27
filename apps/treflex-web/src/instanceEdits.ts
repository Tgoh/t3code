import type { ProviderInstanceId } from "@t3tools/contracts";
import { useDispatch, useEntity, useProvider } from "treflex-solid";

import Environment from "./Environment";
import type { IWireSettingsPatch } from "./Infrastructure/settings";
import {
  type IInstanceEdit,
  instanceOf,
  type IProviderRow,
  type IWireInstance,
} from "./providerSettings";
import { saveProviderInstance } from "./Settings";

export type IEditInstance = (
  target: Pick<IProviderRow, "InstanceId" | "Driver">,
  edit: IInstanceEdit,
  patch?: IWireSettingsPatch,
) => Promise<boolean>;

/**
 * Saves edits one after another, since a save writes the whole instance: two at once would each
 * undo the other. Answers whether the server took the edit.
 */
export function useInstanceEdits(): IEditInstance {
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const dispatch = useDispatch();
  // What was saved last, and what it replaced: the reply can come before the config stream's echo.
  const saved = new Map<string, { Was: string; Next: IWireInstance }>();
  let queue: Promise<unknown> = Promise.resolve();

  const save: IEditInstance = async (target, edit, patch = {}) => {
    const stored = () => {
      const settings = environmentState().Replica.Config?.settings;
      return settings === undefined ? null : JSON.stringify(instanceOf(settings, target));
    };
    const was = stored();
    if (was === null) return false;
    const last = saved.get(target.InstanceId);
    saved.delete(target.InstanceId);
    const next = edit(last?.Was === was ? last.Next : (JSON.parse(was) as IWireInstance));
    const taken = await dispatch(
      saveProviderInstance,
      environment,
      { operation: "upsert", instanceId: target.InstanceId as ProviderInstanceId, instance: next },
      patch,
    );
    if (taken !== true) return false;
    if (stored() === was) saved.set(target.InstanceId, { Was: was, Next: next });
    return true;
  };

  return (target, edit, patch) => {
    const run = queue.then(() => save(target, edit, patch));
    queue = run.catch(() => undefined);
    return run;
  };
}
