import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";

interface ToastContextValue {
  error(message: string, durationMs?: number): void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

interface ToastMessage {
  message: string;
}

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const timeoutRef = useRef<number | null>(null);

  const showError = useCallback(
    (message: string, durationMs = 4000) => {
      if (timeoutRef.current !== null) {
        window.clearTimeout(timeoutRef.current);
      }

      setToast({ message });
      timeoutRef.current = window.setTimeout(() => {
        setToast(null);
        timeoutRef.current = null;
      }, durationMs);
    },
    [],
  );

  useEffect(
    () => () => {
      if (timeoutRef.current !== null) {
        window.clearTimeout(timeoutRef.current);
      }
    },
    [],
  );

  const value: ToastContextValue = { error: showError };

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div
        className={`app-toast app-toast-error ${toast ? "is-visible" : ""}`}
        role="alert"
        aria-live="assertive"
        aria-hidden={!toast}
      >
        {toast?.message ?? ""}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast() {
  const ctx = useContext(ToastContext);
  if (!ctx) {
    throw new Error("useToast must be used within a ToastProvider");
  }
  return ctx;
}

export default ToastProvider;
