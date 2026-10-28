import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ConversationSummary, MemberRole } from '@letschat/shared';
import { GroupInfo } from '@/components/GroupInfo';
import { chatApi } from '@/lib/chatApi';

vi.mock('@/lib/chatApi', () => ({
  chatApi: {
    searchUsers: vi.fn(),
    renameGroup: vi.fn(),
    addMembers: vi.fn(),
    removeMember: vi.fn(),
    setRole: vi.fn(),
  },
}));

const member = (id: string, displayName: string, role: MemberRole) => ({
  id,
  displayName,
  role,
  lastReadId: null,
});

/** Alice is the owner, Bob is an admin, Carol is a member. */
const group: ConversationSummary = {
  id: 'g1',
  type: 'group',
  name: 'Team',
  members: [
    member('alice', 'Alice', 'owner'),
    member('bob', 'Bob', 'admin'),
    member('carol', 'Carol', 'member'),
  ],
  lastMessage: null,
  lastActivityAt: '',
  createdAt: '',
  unreadCount: 0,
};

function setup(myUserId: string) {
  const onChanged = vi.fn();
  const onLeft = vi.fn();
  render(
    <GroupInfo
      conversation={group}
      myUserId={myUserId}
      presence={{}}
      onClose={vi.fn()}
      onChanged={onChanged}
      onLeft={onLeft}
    />,
  );
  return { onChanged, onLeft };
}

const button = (name: string) => screen.queryByRole('button', { name });

describe('GroupInfo', () => {
  beforeEach(() => vi.clearAllMocks());

  it('lists the members with their roles', () => {
    setup('carol');
    const list = screen.getByRole('list', { name: 'Members' });
    expect(list).toHaveTextContent(/Alice.*owner/);
    expect(list).toHaveTextContent(/Bob.*admin/);
    expect(list).toHaveTextContent(/Carol \(you\)/);
  });

  it('gives the owner all actions for other members, but none for the owner', () => {
    setup('alice');
    expect(button('Rename')).not.toBeNull();
    expect(screen.getByLabelText('Add people')).toBeInTheDocument();
    expect(button('Make Carol an admin')).not.toBeNull();
    expect(button('Remove Bob as admin')).not.toBeNull();
    expect(button('Remove Carol')).not.toBeNull();
    expect(button('Remove Alice')).toBeNull();
  });

  it('lets an admin remove normal members only, and not change roles', () => {
    setup('bob');
    expect(button('Remove Carol')).not.toBeNull();
    expect(button('Remove Alice')).toBeNull();
    expect(button('Make Carol an admin')).toBeNull();
  });

  it('gives a normal member no actions except leave', () => {
    setup('carol');
    expect(button('Rename')).toBeNull();
    expect(screen.queryByLabelText('Add people')).toBeNull();
    expect(button('Remove Bob')).toBeNull();
    expect(button('Leave group')).not.toBeNull();
  });

  it('removes a member and reports the changed group', async () => {
    const changed = { ...group, members: group.members.slice(0, 2) };
    vi.mocked(chatApi.removeMember).mockResolvedValue({ conversation: changed });
    const { onChanged } = setup('alice');

    fireEvent.click(button('Remove Carol')!);
    await vi.waitFor(() => expect(onChanged).toHaveBeenCalledWith(changed));
    expect(chatApi.removeMember).toHaveBeenCalledWith('g1', 'carol');
  });

  it('asks for a confirmation before it leaves the group', async () => {
    vi.mocked(chatApi.removeMember).mockResolvedValue(undefined);
    const { onLeft } = setup('carol');

    fireEvent.click(button('Leave group')!);
    expect(chatApi.removeMember).not.toHaveBeenCalled();
    fireEvent.click(button('Yes, leave')!);

    await vi.waitFor(() => expect(onLeft).toHaveBeenCalled());
    expect(chatApi.removeMember).toHaveBeenCalledWith('g1', 'carol');
  });

  it('renames the group', async () => {
    vi.mocked(chatApi.renameGroup).mockResolvedValue({ conversation: { ...group, name: 'Crew' } });
    const { onChanged } = setup('alice');

    fireEvent.click(button('Rename')!);
    fireEvent.change(screen.getByLabelText('Group name'), { target: { value: 'Crew' } });
    fireEvent.click(button('Save')!);

    await vi.waitFor(() => expect(onChanged).toHaveBeenCalled());
    expect(chatApi.renameGroup).toHaveBeenCalledWith('g1', 'Crew');
  });
});
