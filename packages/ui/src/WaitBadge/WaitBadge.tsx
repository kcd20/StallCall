import styles from './WaitBadge.module.css';

export interface WaitBadgeProps {
  /** Estimated wait in minutes. Rounded, and never shown below 1. */
  minutes: number;
  /** Highlight a long wait in amber. The caller decides what counts as busy. */
  busy?: boolean;
}

export function WaitBadge({ minutes, busy = false }: WaitBadgeProps) {
  const shown = Math.max(1, Math.round(minutes));
  const className = busy ? `${styles.badge} ${styles.busy}` : styles.badge;

  return (
    <span className={className} data-busy={busy}>
      <span aria-hidden="true">~{shown} min</span>
      <span className={styles.srOnly}>
        About {shown} {shown === 1 ? 'minute' : 'minutes'}
      </span>
    </span>
  );
}
