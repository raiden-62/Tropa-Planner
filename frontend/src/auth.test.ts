import { afterEach, describe, expect, it, vi } from 'vitest';
import { APIError, request, setCSRF } from './utils';

afterEach(() => { vi.unstubAllGlobals(); setCSRF(''); });

describe('authenticated requests', () => {
  it('sends CSRF and same-origin cookies on writes and handles an empty logout response', async () => {
    const fetch = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
    vi.stubGlobal('fetch', fetch);
    setCSRF('session-csrf');
    await expect(request('/auth/logout', 'POST')).resolves.toBeNull();
    expect(fetch).toHaveBeenCalledWith('/api/auth/logout', expect.objectContaining({
      method: 'POST', credentials: 'same-origin', headers: { 'X-CSRF-Token': 'session-csrf' },
    }));
  });

  it('asks for reauthentication after a protected request expires', async () => {
    const dispatchEvent = vi.fn();
    vi.stubGlobal('window', { dispatchEvent });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ detail: 'expired' }), { status: 401 })));
    await expect(request('/trips')).rejects.toMatchObject({ status: 401, message: 'expired' });
    expect(dispatchEvent).toHaveBeenCalledOnce();
    expect(dispatchEvent.mock.calls[0][0].type).toBe('session-expired');
  });

  it('keeps a failed login inside the authentication form', async () => {
    const dispatchEvent = vi.fn();
    vi.stubGlobal('window', { dispatchEvent });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ detail: 'invalid' }), { status: 401 })));
    await expect(request('/auth/login', 'POST', {})).rejects.toBeInstanceOf(APIError);
    expect(dispatchEvent).not.toHaveBeenCalled();
  });

  it('preserves network failures as errors without pretending a save succeeded', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('offline')));
    await expect(request('/trips/test', 'PUT', {})).rejects.toThrow('Не удалось связаться с сервером');
  });
});
