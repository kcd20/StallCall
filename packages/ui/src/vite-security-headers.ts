import type { Plugin } from 'vite';

// Security headers for the apps, which Cloudflare serves as static files. On
// `vite build` this writes dist/_headers, the file Cloudflare reads to add
// headers to every response.
//
// The Content-Security-Policy is built from the same VITE_*_API_URL settings
// the code calls, so changing an address can't leave the policy behind. An
// unset or relative address (/api/menu) is the app's own origin: 'self'.
//
// Not used by `vite dev`: its hot reloading needs inline scripts.

// The settings that hold the services' addresses (see each app's api.ts).
const API_URL_SETTINGS = [
  'VITE_MENU_API_URL',
  'VITE_ORDER_API_URL',
  'VITE_PAYMENT_API_URL',
  'VITE_LIVE_API_URL',
];

// The origins (scheme, host and port) of the services the app calls, from
// its build settings, without duplicates. Relative or unset ones are left
// out: they are the app's own origin.
export function apiOrigins(env: Record<string, string | undefined>): string[] {
  const origins = new Set<string>();
  for (const setting of API_URL_SETTINGS) {
    const url = env[setting];
    if (!url || url.startsWith('/')) continue;
    origins.add(new URL(url).origin);
  }
  return [...origins];
}

export function contentSecurityPolicy(origins: readonly string[]): string {
  const list = (some: readonly string[]) => some.map((origin) => ` ${origin}`).join('');
  const services = list(origins);
  const insecure = list(origins.filter((origin) => !origin.startsWith('https:')));
  return [
    // Anything not listed below: only from the app itself.
    "default-src 'self'",
    // No inline or injected scripts or <style>: only the built files.
    "script-src 'self'",
    "style-src 'self'",
    // Dish photos: from menu-service, or any https address an admin gave.
    // Images can't run code, so any https source is fine. (A service on plain
    // http, in a local build, is named too.)
    `img-src 'self'${insecure} https:`,
    // REST calls and the live-update stream (EventSource).
    `connect-src 'self'${services}`,
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    // No other site may show the app in a frame, so nobody can trick a stall
    // into pressing Cancel (and refunding an order) on a page that hides it.
    "frame-ancestors 'none'",
  ].join('; ');
}

// The whole _headers file: every path gets these headers.
export function headersFile(env: Record<string, string | undefined>): string {
  return [
    '/*',
    `  Content-Security-Policy: ${contentSecurityPolicy(apiOrigins(env))}`,
    // For browsers too old for frame-ancestors.
    '  X-Frame-Options: DENY',
    '  X-Content-Type-Options: nosniff',
    '  Referrer-Policy: strict-origin-when-cross-origin',
    '  Strict-Transport-Security: max-age=31536000',
    // The apps use none of these.
    '  Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=()',
    '',
  ].join('\n');
}

export function securityHeaders(): Plugin {
  let env: Record<string, string | undefined> = {};
  return {
    name: 'stallcall-security-headers',
    apply: 'build',
    configResolved(config) {
      env = config.env;
    },
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: '_headers', source: headersFile(env) });
    },
  };
}
