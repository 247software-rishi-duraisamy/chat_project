import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NewGroup } from '@/components/NewGroup';
import { ApiRequestError } from '@/lib/api';
import { chatApi } from '@/lib/chatApi';

vi.mock('@/lib/chatApi', () => ({ chatApi: { searchUsers: vi.fn() } }));

function setup(onCreate = vi.fn().mockResolvedValue(undefined)) {
  const onCancel = vi.fn();
  render(<NewGroup onCreate={onCreate} onCancel={onCancel} />);
  return { onCreate, onCancel };
}

async function pick(name: string) {
  fireEvent.change(screen.getByLabelText('Add people'), { target: { value: name.slice(0, 3) } });
  fireEvent.click(await screen.findByRole('button', { name }));
}

describe('NewGroup', () => {
  beforeEach(() => {
    vi.mocked(chatApi.searchUsers).mockResolvedValue({
      users: [
        { id: 'bob', displayName: 'Bob' },
        { id: 'bea', displayName: 'Bea' },
      ],
    });
  });

  it('creates a group with a name and the picked people', async () => {
    const { onCreate } = setup();
    const create = screen.getByRole('button', { name: 'Create group' });
    expect(create).toBeDisabled();

    fireEvent.change(screen.getByLabelText('Group name'), { target: { value: 'Team' } });
    await pick('Bob');
    await pick('Bea');
    expect(create).toBeEnabled();

    fireEvent.click(create);
    expect(onCreate).toHaveBeenCalledWith('Team', ['bob', 'bea']);
  });

  it('removes a picked person and does not offer a person twice', async () => {
    setup();
    await pick('Bob');
    fireEvent.change(screen.getByLabelText('Add people'), { target: { value: 'Be' } });
    await screen.findByRole('button', { name: 'Bea' });
    expect(screen.queryByRole('button', { name: 'Bob' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Remove Bob' }));
    expect(screen.queryByRole('button', { name: 'Remove Bob' })).toBeNull();
  });

  it('shows the error from the server', async () => {
    setup(vi.fn().mockRejectedValue(new ApiRequestError(400, { error: 'Unknown user' })));
    fireEvent.change(screen.getByLabelText('Group name'), { target: { value: 'Team' } });
    await pick('Bob');
    fireEvent.click(screen.getByRole('button', { name: 'Create group' }));

    expect(await screen.findByText('Unknown user')).toBeInTheDocument();
  });
});
