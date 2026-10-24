import type {
  ConversationListResponse,
  ConversationResponse,
  MessagePage,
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
};
