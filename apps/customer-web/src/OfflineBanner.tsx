import styles from './OfflineBanner.module.css';

// Shown when a refresh fails after data has arrived: what's on screen may be
// out of date, but polling carries on and the banner goes once it succeeds.
export function OfflineBanner({ updatedAt, what }: { updatedAt: number; what: string }) {
  return (
    <div className={styles.offline} role="alert">
      <strong>Connection lost. Reconnecting…</strong>
      <span>
        Last update {formatTime(updatedAt)}. {what} safe.
      </span>
    </div>
  );
}

// e.g. "12:19 pm", in the phone's own time zone.
function formatTime(timestamp: number): string {
  return new Date(timestamp).toLocaleTimeString('en-SG', { hour: 'numeric', minute: '2-digit' });
}
