// Security headers for every service, through @fastify/helmet:
//
//   app.register(helmet, SECURITY_HEADERS);
//
// Kept here so the services can't drift apart. Helmet's defaults, except:
//
// - Cross-Origin-Resource-Policy: cross-origin. The apps run on other sites
//   (Cloudflare) and load menu-service's dish photos with <img>; helmet's
//   default, same-origin, would make browsers refuse them. Who may call the
//   APIs is still decided by CORS (CORS_ORIGINS).
// - No Content-Security-Policy. CSP protects HTML pages, and the services
//   answer with JSON; helmet's default policy would also block the inline
//   scripts of the API docs page (/docs).
//
// Everything else stays on, including X-Content-Type-Options: nosniff,
// Strict-Transport-Security, X-Frame-Options and Referrer-Policy.
export const SECURITY_HEADERS = {
  crossOriginResourcePolicy: { policy: 'cross-origin' },
  contentSecurityPolicy: false,
} as const;
