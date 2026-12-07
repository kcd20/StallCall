import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { WaitBadge } from './WaitBadge.tsx';

describe('WaitBadge', () => {
  it('shows the rounded wait', () => {
    render(<WaitBadge minutes={7.6} />);

    expect(screen.getByText('~8 min')).toBeInTheDocument();
  });

  it('never shows less than 1 minute', () => {
    render(<WaitBadge minutes={0} />);

    expect(screen.getByText('~1 min')).toBeInTheDocument();
    expect(screen.getByText('About 1 minute')).toBeInTheDocument();
  });

  it('gives screen readers a spoken version and hides the short one', () => {
    render(<WaitBadge minutes={15} />);

    expect(screen.getByText('About 15 minutes')).toBeInTheDocument();
    expect(screen.getByText('~15 min')).toHaveAttribute('aria-hidden', 'true');
  });

  it('is neutral by default and amber when busy', () => {
    const { container, rerender } = render(<WaitBadge minutes={8} />);
    expect(container.firstChild).toHaveAttribute('data-busy', 'false');

    rerender(<WaitBadge minutes={15} busy />);
    expect(container.firstChild).toHaveAttribute('data-busy', 'true');
  });
});
