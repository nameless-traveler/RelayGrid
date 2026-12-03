export interface AuthenticatedSession {
  readonly user: {
    readonly id: string;
    readonly email: string;
    readonly name: string;
  };
  readonly session: {
    readonly id: string;
    readonly expiresAt: Date;
  };
}

/**
 * What the API needs from the authentication system. The Better Auth
 * implementation lives in `better-auth.ts`; routes depend only on this, so
 * they can be tested with a fake.
 */
export interface AuthPort {
  /** Serves the sign-in endpoints (`/api/auth/*`) as a Fetch handler. */
  handle(request: Request): Promise<Response>;
  /** Resolves the session for a request's cookies, or null if there is none. */
  getSession(headers: Headers): Promise<AuthenticatedSession | null>;
}

export interface MagicLinkMessage {
  readonly email: string;
  /** Contains the one-time token. Never log it. */
  readonly url: string;
}

export type SendMagicLink = (message: MagicLinkMessage) => Promise<void>;
