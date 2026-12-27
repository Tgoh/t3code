import type { ProviderInstanceId } from "@t3tools/contracts";
import { useDispatch, useEntity, useProvider } from "treflex-solid";

import Environment from "./Environment";
import type { IWireSettingsPatch } from "./Infrastructure/settings";
import {
  type IInstanceEdit,
  type IInstanceRemoval,
  instanceOf,
  type IProviderRow,
  type IWireInstance,
} from "./providerSettings";
import { removeProviderInstance, saveProviderInstance } from "./Settings";

export type IEditInstance = (
  target: Pick<IProviderRow, "InstanceId" | "Driver">,
  edit: IInstanceEdit,
  patch?: IWireSettingsPatch,
) => Promise<boolean>;

/**
 * Saves edits one after another, since a save writes the whole instance: two at once would each
 * undo the other, and one after a removal would bring the instance back. `edit` answers whether
 * the server took it.
 */
export function useInstanceEdits(): {
  edit: IEditInstance;
  remove: (instanceId: string, removal: IInstanceRemoval) => void;
} {
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const dispatch = useDispatch();
  // What was saved last, and what it replaced: the reply can come before the config stream's echo.
  const saved = new Map<string, { Was: string; Next: IWireInstance }>();
  let queue: Promise<unknown> = Promise.resolve();
  const inTurn = <T>(work: () => Promise<T>): Promise<T> => {
    const run = queue.then(work);
    queue = run.catch(() => undefined);
    return run;
  };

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
      target.InstanceId as ProviderInstanceId,
      next,
      patch,
    );
    if (taken !== true) return false;
    if (stored() === was) saved.set(target.InstanceId, { Was: was, Next: next });
    return true;
  };

  return {
    edit: (target, edit, patch) => inTurn(() => save(target, edit, patch)),
    remove: (instanceId, removal) =>
      void inTurn(async () => {
        saved.delete(instanceId);
        await dispatch(
          removeProviderInstance,
          environment,
          instanceId as ProviderInstanceId,
          removal,
        );
      }),
  };
}
