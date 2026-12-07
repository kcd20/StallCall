import type { ComponentProps } from 'react';
import styles from './Button.module.css';

export type ButtonVariant = 'primary' | 'secondary' | 'pay';

// Extending the native button props means onClick, disabled, aria-* and the
// rest all work without listing them here.
export interface ButtonProps extends ComponentProps<'button'> {
  variant?: ButtonVariant;
}

export function Button({ variant = 'primary', type = 'button', className, ...rest }: ButtonProps) {
  const classes = [styles.button, styles[variant], className].filter(Boolean).join(' ');

  // type defaults to "button": a native <button> defaults to "submit", which
  // would submit any surrounding form by surprise.
  return <button {...rest} type={type} className={classes} data-variant={variant} />;
}
