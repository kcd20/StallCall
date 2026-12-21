import { describe, expect, it } from 'vitest';
import { apiOrigins, contentSecurityPolicy, headersFile } from './vite-security-headers.ts';

const deployed = {
  VITE_MENU_API_URL: 'https://stallcall-menu.onrender.com',
  VITE_ORDER_API_URL: 'https://stallcall-order.onrender.com/',
  VITE_PAYMENT_API_URL: 'https://stallcall-payment.onrender.com',
  VITE_LIVE_API_URL: 'https://stallcall-notification.onrender.com',
};

// One directive of a policy, such as "connect-src 'self' https://…".
const directive = (policy: string, name: string) =>
  policy.split('; ').find((part) => part.startsWith(`${name} `));

describe('apiOrigins', () => {
  it("keeps each service's origin, without paths or duplicates", () => {
    expect(
      apiOrigins({
        ...deployed,
        VITE_PAYMENT_API_URL: 'https://stallcall-menu.onrender.com/payments',
      }),
    ).toEqual([
      'https://stallcall-menu.onrender.com',
      'https://stallcall-order.onrender.com',
      'https://stallcall-notification.onrender.com',
    ]);
  });

  it("leaves out unset and relative addresses: they're the app's own origin", () => {
    expect(apiOrigins({ VITE_MENU_API_URL: '/api/menu' })).toEqual([]);
    expect(apiOrigins({})).toEqual([]);
  });
});

describe('contentSecurityPolicy', () => {
  const policy = contentSecurityPolicy(apiOrigins(deployed));

  it('lets the app call every service, including the live-update stream', () => {
    expect(directive(policy, 'connect-src')).toBe(
      "connect-src 'self' https://stallcall-menu.onrender.com https://stallcall-order.onrender.com " +
        'https://stallcall-payment.onrender.com https://stallcall-notification.onrender.com',
    );
  });

  it('shows photos from menu-service or any https address', () => {
    expect(directive(policy, 'img-src')).toBe("img-src 'self' https:");
  });

  it('names a plain-http service for photos too, in a local build', () => {
    const local = contentSecurityPolicy(['http://localhost:4001']);
    expect(directive(local, 'img-src')).toBe("img-src 'self' http://localhost:4001 https:");
  });

  it('allows only the built scripts and styles, and no framing', () => {
    expect(directive(policy, 'script-src')).toBe("script-src 'self'");
    expect(directive(policy, 'style-src')).toBe("style-src 'self'");
    expect(directive(policy, 'frame-ancestors')).toBe("frame-ancestors 'none'");
    expect(policy).not.toContain('unsafe');
  });

  it('is just the app itself when everything goes through its own origin', () => {
    expect(directive(contentSecurityPolicy([]), 'connect-src')).toBe("connect-src 'self'");
  });
});

describe('headersFile', () => {
  it('puts the headers on every path, in the format Cloudflare reads', () => {
    const lines = headersFile(deployed).trimEnd().split('\n');

    expect(lines[0]).toBe('/*');
    expect(lines.slice(1).every((line) => /^ {2}[A-Za-z-]+: \S/.test(line))).toBe(true);
    expect(lines).toContain('  X-Frame-Options: DENY');
    expect(lines).toContain('  X-Content-Type-Options: nosniff');
  });
});
