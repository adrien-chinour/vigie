import { useEffect, useState } from "react";

type Place = Pick<EventTarget, "addEventListener" | "removeEventListener"> & {
  navigator: { onLine: boolean };
};
export interface Watch {
  /** Tries the server now. */
  check: () => Promise<void>;
  stop: () => void;
}

/**
 * Says when the server is out of reach because the network went, and when it is back. A browser without a network may
 * still reach a server of its own machine: only a failed attempt tells.
 */
export function watchConnection(
  changed: (lost: boolean) => void,
  place: Place,
  probe: () => Promise<unknown>,
): Watch {
  let lost = false;
  let attempt = 0;
  const check = async (): Promise<void> => {
    const mine = ++attempt;
    const failed = await probe().then(
      () => false,
      () => true,
    );
    // An older attempt says nothing any more.
    if (mine !== attempt || failed === lost) return;
    lost = failed;
    changed(lost);
  };
  // A page put to sleep hears of nothing: it looks when it is shown again.
  const look = (): void => {
    if (lost || !place.navigator.onLine) void check();
  };
  const events = ["offline", "online", "visibilitychange"];
  for (const event of events) place.addEventListener(event, look);
  look();
  return {
    check,
    stop() {
      attempt++;
      for (const event of events) place.removeEventListener(event, look);
    },
  };
}

const probe = (): Promise<unknown> =>
  fetch("/api/health", { cache: "no-store", signal: AbortSignal.timeout(5000) });

/** `retry` is there while the connection is lost. */
export function useConnection(): { retry?: () => void } {
  const [retry, setRetry] = useState<() => void>();
  useEffect(() => {
    const watch = watchConnection(
      (lost) => setRetry(() => (lost ? () => void watch.check() : undefined)),
      window,
      probe,
    );
    return watch.stop;
  }, []);
  return retry ? { retry } : {};
}
