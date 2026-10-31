import { useState } from 'react';
import { isImageType, isVideoType, type Attachment } from '@letschat/shared';
import { fileSize } from '@/chat/format';
import { refreshSession } from '@/lib/api';

const attachmentUrl = (id: string) => `/api/attachments/${id}`;

/**
 * The address of an attachment for an img or video element. The access cookie expires after 15 minutes,
 * and then the request fails, so a failure renews the session one time and loads the file again.
 */
function useAttachmentSource(id: string): [src: string, onError: () => void] {
  const [attempt, setAttempt] = useState(0);
  const url = attachmentUrl(id);

  async function retry() {
    if (attempt > 0) return;
    await refreshSession();
    setAttempt(1);
  }

  return [attempt === 0 ? url : `${url}?attempt=${attempt}`, () => void retry()];
}

/** The attachments of a message: images and videos show in the chat, other files are download links. */
export function Attachments({ attachments, mine }: { attachments: Attachment[]; mine: boolean }) {
  const images = attachments.filter((a) => isImageType(a.contentType));
  const videos = attachments.filter((a) => isVideoType(a.contentType));
  const files = attachments.filter(
    (a) => !isImageType(a.contentType) && !isVideoType(a.contentType),
  );

  return (
    <div className={`flex flex-col gap-1 ${mine ? 'items-end' : 'items-start'}`}>
      {images.length > 0 && (
        <div className={`grid gap-1 ${images.length > 1 ? 'grid-cols-2' : ''}`}>
          {images.map((image) => (
            <ChatImage key={image.id} image={image} />
          ))}
        </div>
      )}
      {videos.map((video) => (
        <ChatVideo key={video.id} video={video} />
      ))}
      {files.map((file) => (
        <a
          key={file.id}
          href={attachmentUrl(file.id)}
          download={file.fileName}
          className="flex max-w-64 items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-800 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700"
        >
          <span aria-hidden="true" className="text-xl">
            📄
          </span>
          <span className="min-w-0">
            <span className="block truncate font-medium">{file.fileName}</span>
            <span className="block text-xs text-slate-500 dark:text-slate-400">
              {fileSize(file.size)}
            </span>
          </span>
        </a>
      ))}
    </div>
  );
}

function ChatImage({ image }: { image: Attachment }) {
  const [src, onError] = useAttachmentSource(image.id);

  return (
    <a href={attachmentUrl(image.id)} target="_blank" rel="noopener noreferrer" className="block">
      <img
        src={src}
        alt={image.fileName}
        loading="lazy"
        onError={onError}
        width={image.width ?? undefined}
        height={image.height ?? undefined}
        // The known size keeps the space for the image, so that the chat does not jump when it loads.
        style={
          image.width && image.height
            ? { aspectRatio: `${image.width} / ${image.height}` }
            : undefined
        }
        className="h-auto max-h-72 w-auto max-w-[min(18rem,100%)] rounded-xl bg-slate-100 object-cover dark:bg-slate-800"
      />
    </a>
  );
}

function ChatVideo({ video }: { video: Attachment }) {
  const [src, onError] = useAttachmentSource(video.id);

  return (
    <video
      src={src}
      aria-label={video.fileName}
      controls
      // Loads only the first frame and the length, not the whole video.
      preload="metadata"
      onError={onError}
      className="max-h-80 w-full max-w-[min(20rem,100%)] rounded-xl bg-black"
    />
  );
}
