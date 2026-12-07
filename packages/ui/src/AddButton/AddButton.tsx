import type { ComponentProps } from 'react';
import styles from './AddButton.module.css';

// The button only shows "+", so `label` is required: it becomes the name
// screen readers announce, e.g. "Add Chicken Rice, button".
export interface AddButtonProps extends Omit<ComponentProps<'button'>, 'children' | 'aria-label'> {
  label: string;
}

export function AddButton({ label, type = 'button', className, ...rest }: AddButtonProps) {
  const classes = className ? `${styles.add} ${className}` : styles.add;

  return (
    <button {...rest} type={type} className={classes} aria-label={label}>
      <span aria-hidden="true">+</span>
    </button>
  );
}
