import { useEffect, useRef, useState } from 'react';

// What notification-service sends when a watched order changes. Only a nudge:
// fetch the order(s) again for the details.
export interface OrderChange {
  orderId: string;
  stallId: string;
  checkoutId: string | null;
  status: string;
}

// Listens to a Server-Sent Events stream from notification-service. (The stall
// dashboard has the same hook; keep the two in step.)
// - Calls `onChange` for every order-changed message.
// - Calls `onReconnect` when the stream comes back after dropping, since
//   changes made while it was down were missed.
// Returns whether the stream is connected right now. The browser's
// EventSource reconnects by itself, so this only opens and closes it.
// Pass `null` as the url to stay disconnected (e.g. nothing left to watch).
export function useLiveStream(
  url: string | null,
  { onChange, onReconnect }: { onChange: (change: OrderChange) => void; onReconnect: () => void },
): boolean {
  const [connected, setConnected] = useState(false);

  // The latest callbacks, so a re-render doesn't reopen the stream.
  const handlers = useRef({ onChange, onReconnect });
  useEffect(() => {
    handlers.current = { onChange, onReconnect };
  });

  useEffect(() => {
    if (url === null) return;
    const source = new EventSource(url);
    let hasOpened = false;

    source.onopen = () => {
      setConnected(true);
      if (hasOpened) handlers.current.onReconnect();
      hasOpened = true;
    };
    // Fires when the stream drops; the browser then retries on its own.
    source.onerror = () => setConnected(false);
    source.addEventListener('order-changed', (event) => {
      handlers.current.onChange(JSON.parse((event as MessageEvent<string>).data) as OrderChange);
    });

    return () => {
      source.close();
      setConnected(false);
    };
  }, [url]);

  return connected;
}
