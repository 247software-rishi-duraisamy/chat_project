import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { conversationIdFromPath, useConversationRoute } from '@/hooks/useConversationRoute';

describe('conversationIdFromPath', () => {
  it('reads the id from /c/<id>', () => {
    expect(conversationIdFromPath('/c/6adb8bf23699c2d18c62dfcc')).toBe('6adb8bf23699c2d18c62dfcc');
    expect(conversationIdFromPath('/c/6adb8bf23699c2d18c62dfcc/')).toBe('6adb8bf23699c2d18c62dfcc');
  });

  it('returns null for other paths', () => {
    expect(conversationIdFromPath('/')).toBeNull();
    expect(conversationIdFromPath('/c/')).toBeNull();
    expect(conversationIdFromPath('/c/not-an-id')).toBeNull();
    expect(conversationIdFromPath('/other/6adb8bf23699c2d18c62dfcc')).toBeNull();
  });
});

describe('useConversationRoute', () => {
  const ID = '6adb8bf23699c2d18c62dfcc';
  afterEach(() => window.history.replaceState(null, '', '/'));

  it('starts with the id in the current address', () => {
    window.history.replaceState(null, '', `/c/${ID}`);
    const { result } = renderHook(() => useConversationRoute());
    expect(result.current[0]).toBe(ID);
  });

  it('changes the address when a conversation opens or closes', () => {
    const { result } = renderHook(() => useConversationRoute());

    act(() => result.current[1](ID));
    expect(window.location.pathname).toBe(`/c/${ID}`);
    expect(result.current[0]).toBe(ID);

    act(() => result.current[1](null));
    expect(window.location.pathname).toBe('/');
    expect(result.current[0]).toBeNull();
  });

  it('follows the back and forward buttons of the browser', () => {
    const { result } = renderHook(() => useConversationRoute());
    act(() => result.current[1](ID));

    act(() => {
      window.history.replaceState(null, '', '/');
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    expect(result.current[0]).toBeNull();
  });
});
