import { Link } from 'react-router';
import styles from './BackLink.module.css';

interface BackLinkProps {
  to: string;
  label: string; // what screen readers announce, e.g. "Back to stalls"
  icon?: '‹' | '×';
}

// The round button in the top-left corner of a screen.
export function BackLink({ to, label, icon = '‹' }: BackLinkProps) {
  return (
    <Link to={to} className={styles.back} aria-label={label}>
      <span aria-hidden="true">{icon}</span>
    </Link>
  );
}
