import { useCallback, useEffect, useState } from 'react';

const CONVERSATION_PATH = /^\/c\/([a-f0-9]{24})\/?$/i;

export function conversationIdFromPath(path: string): string | null {
  return CONVERSATION_PATH.exec(path)?.[1] ?? null;
}

/**
 * The open conversation, kept in the address as /c/<id>.
 * Reload keeps the conversation open, and the back and forward buttons of the browser work.
 */
export function useConversationRoute(): [string | null, (id: string | null) => void] {
  const [id, setId] = useState(() => conversationIdFromPath(window.location.pathname));

  useEffect(() => {
    const onPopState = () => setId(conversationIdFromPath(window.location.pathname));
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const navigate = useCallback((next: string | null) => {
    const path = next ? `/c/${next}` : '/';
    if (window.location.pathname !== path) window.history.pushState(null, '', path);
    setId(next);
  }, []);

  return [id, navigate];
}
