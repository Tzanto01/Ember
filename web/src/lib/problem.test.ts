import { describe, expect, it, vi } from 'vitest';
import { unreachable } from './api-client';
import type { ProblemDetails } from './models';
import {
  ApiError,
  asApiError,
  problemToMessage,
  requiresTwoFactor,
  toApiError,
  unreachableKind,
  updateMinutes,
} from './problem';

const err = (status: number, problem: ProblemDetails | null = null, retry: number | null = null) =>
  new ApiError(status, problem, retry);

describe('problemToMessage', () => {
  describe('401', () => {
    it('treats login failures as form messages, different from a general session end', () => {
      const general = problemToMessage(err(401, { type: 'unauthenticated' }));
      const failed = problemToMessage(err(401, { detail: 'Failed' }), 'login');
      const notAllowed = problemToMessage(err(401, { detail: 'NotAllowed' }), 'login');

      expect(new Set([general.message, failed.message, notAllowed.message]).size).toBe(3);
      expect(failed.offerResend).toBe(false);
      expect(general.offerResend).toBe(false);
    });

    it('detects the second-factor step and asks for the code instead of calling the password wrong', () => {
      const twoFactor = err(401, { detail: 'RequiresTwoFactor' });
      const failed = problemToMessage(err(401, { detail: 'Failed' }), 'login').message;

      expect(requiresTwoFactor(twoFactor)).toBe(true);
      expect(requiresTwoFactor(err(401, { detail: 'Failed' }))).toBe(false);
      expect(requiresTwoFactor(err(400, { detail: 'RequiresTwoFactor' }))).toBe(false);
      expect(problemToMessage(twoFactor, 'login').message).not.toBe(failed);
      expect(problemToMessage(twoFactor, 'login').message).toMatch(/code/);
    });

    it('offers to resend the confirmation link only for an unconfirmed login', () => {
      expect(problemToMessage(err(401, { detail: 'NotAllowed' }), 'login').offerResend).toBe(true);
    });

    it('reads a failed confirmation as a form error with a resend, and a bad reset link without one, never as a session end', () => {
      const confirm = problemToMessage(err(401), 'confirm-email');
      const reset = problemToMessage(err(401), 'reset-password');
      const session = problemToMessage(err(401)).message;
      expect(confirm.offerResend).toBe(true);
      expect(reset.offerResend).toBe(false);
      expect(confirm.message).not.toBe(session);
      expect(reset.message).not.toBe(session);
    });
  });

  describe('400', () => {
    it('maps Identity codes to the password and email fields', () => {
      const result = problemToMessage(
        err(400, {
          errors: { PasswordTooShort: ['x'], InvalidEmail: ['y'], DuplicateEmail: ['z'] },
        }),
        'register',
      );
      expect(Object.keys(result.fields).sort()).toEqual(['email', 'password']);
      expect(result.fields['password']).toBeTruthy();
      expect(result.fields['email']).toBeTruthy();
    });

    it('maps an unknown Password* code to the password field using the server message', () => {
      const result = problemToMessage(
        err(400, { errors: { PasswordSomethingNew: ['Pick another one.'] } }),
      );
      expect(result.fields['password']).toBe('Pick another one.');
    });

    it('turns InvalidToken into an expired-link message without a field', () => {
      const result = problemToMessage(
        err(400, { errors: { InvalidToken: ['bad'] } }),
        'reset-password',
      );
      expect(result.fields).toEqual({});
      expect(result.message).toBe(problemToMessage(err(401), 'reset-password').message);
    });

    it('maps contract validation field names to camelCase fields with the server messages', () => {
      const result = problemToMessage(
        err(400, {
          type: 'validation',
          errors: { Name: ['Too long.', 'Needed.'], '$.TargetPerWeek': ['Bad.'] },
        }),
      );
      expect(result.fields['name']).toContain('Too long.');
      expect(result.fields['name']).toContain('Needed.');
      expect(result.fields['targetPerWeek']).toBe('Bad.');
    });

    it('falls back to the detail when there are no field errors', () => {
      expect(problemToMessage(err(400, { detail: 'Policy version is stale.' })).message).toContain(
        'Policy version is stale.',
      );
    });
  });

  it('puts the Retry-After seconds into the 429 message', () => {
    expect(problemToMessage(err(429, null, 30)).message).toContain('30');
  });

  it('switches 429 to minutes for long waits and stays generic without a header', () => {
    expect(problemToMessage(err(429, null, 600)).message).toContain('10');
    expect(problemToMessage(err(429, null, 600)).message).not.toContain('600');
    expect(problemToMessage(err(429, null, null)).message).not.toMatch(/\d/);
  });

  it('surfaces the detail of a 409 conflict and a distinct message for habit_limit', () => {
    const conflict = problemToMessage(
      err(409, { type: 'conflict', detail: 'Set a password first.' }),
    );
    const limit = problemToMessage(err(409, { type: 'habit_limit', detail: 'ignored detail' }));
    expect(conflict.message).toContain('Set a password first.');
    expect(limit.message).not.toContain('ignored detail');
    expect(limit.message).toContain('100');
  });

  it('gives 422 in_future, before_habit_start and other reasons different messages', () => {
    const messages = [
      problemToMessage(err(422, { type: 'in_future' })).message,
      problemToMessage(err(422, { type: 'before_habit_start' })).message,
      problemToMessage(err(422, { type: 'too_old' })).message,
    ];
    expect(new Set(messages).size).toBe(3);
  });

  it('distinguishes consent_required and antiforgery on 403', () => {
    const consent = problemToMessage(err(403, { type: 'consent_required' })).message;
    const forgery = problemToMessage(err(403, { type: 'antiforgery' })).message;
    const plain = problemToMessage(err(403)).message;
    expect(new Set([consent, forgery, plain]).size).toBe(3);
  });

  it('describes a network failure and a server failure differently', () => {
    expect(problemToMessage(err(0)).message).not.toBe(problemToMessage(err(500)).message);
  });
});

