import type { OrderStatusChanged } from '@stallcall/shared';
import type { FastifyBaseLogger } from 'fastify';
import { ConsumerStatus } from 'rabbitmq-client';
import { describe, expect, it, vi } from 'vitest';
import { handleMessage } from './consumer.js';

const valid = {
  type: 'OrderStatusChanged',
  eventId: '3f6c1d2e-8a4b-4c5d-9e6f-7a8b9c0d1e2f',
  occurredAt: '2026-12-08T05:00:00.000Z',
  orderId: '22222222-2222-4222-8222-222222222222',
  stallId: '11111111-1111-4111-8111-111111111111',
  checkoutId: null,
  previousStatus: null,
  newStatus: 'PENDING_PAYMENT',
};

function fakeLog() {
  return { warn: vi.fn() } as unknown as FastifyBaseLogger & { warn: ReturnType<typeof vi.fn> };
}

describe('handleMessage', () => {
  it('passes a valid event on and acknowledges it', () => {
    const seen: OrderStatusChanged[] = [];
    const log = fakeLog();

    expect(handleMessage(valid, (e) => seen.push(e), log)).toBe(ConsumerStatus.ACK);
    expect(seen).toEqual([valid]);
    expect(log.warn).not.toHaveBeenCalled();
  });

  it.each([
    ['missing checkoutId', { ...valid, checkoutId: undefined }],
    ['an unknown status', { ...valid, newStatus: 'EATEN' }],
    ['not JSON', 'hello'],
  ])('drops a message with %s and logs a warning', (_, body) => {
    const onEvent = vi.fn();
    const log = fakeLog();

    expect(handleMessage(body, onEvent, log)).toBe(ConsumerStatus.DROP);
    expect(onEvent).not.toHaveBeenCalled();
    expect(log.warn).toHaveBeenCalledOnce();
  });
});
