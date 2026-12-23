import { useEffect, useState } from "react";

import type { PresenceDotStatus } from "@/components/PresenceDot";
import type { SocketConnectionState } from "@/state/appReducer";

const RECONNECT_DEBOUNCE_MS = 1000;

export function useLocalPresenceStatus(
  connectionState: SocketConnectionState,
): PresenceDotStatus {
  const [status, setStatus] = useState<PresenceDotStatus>("online");
  const connected =
    connectionState === "connected" || connectionState === "resumed";

  useEffect(() => {
    if (connected) {
      setStatus("online");
      return;
    }

    const timeout = window.setTimeout(
      () => setStatus("reconnecting"),
      RECONNECT_DEBOUNCE_MS,
    );
    return () => window.clearTimeout(timeout);
  }, [connected]);

  return status;
}
