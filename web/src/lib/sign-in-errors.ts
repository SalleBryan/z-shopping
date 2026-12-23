// What Cognito refuses, as words the pages have.
import { AccountError } from '@/lib/account';

const ERRORS: Record<string, string> = {
  NotAuthorizedException: 'auth.error.credentials',
  UserNotFoundException: 'auth.error.credentials',
  UsernameExistsException: 'auth.error.exists',
  CodeMismatchException: 'auth.error.code',
  EnableSoftwareTokenMFAException: 'auth.error.code',
  ExpiredCodeException: 'auth.error.expired',
  InvalidPasswordException: 'auth.error.password',
  InvalidParameterException: 'auth.error.invalid',
  LimitExceededException: 'auth.error.limit',
  TooManyRequestsException: 'auth.error.limit',
  TooManyFailedAttemptsException: 'auth.error.limit',
  UserAlreadyAuthenticatedException: 'auth.error.signed-in',
};

export async function guard<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (e) {
    if (e instanceof AccountError) throw e;
    const name = (e as { name?: string }).name ?? '';
    throw new AccountError(ERRORS[name] ?? 'auth.error.generic');
  }
}
