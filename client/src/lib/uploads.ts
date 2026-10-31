import { isImageType, type Attachment, type CreateUploadResponse } from '@letschat/shared';
import { authedRequest } from '@/lib/api';

/** The size of an image in pixels, or nothing when the browser cannot read it. */
async function imageSize(file: File): Promise<{ width: number; height: number } | undefined> {
  if (!isImageType(file.type) || typeof createImageBitmap !== 'function') return undefined;
  try {
    const bitmap = await createImageBitmap(file);
    const size = { width: bitmap.width, height: bitmap.height };
    bitmap.close();
    return size;
  } catch {
    // A damaged image still uploads. The chat then shows it without a known size.
    return undefined;
  }
}

/** Sends the file with PUT. XMLHttpRequest, because fetch cannot report upload progress. */
function put(
  url: string,
  headers: Record<string, string>,
  file: File,
  onProgress: (fraction: number) => void,
  signal?: AbortSignal,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', url);
    for (const [name, value] of Object.entries(headers)) xhr.setRequestHeader(name, value);
    xhr.upload.onprogress = (e) => e.total > 0 && onProgress(e.loaded / e.total);
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        onProgress(1);
        resolve();
      } else {
        reject(new Error(`The storage refused the file (${xhr.status})`));
      }
    };
    xhr.onerror = () => reject(new Error('The upload failed'));
    xhr.onabort = () => reject(new DOMException('The upload was aborted', 'AbortError'));
    signal?.addEventListener('abort', () => xhr.abort(), { once: true });
    xhr.send(file);
  });
}

/**
 * Uploads a file for a message: the server gives a signed link, then the browser sends the file
 * directly to the storage.
 * @param onProgress Gets the sent part of the file, from 0 to 1.
 * @param details.durationMs The length of a voice message.
 * @returns The attachment, for message:send.
 */
export async function uploadFile(
  conversationId: string,
  file: File,
  onProgress: (fraction: number) => void,
  signal?: AbortSignal,
  details: { durationMs?: number } = {},
): Promise<Attachment> {
  const created = await authedRequest<CreateUploadResponse>('/api/uploads', {
    method: 'POST',
    body: JSON.stringify({
      conversationId,
      fileName: file.name,
      contentType: file.type,
      size: file.size,
      ...(await imageSize(file)),
      ...details,
    }),
    signal,
  });
  await put(created.uploadUrl, created.uploadHeaders, file, onProgress, signal);
  return created.attachment;
}
