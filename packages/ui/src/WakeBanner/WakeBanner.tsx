import { useEffect, useRef, useState } from 'react';
import styles from './WakeBanner.module.css';

export interface WakeBannerProps {
  /**
   * Every service's wake-up check, asked all at once, e.g. ".../wake". Not
   * ".../health" on Render: EasyPrivacy (uBlock Origin and other blockers)
   * blocks every onrender.com/health request.
   */
  urls: readonly string[];
  /** Quick answers mean nothing was asleep: say nothing for this long. */
  showAfterMs?: number;
  /** Then tell the customer something is wrong. */
  giveUpAfterMs?: number;
  /** Pause between tries while a service can't be reached at all. */
  retryEveryMs?: number;
  /**
   * Called once every service is up after a wait (not when they answered
   * straight away), so the app can load what it couldn't while they slept.
   */
  onAwake?: () => void;
}

type State = 'checking' | 'waking' | 'awake' | 'failed';

// On free hosting the services sleep when nobody is using them and take up to
// a minute to wake. When an app opens, this wakes them all at once (rather
// than one after another as each screen needs them), and says what's going on
// if it takes more than a moment.
export function WakeBanner({
  urls: wakeUrls,
  showAfterMs = 1500,
  giveUpAfterMs = 90_000,
  retryEveryMs = 3000,
  onAwake,
}: WakeBannerProps) {
  const [state, setState] = useState<State>('checking');
  // Kept in a ref, so a new callback each render doesn't restart the checks.
  const onAwakeRef = useRef(onAwake);
  useEffect(() => {
    onAwakeRef.current = onAwake;
  }, [onAwake]);
  const [attempt, setAttempt] = useState(0);
  const urls = wakeUrls.join('\n');

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const deadline = Date.now() + giveUpAfterMs;

    // Asks one service until it answers OK, or the deadline passes.
    async function wake(url: string): Promise<boolean> {
      while (!signal.aborted && Date.now() < deadline) {
        try {
          // A sleeping service holds the request until it's up.
          const res = await fetch(url, { signal, cache: 'no-store' });
          if (res.ok) return true;
        } catch {
          // Not reachable yet (or this check was cancelled).
        }
        await new Promise((resolve) => setTimeout(resolve, retryEveryMs));
      }
      return false;
    }

    // Whether anything was slow enough to be asleep.
    let waited = false;
    const slow = setTimeout(() => {
      waited = true;
      setState((s) => (s === 'checking' ? 'waking' : s));
    }, showAfterMs);
    void Promise.all(urls.split('\n').filter(Boolean).map(wake)).then((answers) => {
      if (signal.aborted) return;
      clearTimeout(slow);
      const awake = answers.every(Boolean);
      setState(awake ? 'awake' : 'failed');
      if (awake && waited) onAwakeRef.current?.();
    });
    return () => {
      controller.abort();
      clearTimeout(slow);
    };
  }, [urls, attempt, showAfterMs, giveUpAfterMs, retryEveryMs]);

  if (state === 'checking' || state === 'awake') return null;

  return (
    <div className={styles.banner} role="status" data-state={state}>
      {state === 'waking' ? (
        <>
          <span className={styles.spinner} aria-hidden="true" />
          <span>
            <b>Waking up the kitchen…</b> The servers sleep when nobody’s ordering. This takes up to
            a minute.
          </span>
        </>
      ) : (
        <>
          <span>
            <b>Can’t reach the kitchen.</b> Check your connection.
          </span>
          <button
            type="button"
            className={styles.retry}
            onClick={() => {
              setState('checking');
              setAttempt((n) => n + 1);
            }}
          >
            Try again
          </button>
        </>
      )}
    </div>
  );
}
