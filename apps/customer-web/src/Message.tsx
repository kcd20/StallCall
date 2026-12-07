import type { ReactNode } from 'react';
import styles from './Message.module.css';

interface MessageProps {
  title: string;
  children?: ReactNode; // a line of explanation, then an optional action
  alert?: boolean; // announce it straight away to screen readers (errors)
}

// A centred heading and a short explanation, for error and empty states.
export function Message({ title, children, alert = false }: MessageProps) {
  return (
    <div className={styles.message} role={alert ? 'alert' : undefined}>
      <h1>{title}</h1>
      {children}
    </div>
  );
}
