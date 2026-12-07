import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { AddButton } from './AddButton.tsx';

describe('AddButton', () => {
  it('is announced by its label, not by the "+" sign', () => {
    render(<AddButton label="Add Chicken Rice" />);

    const button = screen.getByRole('button', { name: 'Add Chicken Rice' });
    expect(button).toHaveAttribute('type', 'button');
    expect(screen.getByText('+')).toHaveAttribute('aria-hidden', 'true');
  });

  it('calls onClick when clicked', async () => {
    const onClick = vi.fn();
    render(<AddButton label="Add Laksa" onClick={onClick} />);

    await userEvent.click(screen.getByRole('button', { name: 'Add Laksa' }));

    expect(onClick).toHaveBeenCalledOnce();
  });

  it('does not call onClick when disabled', async () => {
    const onClick = vi.fn();
    render(<AddButton label="Add Laksa" onClick={onClick} disabled />);

    await userEvent.click(screen.getByRole('button', { name: 'Add Laksa' }));

    expect(onClick).not.toHaveBeenCalled();
  });
});
