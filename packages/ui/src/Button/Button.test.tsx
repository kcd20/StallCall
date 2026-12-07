import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { Button } from './Button.tsx';

describe('Button', () => {
  it('is a primary, non-submitting button by default', () => {
    render(<Button>Add to order</Button>);

    const button = screen.getByRole('button', { name: 'Add to order' });
    expect(button).toHaveAttribute('type', 'button');
    expect(button).toHaveAttribute('data-variant', 'primary');
  });

  it.each(['secondary', 'pay'] as const)('renders the %s variant', (variant) => {
    render(<Button variant={variant}>Go</Button>);

    expect(screen.getByRole('button')).toHaveAttribute('data-variant', variant);
  });

  it('can still be a submit button when asked', () => {
    render(<Button type="submit">Place order</Button>);

    expect(screen.getByRole('button')).toHaveAttribute('type', 'submit');
  });

  it('calls onClick when clicked', async () => {
    const onClick = vi.fn();
    render(<Button onClick={onClick}>Pay</Button>);

    await userEvent.click(screen.getByRole('button'));

    expect(onClick).toHaveBeenCalledOnce();
  });

  it('does not call onClick when disabled', async () => {
    const onClick = vi.fn();
    render(
      <Button onClick={onClick} disabled>
        Pay
      </Button>,
    );

    await userEvent.click(screen.getByRole('button'));

    expect(onClick).not.toHaveBeenCalled();
  });

  it('can be reached with the keyboard', async () => {
    render(<Button>Pay</Button>);

    await userEvent.tab();

    expect(screen.getByRole('button')).toHaveFocus();
  });

  it('keeps a className passed by the caller', () => {
    render(<Button className="wide">Pay</Button>);

    expect(screen.getByRole('button')).toHaveClass('wide');
  });
});
