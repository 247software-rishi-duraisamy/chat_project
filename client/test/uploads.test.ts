import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CreateUploadResponse } from '@letschat/shared';
import { uploadFile } from '@/lib/uploads';

/** A stand-in for XMLHttpRequest that records the request and lets the test end it. */
class FakeXhr {
  static last: FakeXhr | null = null;
  method = '';
  url = '';
  headers: Record<string, string> = {};
  body: unknown = null;
  status = 0;
  upload = { onprogress: null as ((e: { loaded: number; total: number }) => void) | null };
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onabort: (() => void) | null = null;
  constructor() {
    FakeXhr.last = this;
  }
  open(method: string, url: string) {
    this.method = method;
    this.url = url;
  }
  setRequestHeader(name: string, value: string) {
    this.headers[name] = value;
  }
  send(body: unknown) {
    this.body = body;
  }
  abort() {
    this.onabort?.();
  }
  finish(status: number) {
    this.status = status;
    this.onload?.();
  }
}

const created: CreateUploadResponse = {
  attachment: {
    id: 'a1',
    fileName: 'report.pdf',
    contentType: 'application/pdf',
    size: 4,
    width: null,
    height: null,
    durationMs: null,
  },
  uploadUrl: 'http://localhost:8333/bucket/key?X-Amz-Signature=x',
  uploadHeaders: { 'Content-Type': 'application/pdf' },
};

describe('uploadFile', () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    FakeXhr.last = null;
    vi.stubGlobal('XMLHttpRequest', FakeXhr);
    vi.stubGlobal('fetch', fetchMock);
    fetchMock.mockResolvedValue(new Response(JSON.stringify(created), { status: 201 }));
  });
  afterEach(() => vi.unstubAllGlobals());

  const file = () => new File(['%PDF'], 'report.pdf', { type: 'application/pdf' });

  it('sends the length of a voice message with the upload request', async () => {
    const voice = new File(['ogg'], 'Voice message.ogg', { type: 'audio/ogg' });
    void uploadFile('c1', voice, () => {}, undefined, { durationMs: 4200 });

    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(JSON.parse(fetchMock.mock.calls[0]![1].body)).toMatchObject({
      contentType: 'audio/ogg',
      durationMs: 4200,
    });
  });

  it('asks for an upload link, sends the file there with progress, and returns the attachment', async () => {
    const progress: number[] = [];
    const done = uploadFile('c1', file(), (p) => progress.push(p));

    await vi.waitFor(() => expect(FakeXhr.last).not.toBeNull());
    const [path, init] = fetchMock.mock.calls[0]!;
    expect(path).toBe('/api/uploads');
    expect(JSON.parse(init.body)).toEqual({
      conversationId: 'c1',
      fileName: 'report.pdf',
      contentType: 'application/pdf',
      size: 4,
    });

    const xhr = FakeXhr.last!;
    expect([xhr.method, xhr.url, xhr.headers]).toEqual([
      'PUT',
      created.uploadUrl,
      created.uploadHeaders,
    ]);
    xhr.upload.onprogress?.({ loaded: 2, total: 4 });
    xhr.finish(200);

    await expect(done).resolves.toEqual(created.attachment);
    expect(progress).toEqual([0.5, 1]);
  });

  it('fails when the storage refuses the file', async () => {
    const done = uploadFile('c1', file(), () => {});
    await vi.waitFor(() => expect(FakeXhr.last).not.toBeNull());
    FakeXhr.last!.finish(403);

    await expect(done).rejects.toThrow(/403/);
  });

  it('stops the upload when the signal aborts', async () => {
    const controller = new AbortController();
    const done = uploadFile('c1', file(), () => {}, controller.signal);
    await vi.waitFor(() => expect(FakeXhr.last).not.toBeNull());
    controller.abort();

    await expect(done).rejects.toThrow(/abort/i);
  });
});
