import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { AuthForm } from '@/components/AuthForm';
import { ApiRequestError } from '@/lib/api';

function setup(overrides: Partial<Parameters<typeof AuthForm>[0]> = {}) {
  const props = {
    onLogin: vi.fn().mockResolvedValue(undefined),
    onRegister: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  };
  render(<AuthForm {...props} />);
  return props;
}

const type = (label: RegExp, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });

describe('AuthForm', () => {
  it('logs in with the email and password', async () => {
    const { onLogin } = setup();
    type(/email/i, 'alice@example.com');
    type(/password/i, 'secret-pw');
    fireEvent.click(screen.getByRole('button', { name: 'Log in' }));

    expect(onLogin).toHaveBeenCalledWith({ email: 'alice@example.com', password: 'secret-pw' });
    expect(screen.queryByLabelText(/display name/i)).not.toBeInTheDocument();
  });

  it('switches to sign-up and sends the display name', async () => {
    const { onRegister } = setup();
    fireEvent.click(screen.getByRole('button', { name: /create an account/i }));
    type(/display name/i, 'Alice');
    type(/email/i, 'alice@example.com');
    type(/password/i, 'secret-pw');
    fireEvent.click(screen.getByRole('button', { name: 'Sign up' }));

    expect(onRegister).toHaveBeenCalledWith({
      displayName: 'Alice',
      email: 'alice@example.com',
      password: 'secret-pw',
    });
  });

  it('shows the server message for a field', async () => {
    setup({
      onRegister: vi.fn().mockRejectedValue(
        new ApiRequestError(409, {
          error: 'Email is already registered',
          fields: { email: 'Email is already registered' },
        }),
      ),
    });
    fireEvent.click(screen.getByRole('button', { name: /create an account/i }));
    type(/display name/i, 'Alice');
    type(/email/i, 'alice@example.com');
    type(/password/i, 'secret-pw');
    fireEvent.click(screen.getByRole('button', { name: 'Sign up' }));

    expect(await screen.findByText('Email is already registered')).toBeInTheDocument();
    expect(screen.getByLabelText(/email/i)).toHaveAttribute('aria-invalid', 'true');
  });

  it('shows a general message for a failed log-in', async () => {
    setup({
      onLogin: vi
        .fn()
        .mockRejectedValue(new ApiRequestError(401, { error: 'Invalid email or password' })),
    });
    type(/email/i, 'alice@example.com');
    type(/password/i, 'wrong-pw');
    fireEvent.click(screen.getByRole('button', { name: 'Log in' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Invalid email or password');
  });
});
