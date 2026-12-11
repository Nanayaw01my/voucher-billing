import type { IncomingMessage, ServerResponse } from 'http';
import { createApp } from '../server/src/app';
import { ensureDatabase } from '../server/src/config/db';
import { bootstrapIfEmpty, resetAdminPasswordIfRequested } from '../server/src/services/bootstrap';
import { logger } from '../server/src/config/logger';

/**
 * Vercel serverless entrypoint.
 *
 * A catch-all filename is used so the function receives the original request
 * path (/api/vouchers, /api/auth/login, ...) and the Express router matches it
 * exactly as it would on a long-running server.
 *
 * The app is built once per warm instance; only the database handshake is
 * awaited per request, and that is itself cached.
 */
const app = createApp();

/**
 * First-run setup and the ADMIN_PASSWORD_RESET escape hatch, which on a
 * long-running server run at startup. A serverless function has no startup, so
 * without this an operator locked out of a Vercel deployment has no way back
 * in at all -- the in-app account page requires a password they have lost.
 *
 * Run once per warm instance, never awaited on the hot path beyond the first
 * request, and never allowed to fail a request: the API is still useful if it
 * does not finish, and the cause is logged.
 */
let firstRun: Promise<void> | undefined;
function runFirstRunSetupOnce(): Promise<void> {
  if (!firstRun) {
    firstRun = (async () => {
      const bootstrap = await bootstrapIfEmpty();
      if (bootstrap.adminCreated) logger.info('Bootstrapped an empty database');
      await resetAdminPasswordIfRequested();
    })().catch((err) => {
      // Not cached as failed: the next request should try again, because the
      // usual cause is a database that was still waking up.
      firstRun = undefined;
      logger.error('First-run setup failed', { error: (err as Error).message });
    });
  }
  return firstRun;
}

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  try {
    await ensureDatabase();
  } catch {
    // A database that is unreachable must not surface as an opaque 500.
    res.statusCode = 503;
    res.setHeader('Content-Type', 'application/json');
    res.end(
      JSON.stringify({
        error: {
          code: 'DATABASE_UNAVAILABLE',
          message:
            'The database is unreachable right now. Hotspot access is unaffected; please retry shortly.',
        },
      }),
    );
    return;
  }

  await runFirstRunSetupOnce();

  (app as unknown as (req: IncomingMessage, res: ServerResponse) => void)(req, res);
}
