import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ProfileForm } from '@/components/ProfileForm';
import { ApiRequestError } from '@/lib/api';

describe('ProfileForm', () => {
  it('starts with the current name and saves the new name', async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    const onDone = vi.fn();
    render(<ProfileForm displayName="Alice" onSave={onSave} onDone={onDone} />);

    const input = screen.getByLabelText(/display name/i);
    expect(input).toHaveValue('Alice');
    fireEvent.change(input, { target: { value: 'Alice Smith' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    expect(onSave).toHaveBeenCalledWith('Alice Smith');
    await vi.waitFor(() => expect(onDone).toHaveBeenCalled());
  });

  it('shows the error from the server and stays open', async () => {
    const onSave = vi.fn().mockRejectedValue(
      new ApiRequestError(400, {
        error: 'Invalid input',
        fields: { displayName: 'Enter a display name' },
      }),
    );
    const onDone = vi.fn();
    render(<ProfileForm displayName="Alice" onSave={onSave} onDone={onDone} />);

    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    expect(await screen.findByText('Enter a display name')).toBeInTheDocument();
    expect(onDone).not.toHaveBeenCalled();
  });

  it('closes without a save with Cancel', () => {
    const onSave = vi.fn();
    const onDone = vi.fn();
    render(<ProfileForm displayName="Alice" onSave={onSave} onDone={onDone} />);

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onDone).toHaveBeenCalled();
    expect(onSave).not.toHaveBeenCalled();
  });
});
