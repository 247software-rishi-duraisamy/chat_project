import { useAuth } from '@/auth/AuthProvider';
import { AuthForm } from '@/components/AuthForm';
import { ChatShell } from '@/components/ChatShell';

export function App() {
  const { state, login, register, logout, updateProfile, renewSession } = useAuth();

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
