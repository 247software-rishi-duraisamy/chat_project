import { act, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ATTACHMENT_MAX_BYTES, type Attachment } from '@letschat/shared';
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
});
