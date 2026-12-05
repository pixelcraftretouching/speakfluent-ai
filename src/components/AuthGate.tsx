import React, { useEffect, useState } from 'react';
import { Link2, Lock, Mail, ShieldCheck } from 'lucide-react';
import { setAuthToken } from '../lib/api';

interface AuthGateProps {
  configured: boolean;
  usingEnv: boolean;
  emailLoginEnabled: boolean;
  emailLoginReady: boolean;
  onAuthenticated: () => void;
}

export const AuthGate: React.FC<AuthGateProps> = ({
  configured,
  usingEnv,
  emailLoginEnabled,
  emailLoginReady,
  onAuthenticated,
}) => {
  const [passcode, setPasscode] = useState('');
  const [confirmPasscode, setConfirmPasscode] = useState('');
  const [email, setEmail] = useState('');
  const [emailSent, setEmailSent] = useState(false);
  const [pendingToken, setPendingToken] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const isSetup = !configured;

  useEffect(() => {
    const params = new URLSearchParams(window.location.hash.slice(1));
    const token = params.get('email_token');
    if (!token) return;

    setPendingToken(token);
    window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}`);
  }, []);

  const readResponse = async (res: Response) => {
    const text = await res.text();
    let data: { token?: string; error?: string; message?: string };
    if (!text.trim()) {
      throw new Error('The server returned an empty response. Please refresh and try again.');
    }
    try {
      data = JSON.parse(text) as typeof data;
    } catch {
      throw new Error('The server returned an invalid response. Please refresh and try again.');
    }
    if (!res.ok) {
      throw new Error(data.error || 'Authentication failed.');
    }
    return data;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    if (passcode.trim().length < 4) {
      setError('Passcode must be at least 4 characters.');
      return;
    }

    if (isSetup && passcode !== confirmPasscode) {
      setError('Passcodes do not match.');
      return;
    }

    setLoading(true);
    try {
      const endpoint = isSetup ? '/api/auth/setup' : '/api/auth/login';
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ passcode }),
      });
      const data = await readResponse(res);
      if (!data.token) throw new Error('The server did not return a sign-in token.');
      setAuthToken(data.token);
      onAuthenticated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to authenticate.');
    } finally {
      setLoading(false);
    }
  };

  const handleEmailRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setEmailSent(false);
    setLoading(true);
    try {
      const res = await fetch('/api/auth/email/request', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email }),
      });
      await readResponse(res);
      setEmailSent(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not request a sign-in link.');
    } finally {
      setLoading(false);
    }
  };

  const handleEmailVerify = async () => {
    setError('');
    setLoading(true);
    try {
      const res = await fetch('/api/auth/email/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: pendingToken }),
      });
      const data = await readResponse(res);
      if (!data.token) throw new Error('The server did not return a sign-in token.');
      setAuthToken(data.token);
      onAuthenticated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'This sign-in link could not be verified.');
      setPendingToken('');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-slate-950 px-4 py-8">
      <div className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 sm:p-8 shadow-sm">
        <div className="flex items-center gap-3 mb-6">
          <div className="w-12 h-12 rounded-xl bg-teal-700 text-white flex items-center justify-center shrink-0">
            {emailLoginEnabled ? (
              <Mail className="w-6 h-6" />
            ) : isSetup ? (
              <ShieldCheck className="w-6 h-6" />
            ) : (
              <Lock className="w-6 h-6" />
            )}
          </div>
          <div>
            <h1 className="text-xl font-bold text-slate-900 dark:text-slate-100">
              KothaCoach
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Personal AI English Teacher · Private Workspace
            </p>
          </div>
        </div>

        <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
          {emailLoginEnabled
            ? pendingToken
              ? 'Confirm your email sign-in'
              : 'Sign in with email'
            : isSetup
              ? 'Set Your Private Passcode'
              : 'Unlock Your Learning Space'}
        </h2>
        <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
          {emailLoginEnabled
            ? !emailLoginReady
              ? 'Email sign-in is not fully configured on the server. Please contact the app owner.'
              : pendingToken
                ? 'Your one-time link is ready. Confirm below to open your learning space.'
                : 'Enter your authorized email address. We will send you a one-time sign-in link that expires in 10 minutes.'
            : isSetup
              ? 'Create a personal passcode (4+ characters) to protect your voice recordings, transcripts, and progress.'
              : usingEnv
                ? 'Enter your configured personal passcode to access your lessons and recordings.'
                : 'আপনার ব্যক্তিগত ইংরেজি অনুশীলন ও রেকর্ডিং দেখতে পাসকোড দিন।'}
        </p>

        {emailLoginEnabled ? (
          <form onSubmit={handleEmailRequest} className="mt-5 space-y-4">
            {!pendingToken && emailLoginReady && (
              <div>
                <label
                  htmlFor="email-input"
                  className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                >
                  Email address
                </label>
                <input
                  id="email-input"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.com"
                  autoComplete="email"
                  autoFocus
                  required
                  className="w-full min-h-[48px] px-4 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 text-base focus:outline-none focus:ring-2 focus:ring-teal-600"
                />
              </div>
            )}

            {emailSent && (
              <p className="text-sm text-emerald-700 dark:text-emerald-400" role="status">
                If this address is authorized, a sign-in link will arrive shortly. Check your inbox.
              </p>
            )}

            {error && (
              <p className="text-sm text-red-600 dark:text-red-400 font-medium" role="alert">
                {error}
              </p>
            )}

            {pendingToken ? (
              <button
                type="button"
                onClick={() => void handleEmailVerify()}
                disabled={loading}
                className="w-full min-h-[48px] rounded-xl bg-teal-700 hover:bg-teal-800 disabled:opacity-60 text-white font-medium text-base transition-colors inline-flex items-center justify-center gap-2"
              >
                <Link2 className="w-4 h-4" />
                {loading ? 'Verifying link...' : 'Continue to KothaCoach'}
              </button>
            ) : (
              <button
                type="submit"
                disabled={loading || !emailLoginReady}
                className="w-full min-h-[48px] rounded-xl bg-teal-700 hover:bg-teal-800 disabled:opacity-60 text-white font-medium text-base transition-colors"
              >
                {loading ? 'Sending link...' : 'Email me a sign-in link'}
              </button>
            )}
          </form>
        ) : (
          <form onSubmit={handleSubmit} className="mt-5 space-y-4">
            <div>
              <label
                htmlFor="passcode-input"
                className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5"
              >
                {isSetup ? 'New Passcode' : 'Personal Passcode'}
              </label>
              <input
                id="passcode-input"
                type="password"
                value={passcode}
                onChange={(e) => setPasscode(e.target.value)}
                placeholder="Enter passcode"
                autoFocus
                required
                className="w-full min-h-[48px] px-4 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 text-base focus:outline-none focus:ring-2 focus:ring-teal-600"
              />
            </div>

            {isSetup && (
              <div>
                <label
                  htmlFor="confirm-passcode-input"
                  className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                >
                  Confirm Passcode
                </label>
                <input
                  id="confirm-passcode-input"
                  type="password"
                  value={confirmPasscode}
                  onChange={(e) => setConfirmPasscode(e.target.value)}
                  placeholder="Re-enter passcode"
                  required
                  className="w-full min-h-[48px] px-4 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 text-base focus:outline-none focus:ring-2 focus:ring-teal-600"
                />
              </div>
            )}

            {error && (
              <p className="text-sm text-red-600 dark:text-red-400 font-medium" role="alert">
                {error}
              </p>
            )}

            <button
              type="submit"
              disabled={loading}
              className="w-full min-h-[48px] rounded-xl bg-teal-700 hover:bg-teal-800 disabled:opacity-60 text-white font-medium text-base transition-colors"
            >
              {loading ? 'Verifying...' : isSetup ? 'Create Passcode & Start' : 'Unlock KothaCoach'}
            </button>
          </form>
        )}
      </div>
    </div>
  );
};