describe('toApiError', () => {
  it('carries status, problem body and Retry-After seconds', () => {
    const error = toApiError(
      429,
      { type: 'rate_limited', detail: 'Slow down' },
      new Headers({ 'Retry-After': '42' }),
    );
    expect(error.status).toBe(429);
    expect(error.type).toBe('rate_limited');
    expect(error.retryAfterSeconds).toBe(42);
    expect(error.handled).toBe(false);
  });

  it('ignores a non-object body and a missing Retry-After', () => {
    const error = toApiError(502, 'Bad gateway', new Headers());
    expect(error.problem).toBeNull();
    expect(error.type).toBeNull();
    expect(error.retryAfterSeconds).toBeNull();
  });

  it('reads the maintenance fallback as unreachable (status 0) by its header or its problem type, never a plain 503', () => {
    const maintenance = { type: 'maintenance', title: 'Ember is resting', status: 503 };
    const byHeader = toApiError(503, null, new Headers({ 'X-Ember-Fallback': '1' }));
    const byType = toApiError(503, maintenance, new Headers());
    const plain = toApiError(503, { type: 'unavailable', title: 'Service Unavailable', status: 503 }, new Headers());
    const network = problemToMessage(err(0)).message;

    expect(byHeader.status).toBe(0);
    expect(byType.status).toBe(0);
    expect(byHeader.maintenance).toBe(true);
    expect(byType.maintenance).toBe(true);
    expect(problemToMessage(byType).message).toBe('Ember is updating right now and will be back in a moment.');
    expect(problemToMessage(byHeader).message).toBe(problemToMessage(byType).message);
    expect(plain.status).toBe(503);
    expect(plain.maintenance).toBe(false);
    expect(problemToMessage(plain).message).not.toBe(network);
  });

  it('keeps a plain network failure and a non-fallback 503 out of the maintenance state', () => {
    const network = err(0);

    expect(network.maintenance).toBe(false);
    expect(problemToMessage(network).message).toBe(
      "The Ember server can't be reached right now. Please try again in a little while.",
    );
    expect(asApiError(new TypeError('Failed to fetch')).maintenance).toBe(false);
  });

  it('keeps Retry-After on the maintenance answer', () => {
    const error = toApiError(503, { type: 'maintenance' }, new Headers({ 'Retry-After': '7' }));

    expect(error.maintenance).toBe(true);
    expect(error.retryAfterSeconds).toBe(7);
  });
});

