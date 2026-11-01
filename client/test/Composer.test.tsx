import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ATTACHMENT_MAX_BYTES, type Attachment } from '@letschat/shared';
import { Composer, type UploadFile } from '@/components/Composer';
import { installFakeMicrophone, removeFakeMicrophone } from './support/fakeRecorder';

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

    expect(onSend).toHaveBeenCalledWith('hello', []);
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

    expect(onSend).toHaveBeenCalledWith('hi', []);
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

  describe('attachments', () => {
    const stored = (file: File): Attachment => ({
      id: `id-${file.name}`,
      fileName: file.name,
      contentType: file.type,
      size: file.size,
      width: null,
      height: null,
      durationMs: null,
    });

    /** An upload that the test ends with finish(). */
    function controlledUpload() {
      const uploads: { file: File; progress: (p: number) => void; finish: () => void }[] = [];
      const uploadFile = vi.fn(
        (file: File, onProgress: (p: number) => void) =>
          new Promise<Attachment>((resolve) =>
            uploads.push({ file, progress: onProgress, finish: () => resolve(stored(file)) }),
          ),
      );
      return { uploads, uploadFile };
    }

    function setupWithUploads() {
      const onSend = vi.fn();
      const { uploads, uploadFile } = controlledUpload();
      render(<Composer onSend={onSend} uploadFile={uploadFile} />);
      const pick = (...files: File[]) =>
        fireEvent.change(screen.getByLabelText('Choose files'), { target: { files } });
      return {
        onSend,
        uploads,
        uploadFile,
        pick,
        send: () => screen.getByRole('button', { name: 'Send' }),
      };
    }

    const pdf = () => new File(['%PDF'], 'report.pdf', { type: 'application/pdf' });

    it('uploads a picked file, waits for the upload, and sends it without text', async () => {
      const { onSend, uploads, pick, send } = setupWithUploads();
      pick(pdf());

      expect(uploads).toHaveLength(1);
      expect(send()).toBeDisabled();
      act(() => uploads[0]!.progress(0.5));
      expect(screen.getByRole('progressbar', { name: 'Uploading report.pdf' })).toHaveAttribute(
        'aria-valuenow',
        '50',
      );

      await act(async () => uploads[0]!.finish());
      expect(send()).toBeEnabled();
      fireEvent.click(send());

      expect(onSend).toHaveBeenCalledWith('', [stored(uploads[0]!.file)]);
      expect(screen.queryByText('report.pdf')).toBeNull();
    });

    it('refuses a file that is too large or of a type that is not allowed, without an upload', () => {
      const { uploadFile, pick } = setupWithUploads();
      const big = new File(['x'], 'big.pdf', { type: 'application/pdf' });
      Object.defineProperty(big, 'size', { value: ATTACHMENT_MAX_BYTES + 1 });
      pick(big, new File(['<svg/>'], 'logo.svg', { type: 'image/svg+xml' }));

      expect(uploadFile).not.toHaveBeenCalled();
      expect(screen.getByText(/big\.pdf.*too large/i)).toBeInTheDocument();
      expect(screen.getByText(/logo\.svg.*not allowed/i)).toBeInTheDocument();
    });

    it('accepts MP4 and WebM videos', () => {
      const { uploads, pick } = setupWithUploads();
      pick(
        new File(['v'], 'clip.webm', { type: 'video/webm' }),
        new File(['v'], 'clip.mp4', { type: 'video/mp4' }),
      );
      expect(uploads.map((u) => u.file.name)).toEqual(['clip.webm', 'clip.mp4']);
    });

    it('removes a picked file', async () => {
      const { pick, uploads, send } = setupWithUploads();
      pick(pdf());
      await act(async () => uploads[0]!.finish());

      fireEvent.click(screen.getByRole('button', { name: 'Remove report.pdf' }));
      expect(screen.queryByText('report.pdf')).toBeNull();
      expect(send()).toBeDisabled();
    });

    it('shows a failed upload and does not send it', async () => {
      const onSend = vi.fn();
      const uploadFile = vi.fn().mockRejectedValue(new Error('network'));
      render(<Composer onSend={onSend} uploadFile={uploadFile} />);
      fireEvent.change(screen.getByLabelText('Choose files'), { target: { files: [pdf()] } });

      expect(await screen.findByText(/report\.pdf.*upload failed/i)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled();
    });
  });

  describe('voice messages', () => {
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => {
      vi.useRealTimers();
      removeFakeMicrophone();
    });

    const voiceAttachment: Attachment = {
      id: 'voice-1',
      fileName: 'Voice message.webm',
      contentType: 'audio/webm',
      size: 5,
      width: null,
      height: null,
      durationMs: 3000,
    };

    /** An upload that the test ends with finish() or fail(). */
    function setupVoice() {
      const onSend = vi.fn();
      const calls: {
        file: File;
        signal: AbortSignal;
        details: unknown;
        finish: () => void;
        fail: () => void;
      }[] = [];
      const uploadFile = vi.fn<UploadFile>(
        (file, _onProgress, signal, details) =>
          new Promise<Attachment>((resolve, reject) =>
            calls.push({
              file,
              signal,
              details,
              finish: () => resolve(voiceAttachment),
              fail: () => reject(new Error('offline')),
            }),
          ),
      );
      const view = render(<Composer onSend={onSend} uploadFile={uploadFile} />);
      const record = () =>
        act(async () => {
          fireEvent.click(screen.getByRole('button', { name: 'Record voice message' }));
        });
      const button = (name: string) => screen.getByRole('button', { name });
      return { onSend, calls, uploadFile, record, button, unmount: view.unmount };
    }

    it('has no microphone button when the browser cannot record', () => {
      setupVoice();
      expect(screen.queryByRole('button', { name: 'Record voice message' })).toBeNull();
    });

    it('records, shows the time, and sends the voice message after its upload', async () => {
      installFakeMicrophone();
      const { onSend, calls, record, button } = setupVoice();

      await record();
      expect(screen.getByText('0:00')).toBeInTheDocument();
      expect(screen.queryByRole('textbox', { name: /message/i })).toBeNull();
      await act(() => vi.advanceTimersByTimeAsync(3000));
      expect(screen.getByText('0:03')).toBeInTheDocument();

      await act(async () => fireEvent.click(button('Send voice message')));
      expect(calls).toHaveLength(1);
      expect(calls[0]!.file.type).toBe('audio/webm');
      expect(calls[0]!.details).toEqual({ durationMs: 3000 });
      expect(screen.getByText('Sending voice message…')).toBeInTheDocument();
      expect(onSend).not.toHaveBeenCalled();

      await act(async () => calls[0]!.finish());
      expect(onSend).toHaveBeenCalledWith('', [voiceAttachment]);
      expect(screen.getByRole('textbox', { name: /message/i })).toBeInTheDocument();
    });

    it('cancels a recording without an upload', async () => {
      const { track } = installFakeMicrophone();
      const { uploadFile, record, button } = setupVoice();

      await record();
      fireEvent.click(button('Cancel recording'));

      expect(uploadFile).not.toHaveBeenCalled();
      expect(track.stop).toHaveBeenCalled();
      expect(screen.getByRole('textbox', { name: /message/i })).toBeInTheDocument();
    });

    it('keeps a voice message that did not upload, so that the user can try again', async () => {
      installFakeMicrophone();
      const { onSend, calls, record, button } = setupVoice();
      await record();
      await act(async () => fireEvent.click(button('Send voice message')));

      await act(async () => calls[0]!.fail());
      expect(screen.getByRole('alert')).toHaveTextContent('The voice message was not sent.');

      await act(async () => fireEvent.click(button('Retry')));
      await act(async () => calls[1]!.finish());
      expect(calls[1]!.file).toBe(calls[0]!.file);
      expect(onSend).toHaveBeenCalledWith('', [voiceAttachment]);
    });

    it('explains a refused microphone', async () => {
      installFakeMicrophone({ denied: true });
      const { record } = setupVoice();

      await record();

      expect(screen.getByRole('alert')).toHaveTextContent(
        'Allow the microphone to record a voice message.',
      );
    });

    it('stops the upload when the box closes, and does not send to another conversation', async () => {
      installFakeMicrophone();
      const { onSend, calls, record, button, unmount } = setupVoice();
      await record();
      await act(async () => fireEvent.click(button('Send voice message')));

      unmount();
      await act(async () => calls[0]!.finish());

      expect(calls[0]!.signal.aborted).toBe(true);
      expect(onSend).not.toHaveBeenCalled();
    });
  });

  describe('replies', () => {
    it('shows the message that you reply to, and cancels the reply with the button or Escape', () => {
      const onCancelReply = vi.fn();
      render(
        <Composer
          onSend={vi.fn()}
          replyTo={{ senderName: 'Bob', preview: 'question?' }}
          onCancelReply={onCancelReply}
        />,
      );

      expect(screen.getByText('Replying to Bob')).toBeInTheDocument();
      expect(screen.getByText('question?')).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Cancel reply' }));
      fireEvent.keyDown(screen.getByRole('textbox', { name: /message/i }), { key: 'Escape' });

      expect(onCancelReply).toHaveBeenCalledTimes(2);
    });
  });
});
