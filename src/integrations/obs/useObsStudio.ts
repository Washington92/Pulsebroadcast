import { useSyncExternalStore } from "react";
import { ObsWebSocketClient } from "./ObsWebSocketClient";
import { ObsStudioStore } from "./ObsStudioStore";
export const obsStudioStore = new ObsStudioStore(new ObsWebSocketClient());
export function useObsStudio() {
  return useSyncExternalStore(obsStudioStore.subscribe, obsStudioStore.getSnapshot, obsStudioStore.getSnapshot);
}
