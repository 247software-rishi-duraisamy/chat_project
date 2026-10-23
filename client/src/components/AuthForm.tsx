import { useState, type FormEvent, type InputHTMLAttributes } from 'react';
import {
  DISPLAY_NAME_MAX_LENGTH,
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  type LoginRequest,
  type RegisterRequest,
} from '@letschat/shared';
import { ApiRequestError } from '@/lib/api';

type Mode = 'login' | 'register';

interface AuthFormProps {
  onLogin(input: LoginRequest): Promise<void>;
  onRegister(input: RegisterRequest): Promise<void>;
}

const inputClass =
  'w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/30 aria-[invalid=true]:border-rose-500 dark:border-slate-700 dark:bg-slate-800';

export function AuthForm({ onLogin, onRegister }: AuthFormProps) {
  const [mode, setMode] = useState<Mode>('login');
  const [values, setValues] = useState({ displayName: '', email: '', password: '' });
  const [fields, setFields] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const isRegister = mode === 'register';

  function update(name: keyof typeof values, value: string) {
    setValues((v) => ({ ...v, [name]: value }));
    setFields((f) => ({ ...f, [name]: '' }));
  }

  function switchMode() {
    setMode(isRegister ? 'login' : 'register');
    setFields({});
    setError(null);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    setSubmitting(true);
    setFields({});
    setError(null);
    try {
      const { email, password, displayName } = values;
      if (isRegister) await onRegister({ displayName, email, password });
      else await onLogin({ email, password });
    } catch (err) {
      if (err instanceof ApiRequestError && Object.keys(err.fields).length > 0)
        setFields(err.fields);
      else setError(err instanceof Error ? err.message : 'Something went wrong');
    } finally {
      setSubmitting(false);
    }
  }

  function field(
    name: keyof typeof values,
    label: string,
    props: InputHTMLAttributes<HTMLInputElement>,
  ) {
    const message = fields[name];
    return (
      <label className="block space-y-1">
        <span className="text-sm font-medium">{label}</span>
        <input
          {...props}
          name={name}
          value={values[name]}
          onChange={(e) => update(name, e.target.value)}
          aria-invalid={message ? true : undefined}
          className={inputClass}
          required
        />
        {message && (
          <span className="block text-xs text-rose-600 dark:text-rose-400">{message}</span>
        )}
      </label>
    );
  }

  return (
    <form
      onSubmit={submit}
      noValidate
      className="w-full max-w-sm space-y-4 rounded-2xl border border-slate-200 bg-white p-8 shadow-sm dark:border-slate-800 dark:bg-slate-900"
    >
      <div className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight">
          {isRegister ? 'Create your account' : 'Welcome back'}
        </h1>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          {isRegister ? 'Sign up to start chatting.' : 'Log in to LetsChat.'}
        </p>
      </div>

      {error && (
        <p
          role="alert"
          className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700 dark:bg-rose-950 dark:text-rose-300"
        >
          {error}
        </p>
      )}

      {isRegister &&
        field('displayName', 'Display name', {
          autoComplete: 'nickname',
          maxLength: DISPLAY_NAME_MAX_LENGTH,
        })}
      {field('email', 'Email', { type: 'email', autoComplete: 'email' })}
      {field('password', 'Password', {
        type: 'password',
        autoComplete: isRegister ? 'new-password' : 'current-password',
        minLength: isRegister ? PASSWORD_MIN_LENGTH : undefined,
        maxLength: PASSWORD_MAX_LENGTH,
      })}

      <button
        type="submit"
        disabled={submitting}
        className="w-full rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-500 disabled:opacity-60"
      >
        {isRegister ? 'Sign up' : 'Log in'}
      </button>

      <p className="text-center text-sm text-slate-500 dark:text-slate-400">
        {isRegister ? 'Already have an account?' : 'New to LetsChat?'}{' '}
        <button
          type="button"
          onClick={switchMode}
          className="font-medium text-indigo-600 hover:underline dark:text-indigo-400"
        >
          {isRegister ? 'Log in' : 'Create an account'}
        </button>
      </p>
    </form>
  );
}
