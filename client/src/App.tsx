import { useAuth } from '@/auth/AuthProvider';
import { AuthForm } from '@/components/AuthForm';
import { ChatShell } from '@/components/ChatShell';

export function App() {
  const { state, login, register, logout, updateProfile, renewSession, retry } = useAuth();

  return (
    <div className="h-full bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      {state.status === 'loading' && (
        <div
          className="flex h-full items-center justify-center text-sm text-slate-400"
          role="status"
        >
          Loading…
        </div>
      )}
      {state.status === 'offline' && (
        <div className="flex h-full flex-col items-center justify-center gap-3 p-4 text-center">
          <p role="alert" className="text-sm text-slate-600 dark:text-slate-300">
            Cannot reach the server. Check your connection, or wait until the server is back.
          </p>
          <button
            type="button"
            onClick={() => void retry()}
            className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-500"
          >
            Try again
          </button>
        </div>
      )}
      {state.status === 'guest' && (
        <div className="flex h-full items-center justify-center p-4">
          <AuthForm onLogin={login} onRegister={register} />
        </div>
      )}
      {state.status === 'authenticated' && (
        <ChatShell
          user={state.user}
          onLogout={() => void logout()}
          onUpdateProfile={updateProfile}
          renewSession={renewSession}
        />
      )}
    </div>
  );
}