describe('unreachableKind', () => {
  const fallback = (body: object | null) => toApiError(503, body, new Headers({ 'X-Ember-Fallback': '1', 'Retry-After': '60' }));
  const answers = {
    updating: fallback({ type: 'maintenance', status: 503, reason: 'updating', minutes: 3 }),
    unreachable: fallback({ type: 'maintenance', status: 503, reason: 'unreachable' }),
    noReason: fallback({ type: 'maintenance', status: 503 }),
    headerOnly: fallback(null),
    network: asApiError(new TypeError('Failed to fetch')),
    origin503: toApiError(503, { type: 'unavailable', status: 503 }, new Headers()),
    origin500: toApiError(500, null, new Headers()),
  };

  it.each([
    [true, { updating: 'updating', unreachable: 'unreachable', noReason: 'updating', headerOnly: 'updating', network: 'unreachable' }],
    [false, { updating: 'offline', unreachable: 'offline', noReason: 'offline', headerOnly: 'offline', network: 'offline' }],
  ])('reads each answer while navigator.onLine is %s', (online, expected) => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(online);

    expect(Object.fromEntries(Object.entries(answers).map(([name, error]) => [name, unreachableKind(error)]))).toEqual({
      ...expected,
      origin503: null,
      origin500: null,
    });
  });

  it('keeps every fallback answer unreachable for the offline queue, whatever its reason', () => {
    for (const error of [answers.updating, answers.unreachable, answers.noReason, answers.headerOnly]) {
      expect(error.status).toBe(0);
      expect(unreachable(error)).toBe(true);
    }
    expect(unreachable(answers.origin503)).toBe(false);
  });

  it('gives each kind its own message, and only the offline one says the device may be offline', () => {
    const online = {
      updating: problemToMessage(answers.updating).message,
      unreachable: problemToMessage(answers.unreachable).message,
      network: problemToMessage(answers.network).message,
    };
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    const offline = problemToMessage(answers.updating).message;

    expect(online.updating).toBe('Ember is updating right now and will be back in a moment.');
    expect(online.unreachable).toBe("The Ember server can't be reached right now. Please try again in a little while.");
    expect(online.network).toBe(online.unreachable);
    expect(offline).toBe('You may be offline. Check your connection and try again.');
    expect(Object.values(online).some((message) => /offline|connection/i.test(message))).toBe(false);
    expect(problemToMessage(answers.origin503).message).toBe(problemToMessage(answers.origin500).message);
  });

  it('reads the minutes of an update only when the fallback sent a whole positive number', () => {
    const withMinutes = (minutes: unknown) => updateMinutes(fallback({ type: 'maintenance', reason: 'updating', minutes }));

    expect(updateMinutes(answers.updating)).toBe(3);
    expect([withMinutes(0), withMinutes(2.5), withMinutes('3'), withMinutes(null)]).toEqual([null, null, null, null]);
    expect(updateMinutes(answers.noReason)).toBeNull();
    expect(updateMinutes(err(503, { type: 'maintenance', minutes: 3 } as ProblemDetails))).toBeNull();
  });
});

describe('asApiError', () => {
  it('passes an ApiError through and reads a fetch network failure as status 0', () => {
    const original = err(404);
    expect(asApiError(original)).toBe(original);
    const network = asApiError(new TypeError('Failed to fetch'));
    expect(network.status).toBe(0);
    expect(problemToMessage(network).message).toBe(problemToMessage(err(0)).message);
  });
});
