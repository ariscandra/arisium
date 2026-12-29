import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { APIError } from 'better-auth/api';
import { nextCookies } from 'better-auth/next-js';
import { headers } from 'next/headers';
import { NextResponse } from 'next/server';
import { getDb } from '@/db';
import * as schema from '@/db/schema';

function getAllowedOwnerEmail(): string | null {
  const raw = process.env.ALLOWED_OWNER_EMAIL?.trim().toLowerCase();
  return raw ? raw : null;
}

function createAuth() {
  return betterAuth({
    database: drizzleAdapter(getDb(), {
      provider: 'pg',
      schema,
    }),
    secret: process.env.BETTER_AUTH_SECRET,
    baseURL: process.env.BETTER_AUTH_URL || undefined,
    session: {
      cookieCache: {
        enabled: true,
        maxAge: 300,
      },
    },
    account: {
      encryptOAuthTokens: true,
    },
    socialProviders: {
      google: {
        clientId: process.env.GOOGLE_CLIENT_ID ?? '',
        clientSecret: process.env.GOOGLE_CLIENT_SECRET ?? '',
        accessType: 'offline',
        prompt: 'select_account consent',
        scope: [
          'openid',
          'email',
          'profile',
          'https://www.googleapis.com/auth/calendar.events.owned',
        ],
      },
    },
    databaseHooks: {
      user: {
        create: {
          before: async (user) => {
            const allowedEmail = getAllowedOwnerEmail();
            const candidate = user.email?.trim().toLowerCase();
            if (!allowedEmail || candidate !== allowedEmail) {
              throw new APIError('FORBIDDEN', {
                message: 'This workspace is restricted to its owner.',
              });
            }
            return { data: user };
          },
        },
      },
    },
    plugins: [nextCookies()], // Must stay last
  });
}

let _auth: ReturnType<typeof createAuth> | null = null;

/**
 * Plain lazy Better Auth accessor so `next build` succeeds without DATABASE_URL.
 *
 * Verified NB1 (`better-auth@1.7.32` `dist/api/routes/account.mjs`):
 * `getAuth().api.getAccessToken` requires a strict body of either
 * `{ accountId: string; userId?: string }` (where `accountId` is the Better Auth
 * `account.id` row primary key, NOT `providerId`) OR `{ useAccountCookie: true; userId?: string }`.
 * In Pass 4 Google Calendar sync, look up the Google row's `id` via
 * `getAuth().api.listUserAccounts({ headers })` (or `schema.account`), then call
 * `getAuth().api.getAccessToken({ body: { accountId: googleAccount.id, userId: session.user.id }, headers })`.
 * Returns `{ accessToken, accessTokenExpiresAt, scopes, idToken }`.
 */
export function getAuth() {
  if (!_auth) {
    _auth = createAuth();
  }
  return _auth;
}

export type AppSession = NonNullable<
  Awaited<ReturnType<ReturnType<typeof getAuth>['api']['getSession']>>
>;

export async function requireOwnerSession(): Promise<
  | { session: AppSession; error: null }
  | { session: null; error: NextResponse }
> {
  const session = await getAuth().api.getSession({
    headers: await headers(),
  });

  if (!session?.user?.email) {
    return {
      session: null,
      error: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }),
    };
  }

  const allowedEmail = getAllowedOwnerEmail();
  if (!allowedEmail || session.user.email.trim().toLowerCase() !== allowedEmail) {
    return {
      session: null,
      error: NextResponse.json({ error: 'Forbidden' }, { status: 403 }),
    };
  }

  return { session, error: null };
}
