import { useRef, useState } from 'react';
import { isAudioType, isImageType, isVideoType, type Attachment } from '@letschat/shared';
import { clockTime, fileSize } from '@/chat/format';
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

/**
 * The attachments of a message: images, videos and voice messages show in the chat,
 * other files are download links.
 */
export function Attachments({ attachments, mine }: { attachments: Attachment[]; mine: boolean }) {
  const images = attachments.filter((a) => isImageType(a.contentType));
  const videos = attachments.filter((a) => isVideoType(a.contentType));
  const voices = attachments.filter((a) => isAudioType(a.contentType));
  const files = attachments.filter(
    (a) => ![isImageType, isVideoType, isAudioType].some((is) => is(a.contentType)),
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
      {voices.map((voice) => (
        <VoiceMessage key={voice.id} voice={voice} mine={mine} />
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

/** The largest width and height of an image in the chat, in px (18rem). */
const IMAGE_BOX = 288;

/**
 * The size of an image in the chat: the image size, made smaller to fit in the box.
 * @returns The width and the height in px.
 */
export function imageDisplaySize(width: number, height: number, box = IMAGE_BOX) {
  const scale = Math.min(1, box / width, box / height);
  return { width: Math.round(width * scale), height: Math.round(height * scale) };
}

function ChatImage({ image }: { image: Attachment }) {
  const [src, onError] = useAttachmentSource(image.id);
  // A width in px, not a percentage: the message bubble takes its width from its contents. With a
  // percentage, the bubble takes the full image width, and the image shows at its left side.
  const size = image.width && image.height ? imageDisplaySize(image.width, image.height) : null;

  return (
    <a href={attachmentUrl(image.id)} target="_blank" rel="noopener noreferrer" className="inline">
      <img
        src={src}
        alt={image.fileName}
        loading="lazy"
        onError={onError}
        width={image.width ?? undefined}
        height={image.height ?? undefined}
        // The known size keeps the space for the image, so that the chat does not jump when it loads.
        style={
          size && image.width && image.height
            ? { width: size.width, aspectRatio: `${image.width} / ${image.height}` }
            : undefined
        }
        className={`h-auto max-w-full rounded-xl bg-slate-100 object-cover dark:bg-slate-800 ${
          size ? '' : 'max-h-72 w-auto max-w-72'
        }`}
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

/**
 * A voice message with a play button, a position bar and the time. The length comes from the
 * attachment, because a recorded WebM file often does not contain it.
 */
function VoiceMessage({ voice, mine }: { voice: Attachment; mine: boolean }) {
  const [src, onError] = useAttachmentSource(voice.id);
  const audioRef = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  const [positionMs, setPositionMs] = useState(0);
  const [loadedMs, setLoadedMs] = useState<number | null>(null);
  const durationMs = voice.durationMs ?? loadedMs ?? 0;

  function toggle() {
    const audio = audioRef.current;
    if (!audio) return;
    if (!audio.paused) {
      audio.pause();
      return;
    }
    // The browser refuses to play, for example when the file did not load. The button stays on Play.
    audio.play().catch(() => setPlaying(false));
  }

  function seek(ms: number) {
    if (audioRef.current) audioRef.current.currentTime = ms / 1000;
    setPositionMs(ms);
  }

  return (
    <div
      className={`flex w-64 max-w-full items-center gap-2 rounded-2xl px-2 py-1.5 ${
        mine ? 'bg-indigo-600 text-white' : 'bg-slate-100 dark:bg-slate-800'
      }`}
    >
      <audio
        ref={audioRef}
        src={src}
        preload="metadata"
        onError={onError}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => {
          setPlaying(false);
          setPositionMs(0);
        }}
        onTimeUpdate={(e) => setPositionMs(e.currentTarget.currentTime * 1000)}
        onLoadedMetadata={(e) => {
          const seconds = e.currentTarget.duration;
          if (Number.isFinite(seconds)) setLoadedMs(seconds * 1000);
        }}
      />
      <button
        type="button"
        onClick={toggle}
        aria-label={playing ? 'Pause voice message' : 'Play voice message'}
        className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full ${
          mine ? 'bg-white/20 hover:bg-white/30' : 'bg-white hover:bg-slate-200 dark:bg-slate-700'
        }`}
      >
        {playing ? '⏸' : '▶'}
      </button>
      <input
        type="range"
        aria-label="Position"
        min={0}
        max={Math.max(durationMs, 1)}
        step={100}
        value={Math.min(positionMs, durationMs)}
        onChange={(e) => seek(Number(e.target.value))}
        className={`min-w-0 flex-1 ${mine ? 'accent-white' : 'accent-indigo-600'}`}
      />
      <span className="shrink-0 text-xs tabular-nums">
        {clockTime(playing || positionMs > 0 ? positionMs : durationMs)}
      </span>
    </div>
  );
}
