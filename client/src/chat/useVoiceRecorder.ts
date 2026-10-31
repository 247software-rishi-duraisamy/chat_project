import { useCallback, useEffect, useRef, useState } from 'react';
import { VOICE_MAX_DURATION_MS, isAudioType } from '@letschat/shared';

export type VoiceRecorderState =
  | { status: 'idle'; error: string | null }
  | { status: 'starting' }
  | { status: 'recording'; elapsedMs: number };

/** A finished recording, ready for the upload. */
export interface VoiceClip {
  file: File;
  durationMs: number;
}

interface Recording {
  recorder: MediaRecorder;
  stream: MediaStream;
  chunks: Blob[];
  startedAt: number;
  timer: ReturnType<typeof setInterval>;
}

/** Chrome records WebM, Firefox Ogg and Safari MP4. The first type that the browser supports wins. */
const PREFERRED_TYPES = ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/mp4'];

const EXTENSIONS: Record<string, string> = {
  'audio/webm': 'webm',
  'audio/ogg': 'ogg',
  'audio/mp4': 'm4a',
};

/** How often the shown time changes. */
const TICK_MS = 200;

/** The recorder gives its data in parts of this length, so that a long recording is not lost at once. */
const CHUNK_MS = 1000;

const IDLE: VoiceRecorderState = { status: 'idle', error: null };

/** True when this browser can record from a microphone. */
export function voiceRecordingSupported(): boolean {
  return (
    typeof MediaRecorder !== 'undefined' &&
    typeof navigator.mediaDevices?.getUserMedia === 'function'
  );
}

const freeMicrophone = (stream: MediaStream) => {
  for (const track of stream.getTracks()) track.stop();
};

function microphoneError(err: unknown): string {
  return err instanceof DOMException && err.name === 'NotAllowedError'
    ? 'Allow the microphone to record a voice message.'
    : 'No microphone is available.';
}

/**
 * Records a voice message from the microphone.
 * @param options.onLimit Gets the clip when the recording stops at the length limit.
 * @returns The state; start() asks for the microphone; stop() gives the clip, or null when nothing
 * usable was recorded; cancel() drops the recording.
 */
export function useVoiceRecorder(options: { onLimit(clip: VoiceClip): void }) {
  const [state, setState] = useState<VoiceRecorderState>(IDLE);
  const recordingRef = useRef<Recording | null>(null);
  const startingRef = useRef(false);
  const closedRef = useRef(false);
  const onLimitRef = useRef(options.onLimit);
  useEffect(() => {
    onLimitRef.current = options.onLimit;
  });

  /** Ends the recording. The caller decides with onStop what happens to the data. */
  const end = useCallback((onStop: (recording: Recording) => void) => {
    const recording = recordingRef.current;
    if (!recording) return false;
    recordingRef.current = null;
    clearInterval(recording.timer);
    recording.recorder.onstop = () => {
      freeMicrophone(recording.stream);
      onStop(recording);
    };
    recording.recorder.stop();
    return true;
  }, []);

  const stop = useCallback(
    () =>
      new Promise<VoiceClip | null>((resolve) => {
        const ended = end((recording) => {
          const durationMs = Math.min(Date.now() - recording.startedAt, VOICE_MAX_DURATION_MS);
          // The recorder type can contain codecs, for example "audio/webm;codecs=opus".
          const type = recording.recorder.mimeType.split(';')[0]!.trim();
          const blob = new Blob(recording.chunks, { type });
          if (!isAudioType(type) || blob.size === 0) {
            setState({ status: 'idle', error: 'The recording could not be used.' });
            resolve(null);
            return;
          }
          setState(IDLE);
          const file = new File([blob], `Voice message.${EXTENSIONS[type]}`, { type });
          resolve({ file, durationMs });
        });
        if (!ended) resolve(null);
      }),
    [end],
  );

  const cancel = useCallback(() => {
    end(() => setState(IDLE));
  }, [end]);

  const start = useCallback(async () => {
    if (recordingRef.current || startingRef.current) return;
    startingRef.current = true;
    setState({ status: 'starting' });
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (err) {
      setState({ status: 'idle', error: microphoneError(err) });
      return;
    } finally {
      startingRef.current = false;
    }
    // The component closed while the browser asked for the microphone.
    if (closedRef.current) {
      freeMicrophone(stream);
      return;
    }

    const mimeType = PREFERRED_TYPES.find((type) => MediaRecorder.isTypeSupported(type));
    const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
    const startedAt = Date.now();
    const recording: Recording = {
      recorder,
      stream,
      chunks: [],
      startedAt,
      timer: setInterval(() => {
        const elapsedMs = Date.now() - startedAt;
        if (elapsedMs < VOICE_MAX_DURATION_MS) {
          setState({ status: 'recording', elapsedMs });
          return;
        }
        void stop().then((clip) => clip && onLimitRef.current(clip));
      }, TICK_MS),
    };
    recorder.ondataavailable = (event) => {
      if (event.data.size > 0) recording.chunks.push(event.data);
    };
    recordingRef.current = recording;
    recorder.start(CHUNK_MS);
    setState({ status: 'recording', elapsedMs: 0 });
  }, [stop]);

  // A closed component frees the microphone. React in development closes and opens it one time more.
  useEffect(() => {
    closedRef.current = false;
    return () => {
      closedRef.current = true;
      const recording = recordingRef.current;
      if (!recording) return;
      recordingRef.current = null;
      clearInterval(recording.timer);
      recording.recorder.onstop = null;
      recording.recorder.stop();
      freeMicrophone(recording.stream);
    };
  }, []);

  return { state, start, stop, cancel };
}
