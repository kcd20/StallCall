import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WakeBanner } from './WakeBanner.tsx';

const URLS = ['/api/menu/wake', '/api/order/wake'];

// Each URL answers when told to: `wakeUp(url)`. Until then the request hangs,
// like a sleeping service's.
function sleepingServices() {
  const waiting = new Map<string, (res: Response) => void>();
  const fetch = vi.fn(
    (url: string) =>
      new Promise<Response>((resolve) => {
        waiting.set(url, resolve);
      }),
  );
  vi.stubGlobal('fetch', fetch);
  return {
    fetch,
    wakeUp: (url: string) => act(() => waiting.get(url)!(new Response('{}', { status: 200 }))),
  };
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('WakeBanner', () => {
  it('wakes every service at once', () => {
    const { fetch } = sleepingServices();

    render(<WakeBanner urls={URLS} />);

    expect(fetch.mock.calls.map(([url]) => url)).toEqual(URLS);
  });

  it('says nothing when the services answer straight away', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('{}', { status: 200 })),
    );

    render(<WakeBanner urls={URLS} />);
    await act(() => vi.advanceTimersByTimeAsync(5000));

    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('explains the wait while they wake, and goes away once all are up', async () => {
    const { wakeUp } = sleepingServices();
    render(<WakeBanner urls={URLS} />);

    // Not straight away: a quick answer would make a flash of banner.
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    await act(() => vi.advanceTimersByTimeAsync(1000));
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    await act(() => vi.advanceTimersByTimeAsync(500));
    expect(screen.getByRole('status')).toHaveTextContent('Waking up the kitchen…');

    await wakeUp('/api/menu/wake');
    expect(screen.getByRole('status')).toBeInTheDocument();
    await wakeUp('/api/order/wake');
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('tells the app once sleeping services are up, so it can load what it missed', async () => {
    const { wakeUp } = sleepingServices();
    const onAwake = vi.fn();
    render(<WakeBanner urls={URLS} onAwake={onAwake} />);
    await act(() => vi.advanceTimersByTimeAsync(2000));

    await wakeUp('/api/menu/wake');
    expect(onAwake).not.toHaveBeenCalled();
    await wakeUp('/api/order/wake');
    expect(onAwake).toHaveBeenCalledOnce();
  });

  it('does not bother the app when nothing was asleep', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('{}', { status: 200 })),
    );
    const onAwake = vi.fn();

    render(<WakeBanner urls={URLS} onAwake={onAwake} />);
    await act(() => vi.advanceTimersByTimeAsync(5000));

    expect(onAwake).not.toHaveBeenCalled();
  });

  it('keeps trying a service that cannot be reached yet', async () => {
    const fetch = vi
      .fn()
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValue(new Response('{}', { status: 200 }));
    vi.stubGlobal('fetch', fetch);

    render(<WakeBanner urls={['/api/menu/wake']} retryEveryMs={3000} />);
    await act(() => vi.advanceTimersByTimeAsync(3000));

    expect(fetch).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('says so when a service never answers, and can try again', async () => {
    const fetch = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'));
    vi.stubGlobal('fetch', fetch);
    render(<WakeBanner urls={['/api/menu/wake']} giveUpAfterMs={10_000} />);

    await act(() => vi.advanceTimersByTimeAsync(12_000));
    expect(screen.getByRole('status')).toHaveTextContent('Can’t reach the kitchen.');

    fetch.mockResolvedValue(new Response('{}', { status: 200 }));
    await userEvent
      .setup({ advanceTimers: vi.advanceTimersByTime })
      .click(screen.getByRole('button', { name: 'Try again' }));
    await act(() => vi.advanceTimersByTimeAsync(100));
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('does nothing without any services to wake', async () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);

    render(<WakeBanner urls={[]} />);
    await act(() => vi.advanceTimersByTimeAsync(5000));

    expect(fetch).not.toHaveBeenCalled();
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });
});
