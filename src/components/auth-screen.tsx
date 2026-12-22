'use client';

import { useEffect, useRef, useState } from 'react';
import { isConnectionError } from '@/lib/access';
import { createClient } from '@/lib/supabase/client';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { Label } from './ui/label';

type Step = 'email' | 'code' | 'password' | 'done';

const headings: Record<Step, string> = {
  email: 'Anmelden',
  password: 'Anmelden',
  code: 'Code eingeben',
  done: 'Angemeldet',
};
const rejections = {
  request: 'Der Code konnte nicht angefordert werden. Prüf die E-Mail-Adresse und versuch es noch einmal.',
  code: 'Der Code konnte nicht geprüft werden. Versuch es noch einmal.',
  password: 'Anmeldung nicht möglich. Prüf E-Mail-Adresse und Passwort und versuch es noch einmal.',
};

export function AuthScreen({ notice }: { notice?: string }) {
  const [step, setStep] = useState<Step>('email');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [otp, setOtp] = useState('');
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const emailInput = useRef<HTMLInputElement>(null);
  const stepInput = useRef<HTMLInputElement>(null);
  const busy = useRef(false);
  const started = useRef(false);
  const supabase = createClient();

  // Disabling the fieldset drops focus, so put it back after each step or attempt.
  useEffect(() => {
    if (loading || !started.current) return;
    ((email && stepInput.current) || emailInput.current)?.focus();
  // eslint-disable-next-line react-hooks/exhaustive-deps -- typing must not move focus
  }, [step, loading]);

  const go = (next: Step) => {
    started.current = true;
    setStep(next);
    setOtp('');
    setMessage('');
    setError('');
  };

  const attempt = async (kind: keyof typeof rejections) => {
    if (busy.current) return;
    busy.current = true;
    started.current = true;
    setLoading(true);
    setMessage('');
    setError('');
    try {
      const { error: authError } = kind === 'password'
        ? await supabase.auth.signInWithPassword({ email, password })
        : kind === 'code'
          ? await supabase.auth.verifyOtp({ email, token: otp.trim(), type: 'email' })
          : await supabase.auth.signInWithOtp({ email, options: { emailRedirectTo: window.location.origin } });
      if (isConnectionError(authError)) throw authError;
      if (authError) {
        setError(authError.code === 'over_email_send_rate_limit' || authError.status === 429
          ? 'Zu viele Versuche. Warte einen Moment und versuch es noch einmal.'
          : authError.code === 'otp_expired'
            ? 'Der Code stimmt nicht oder ist abgelaufen. Prüf ihn oder fordere einen neuen an.'
            : rejections[kind]);
      } else if (kind === 'request') {
        if (step === 'code') setMessage('Neuer Code ist unterwegs.');
        setOtp('');
        setStep('code');
      } else {
        // AccountBoundary owns the session transition and full server reload.
        setStep('done');
      }
    } catch {
      setError('Keine Verbindung. Deine Eingaben bleiben erhalten, versuch es noch einmal.');
    } finally {
      busy.current = false;
      setLoading(false);
    }
  };

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    if (step !== 'done') attempt(step === 'email' ? 'request' : step);
  };
  const description = error ? 'auth-error' : undefined;

  return (
    <main className="auth-screen">
      <div className="auth-panel">
        {/* eslint-disable-next-line @next/next/no-img-element -- a tiny SVG has nothing to optimize */}
        <img src="/icon.svg" alt="Parity" width={64} height={64} />
        <div className="auth-body">
          <h1>{headings[step]}</h1>
          {step === 'done' ? <p className="text-muted-foreground" role="status">Deine Zähler werden geladen …</p> : (
            <form onSubmit={submit} aria-busy={loading}>
              <fieldset disabled={loading}>
                {notice && step !== 'code' && <p className="text-muted-foreground">{notice}</p>}
                {step === 'code' ? <>
                  <p id="code-hint" className="text-muted-foreground">Er ist unterwegs an {email}.</p>
                  <div className="form-field">
                    <Label htmlFor="email-code">Code aus der E-Mail</Label>
                    <Input ref={stepInput} id="email-code" type="text" inputMode="numeric" autoComplete="one-time-code" value={otp} onChange={event => setOtp(event.target.value)} required aria-invalid={!!error} aria-describedby={description ?? 'code-hint'} />
                  </div>
                </> : <div className="form-field">
                  <Label htmlFor="login-email">E-Mail-Adresse</Label>
                  <Input ref={emailInput} id="login-email" type="email" autoComplete="email" value={email} onChange={event => setEmail(event.target.value)} required aria-describedby={description} />
                </div>}
                {step === 'password' && <div className="form-field">
                  <Label htmlFor="login-password">Passwort</Label>
                  <Input ref={stepInput} id="login-password" type="password" autoComplete="current-password" value={password} onChange={event => setPassword(event.target.value)} required aria-describedby={description} />
                </div>}
                {error && <p id="auth-error" className="form-error" role="alert">{error}</p>}
                <Button type="submit">{loading ? 'Bitte warten …' : step === 'email' ? 'Code anfordern' : 'Anmelden'}</Button>
                <div className="auth-alternatives">
                  {step === 'email' && <button type="button" className="text-action text-action-quiet" onClick={() => go('password')}>Mit Passwort anmelden</button>}
                  {step === 'password' && <button type="button" className="text-action text-action-quiet" onClick={() => go('email')}>Code per E-Mail anfordern</button>}
                  {step === 'code' && <>
                    <button type="button" className="text-action text-action-quiet" onClick={() => attempt('request')}>Neuen Code anfordern</button>
                    <button type="button" className="text-action text-action-quiet" onClick={() => go('email')}>Andere E-Mail-Adresse</button>
                  </>}
                </div>
              </fieldset>
              <p className="text-muted-foreground" role="status">{message}</p>
            </form>
          )}
        </div>
      </div>
    </main>
  );
}
