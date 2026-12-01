import { useEffect, useState } from 'react';
import { Mountain } from 'lucide-react';
import type { AccountSession } from './types';
import { APIError, request, setCSRF } from './utils';
import { Modal } from './Editors';

export function AuthForm({ authenticated, email: fixedEmail }: { authenticated: (session: AccountSession) => void; email?: string }) {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [name, setName] = useState('');
  const [email, setEmail] = useState(fixedEmail || '');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  return <form onSubmit={async e => {
    e.preventDefault(); if (busy) return; setBusy(true); setError('');
    try {
      const result = await request<AccountSession>(`/auth/${mode}`, 'POST', { email, password, ...(mode === 'register' ? { name } : {}) });
      setCSRF(result.csrf_token); setPassword(''); authenticated(result);
    } catch (e) { setError(e instanceof Error ? e.message : 'Не удалось войти'); }
    finally { setBusy(false); }
  }}>
    <fieldset className="form-fields" disabled={busy}>
      {mode === 'register' && <label>Имя<input autoComplete="name" required maxLength={80} value={name} onChange={e => setName(e.target.value)} /></label>}
      <label>Email<input type="email" autoComplete="username" required maxLength={254} readOnly={!!fixedEmail} value={email} onChange={e => setEmail(e.target.value)} /></label>
      <label>Пароль<input type="password" autoComplete={mode === 'register' ? 'new-password' : 'current-password'} required minLength={10} maxLength={128} value={password} onChange={e => setPassword(e.target.value)} /></label>
      {mode === 'register' && <p className="form-help">От 10 до 128 символов. Пробелы в пароле сохраняются.</p>}
      {error && <p className="inline-error" role="alert">{error}</p>}
      <button className="button primary" type="submit">{busy ? 'Подождите…' : mode === 'register' ? 'Создать аккаунт' : 'Войти'}</button>
      {!fixedEmail && <button className="button secondary" type="button" onClick={() => { setMode(mode === 'login' ? 'register' : 'login'); setError(''); }}>{mode === 'login' ? 'Зарегистрироваться' : 'У меня уже есть аккаунт'}</button>}
    </fieldset>
  </form>;
}

export function Reauthenticate({ session, restored }: { session: AccountSession; restored: (session: AccountSession) => void }) {
  return <Modal title="Войдите снова" close={() => {}}>
    <p className="modal-intro">Сессия завершена. Ваши правки сохранены на экране. Войдите в тот же аккаунт и повторите действие.</p>
    <AuthForm email={session.user.email} authenticated={restored} />
  </Modal>;
}

export default function AccountGate({ children }: { children: (session: AccountSession, signedOut: () => void) => React.ReactNode }) {
  const [session, setSession] = useState<AccountSession | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    setLoading(true); setError('');
    request<AccountSession>('/auth/me').then(result => { if (active) { setCSRF(result.csrf_token); setSession(result); } }).catch(e => {
      if (active && (!(e instanceof APIError) || e.status !== 401)) setError(e.message);
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [attempt]);
  if (session) return children(session, () => { setCSRF(''); setSession(null); });
  return <main className="auth-page"><section className="auth-card"><div className="auth-brand"><Mountain size={36} /><h1>тропа.</h1></div>
    <p className="auth-intro">Один план для всей группы</p>
    {loading ? <p className="auth-intro" role="status">Проверяем сессию…</p> : error ? <><p className="inline-error" role="alert">{error}</p><button className="button secondary" onClick={() => setAttempt(n => n + 1)}>Повторить подключение</button></> : <>
      {window.location.hash.startsWith('#invite=') && <p className="auth-intro">Войдите или зарегистрируйтесь, чтобы принять приглашение в поход.</p>}
      <AuthForm authenticated={setSession} />
    </>}
  </section></main>;
}
