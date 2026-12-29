import { APIError } from 'better-auth/api';
import { headers } from 'next/headers';
import { NextResponse } from 'next/server';
import { getAuth, requireOwnerSession } from '@/lib/auth';
import {
  GOOGLE_CALENDAR_SCOPE,
  calendarSyncRequestSchema,
  syncTaskToGoogleCalendar,
} from '@/lib/calendar/google';

export const runtime = 'nodejs';

function isReconnectAuthError(error: unknown): boolean {
  if (error instanceof APIError) {
    const code = String(error.body?.code ?? '');
    const message = String(error.body?.message ?? error.message ?? '');
    if (
      code === 'FAILED_TO_REFRESH_ACCESS_TOKEN' ||
      code === 'FAILED_TO_GET_ACCESS_TOKEN' ||
      message.includes('invalid_grant') ||
      error.status === 'UNAUTHORIZED' ||
      error.status === 'BAD_REQUEST' ||
      error.statusCode === 400 ||
      error.statusCode === 401
    ) {
      return true;
    }
  }
  if (error instanceof Error) {
    return (
      error.message.includes('invalid_grant') ||
      error.message.includes('FAILED_TO_REFRESH_ACCESS_TOKEN') ||
      error.message.includes('FAILED_TO_GET_ACCESS_TOKEN')
    );
  }
  return false;
}

export async function GET() {
  const authResult = await requireOwnerSession();
  if (authResult.error) return authResult.error;

  const { session } = authResult;
  const reqHeaders = await headers();

  try {
    const accounts = await getAuth().api.listUserAccounts({
      headers: reqHeaders,
    });
    const googleAccount = accounts.find(
      (account) => account.providerId === 'google',
    );
    const scopes = Array.isArray(googleAccount?.scopes)
      ? googleAccount.scopes
      : [];

    return NextResponse.json({
      connected: Boolean(googleAccount),
      hasCalendarScope: scopes.includes(GOOGLE_CALENDAR_SCOPE),
      email: session.user.email ?? null,
      name: session.user.name ?? null,
    });
  } catch {
    return NextResponse.json(
      {
        connected: false,
        hasCalendarScope: false,
        email: session.user.email ?? null,
        name: session.user.name ?? null,
      },
      { status: 500 },
    );
  }
}

export async function POST(request: Request) {
  const authResult = await requireOwnerSession();
  if (authResult.error) return authResult.error;

  const { session } = authResult;

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return NextResponse.json(
      { ok: false, status: 'error', error: 'Invalid JSON request body.' },
      { status: 400 },
    );
  }

  const parsed = calendarSyncRequestSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      { ok: false, status: 'error', error: 'Invalid task sync payload.' },
      { status: 400 },
    );
  }

  const reqHeaders = await headers();
  let accounts: Awaited<
    ReturnType<ReturnType<typeof getAuth>['api']['listUserAccounts']>
  >;
  try {
    accounts = await getAuth().api.listUserAccounts({ headers: reqHeaders });
  } catch {
    return NextResponse.json({
      ok: false,
      status: 'error',
      error: 'Could not read linked Google account.',
    });
  }

  const googleAccount = accounts.find(
    (account) => account.providerId === 'google',
  );
  if (!googleAccount) {
    return NextResponse.json({
      ok: false,
      status: 'reconnect_needed',
      error: 'Google account not linked.',
    });
  }

  let accessToken: string | undefined;
  try {
    const tokenResult = await getAuth().api.getAccessToken({
      body: {
        accountId: googleAccount.id,
        userId: session.user.id,
      },
      headers: reqHeaders,
    });
    accessToken = tokenResult?.accessToken;
  } catch (error) {
    if (isReconnectAuthError(error)) {
      return NextResponse.json({
        ok: false,
        status: 'reconnect_needed',
        error: 'Google Calendar session expired.',
      });
    }
    return NextResponse.json({
      ok: false,
      status: 'error',
      error: 'Could not obtain Google Calendar access.',
    });
  }

  if (!accessToken) {
    return NextResponse.json({
      ok: false,
      status: 'reconnect_needed',
      error: 'Google Calendar session expired.',
    });
  }

  const result = await syncTaskToGoogleCalendar({
    accessToken,
    action: parsed.data.action,
    task: parsed.data.task,
  });

  return NextResponse.json(result);
}
