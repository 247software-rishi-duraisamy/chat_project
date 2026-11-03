import type {
  CreateGroupRequest,
  ConversationListResponse,
  ConversationResponse,
  IceServersResponse,
  MessagePage,
  MessageSearchResponse,
  SetRoleRequest,
  UserSearchResponse,
} from '@letschat/shared';
import { authedRequest } from '@/lib/api';

export const chatApi = {
  searchUsers: (q: string) =>
    authedRequest<UserSearchResponse>(`/api/users/search?${new URLSearchParams({ q })}`),
  openDirect: (userId: string) =>
    authedRequest<ConversationResponse>('/api/conversations/direct', {
      method: 'POST',
      body: JSON.stringify({ userId }),
    }),
  listConversations: () => authedRequest<ConversationListResponse>('/api/conversations'),
  listMessages: (conversationId: string, page: { before?: string }) => {
    const query = page.before ? `?${new URLSearchParams({ before: page.before })}` : '';
    return authedRequest<MessagePage>(`/api/conversations/${conversationId}/messages${query}`);
  },
  /** @param before The nextCursor of the previous page of results. */
  searchMessages: (q: string, before: string | undefined) =>
    authedRequest<MessageSearchResponse>(
      `/api/messages/search?${new URLSearchParams(before ? { q, before } : { q })}`,
    ),
  iceServers: () => authedRequest<IceServersResponse>('/api/calls/ice-servers'),
  getConversation: (conversationId: string) =>
    authedRequest<ConversationResponse>(`/api/conversations/${conversationId}`),
  createGroup: (body: CreateGroupRequest) =>
    authedRequest<ConversationResponse>('/api/conversations/group', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  renameGroup: (conversationId: string, name: string) =>
    authedRequest<ConversationResponse>(`/api/conversations/${conversationId}`, {
      method: 'PATCH',
      body: JSON.stringify({ name }),
    }),
  addMembers: (conversationId: string, userIds: string[]) =>
    authedRequest<ConversationResponse>(`/api/conversations/${conversationId}/members`, {
      method: 'POST',
      body: JSON.stringify({ userIds }),
    }),
  /** Removes a member. With your own id, you leave the group, and there is no answer body. */
  removeMember: (conversationId: string, userId: string) =>
    authedRequest<ConversationResponse | undefined>(
      `/api/conversations/${conversationId}/members/${userId}`,
      { method: 'DELETE' },
    ),
  setRole: (conversationId: string, userId: string, role: SetRoleRequest['role']) =>
    authedRequest<ConversationResponse>(`/api/conversations/${conversationId}/members/${userId}`, {
      method: 'PATCH',
      body: JSON.stringify({ role }),
    }),
};
