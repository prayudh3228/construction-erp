import { AsyncLocalStorage } from 'node:async_hooks';
import { type NextFunction, type Request, type Response } from 'express';
import { type Authenticated } from '../auth/auth.service';

/**
 * Facts about the request being served, available anywhere below the controller without passing
 * them through every call: the caller's network address and browser (for the audit log) and,
 * once AuthGuard has run, who is signed in.
 */
export interface RequestContext {
  ipAddress: string | undefined;
  userAgent: string | undefined;
  auth?: Authenticated;
}

const storage = new AsyncLocalStorage<RequestContext>();

export function requestContext(): RequestContext | undefined {
  return storage.getStore();
}

/** Express middleware: every request runs inside its own context. */
export function requestContextMiddleware(req: Request, _res: Response, next: NextFunction): void {
  const ua = req.headers['user-agent'];
  storage.run(
    {
      ipAddress: req.ip?.slice(0, 64),
      userAgent: typeof ua === 'string' ? ua.slice(0, 400) : undefined,
    },
    next,
  );
}
