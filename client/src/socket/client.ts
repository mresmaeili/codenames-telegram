import { io, Socket } from "socket.io-client";

interface SocketClientOptions {
  endpoint: string;
  auth?: {
    initData?: string;
    widgetData?: object;
    guestToken?: string;
    dev?: boolean;
    telegramId?: number;
  };
}

interface SocketClientStatus {
  connected: boolean;
  id: string | null;
}

interface SocketClientMessage {
  status: string;
  socketId: string;
  timestamp: string;
}
export type SocketConnectionState =
  | "connecting"
  | "connected"
  | "reconnecting"
  | "resumed";

let socketInstance: Socket | null = null;
let socketEndpoint: string | null = null;
let socketConnectionState: SocketConnectionState = "connecting";
type SocketLifecycleListener = (state: SocketConnectionState) => void;
const socketLifecycleListeners = new Set<SocketLifecycleListener>();

function notifySocketLifecycle(): void {
  if (!socketInstance) {
    return;
  }

  for (const listener of socketLifecycleListeners) {
    listener(socketConnectionState);
  }
}

export function subscribeSocketLifecycle(
  listener: SocketLifecycleListener,
): () => void {
  socketLifecycleListeners.add(listener);
  if (socketInstance) {
    listener(socketConnectionState);
  }

  return () => {
    socketLifecycleListeners.delete(listener);
  };
}

export function createSocketClient(options: SocketClientOptions): Socket {
  if (socketInstance) {
    return socketInstance;
  }

  socketEndpoint = options.endpoint;
  socketInstance = io(options.endpoint, {
    auth: options.auth,
    transports: ["websocket", "polling"],
    reconnection: true,
    reconnectionAttempts: Infinity,
    reconnectionDelay: 1000,
    reconnectionDelayMax: 5000,
    timeout: 10000,
    autoConnect: true,
  });

  socketInstance.on("connect", () => {
    socketConnectionState = "connected";
    notifySocketLifecycle();
  });

  socketInstance.on("reconnect", () => {
    socketConnectionState = "resumed";
    notifySocketLifecycle();
  });

  socketInstance.io.on("reconnect_attempt", () => {
    socketConnectionState = "reconnecting";
    notifySocketLifecycle();
  });

  socketInstance.on("disconnect", (_reason: string) => {
    socketConnectionState = "reconnecting";
    notifySocketLifecycle();
  });

  socketInstance.on("connected", (_payload: SocketClientMessage) => {
    if (socketConnectionState === "connected") {
      socketConnectionState = "resumed";
    }
    notifySocketLifecycle();
  });

  socketInstance.on("error", (_message: string) => {
    // connection lifecycle is handled by the app state
  });

  return socketInstance;
}

export function reconnectSocketClient(): Socket | null {
  if (!socketInstance) {
    return socketEndpoint
      ? createSocketClient({ endpoint: socketEndpoint })
      : null;
  }

  socketInstance.disconnect();
  socketInstance.connect();
  return socketInstance;
}

export function setSocketAuth(auth: {
  initData?: string;
  widgetData?: object;
  guestToken?: string;
  dev?: boolean;
  telegramId?: number;
}): Socket | null {
  if (!socketInstance) {
    return null;
  }

  socketInstance.auth = auth;
  socketInstance.disconnect().connect();
  return socketInstance;
}

export function getSocketClient(): Socket | null {
  return socketInstance;
}

export function getSocketClientStatus(): SocketClientStatus {
  if (!socketInstance) {
    return {
      connected: false,
      id: null,
    };
  }

  return {
    connected: socketInstance.connected,
    id: socketInstance.id ?? null,
  };
}

export function disconnectSocketClient(): void {
  if (!socketInstance) {
    return;
  }

  socketInstance.disconnect();
  socketInstance = null;
  socketConnectionState = "connecting";
}
