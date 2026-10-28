import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { Composer } from '@/components/Composer';

function setup() {
  const onSend = vi.fn();
  const onTyping = vi.fn();
  const view = render(<Composer onSend={onSend} onTyping={onTyping} />);
  const box = screen.getByRole('textbox', { name: /message/i });
  return { onSend, onTyping, box, unmount: view.unmount };
}

describe('Composer', () => {
  it('sends the trimmed text with Enter and empties the box', () => {
    const { onSend, box } = setup();
    fireEvent.change(box, { target: { value: '  hello  ' } });
    fireEvent.keyDown(box, { key: 'Enter' });

    expect(onSend).toHaveBeenCalledWith('hello');
    expect(box).toHaveValue('');
  });

  it('does not send with Shift+Enter, so that the user can start a new line', () => {
    const { onSend, box } = setup();
    fireEvent.change(box, { target: { value: 'line one' } });
    fireEvent.keyDown(box, { key: 'Enter', shiftKey: true });

    expect(onSend).not.toHaveBeenCalled();
  });

  it('does not send while an input method composes text', () => {
    const { onSend, box } = setup();
    fireEvent.change(box, { target: { value: 'にほん' } });
    fireEvent.keyDown(box, { key: 'Enter', isComposing: true });

    expect(onSend).not.toHaveBeenCalled();
  });

  it('does not send empty text', () => {
    const { onSend, box } = setup();
    fireEvent.change(box, { target: { value: '   ' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    fireEvent.click(screen.getByRole('button', { name: /send/i }));

    expect(onSend).not.toHaveBeenCalled();
  });

  it('sends with the Send button', () => {
    const { onSend, box } = setup();
    fireEvent.change(box, { target: { value: 'hi' } });
    fireEvent.click(screen.getByRole('button', { name: /send/i }));

    expect(onSend).toHaveBeenCalledWith('hi');
  });

  it('reports each change for the typing indicator, and an empty box after a send or a close', () => {
    const { onTyping, box, unmount } = setup();
    fireEvent.change(box, { target: { value: 'h' } });
    fireEvent.change(box, { target: { value: 'hi' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(onTyping.mock.calls).toEqual([['h'], ['hi'], ['']]);

    unmount();
    expect(onTyping).toHaveBeenLastCalledWith('');
    expect(onTyping).toHaveBeenCalledTimes(4);
  });
});
