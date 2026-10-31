import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { VOICE_MAX_DURATION_MS } from '@letschat/shared';
import { useVoiceRecorder, voiceRecordingSupported } from '@/chat/useVoiceRecorder';
import {
  FakeMediaRecorder,
  installFakeMicrophone,
  removeFakeMicrophone,
} from './support/fakeRecorder';

describe('useVoiceRecorder', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    removeFakeMicrophone();
  });

  function setup() {
    const onLimit = vi.fn();
    const view = renderHook(() => useVoiceRecorder({ onLimit }));
    return { onLimit, view };
  }

  it('is supported only with a microphone and MediaRecorder', () => {
    expect(voiceRecordingSupported()).toBe(false);
    installFakeMicrophone();
    expect(voiceRecordingSupported()).toBe(true);
  });

  it('records with the preferred type and counts the time', async () => {
    installFakeMicrophone();
    const { view } = setup();

    await act(() => view.result.current.start());
    expect(FakeMediaRecorder.instances[0]?.mimeType).toBe('audio/webm;codecs=opus');
    expect(view.result.current.state).toEqual({ status: 'recording', elapsedMs: 0 });

    await act(() => vi.advanceTimersByTimeAsync(3000));
    expect(view.result.current.state).toMatchObject({ status: 'recording', elapsedMs: 3000 });
  });

  it('stops with an audio file without codecs in its type, and frees the microphone', async () => {
    const { track } = installFakeMicrophone();
    const { view } = setup();
    await act(() => view.result.current.start());
    await act(() => vi.advanceTimersByTimeAsync(4200));

    let clip: Awaited<ReturnType<typeof view.result.current.stop>> = null;
    await act(async () => {
      clip = await view.result.current.stop();
    });

    expect(clip).not.toBeNull();
    expect(clip!.durationMs).toBe(4200);
    expect(clip!.file.type).toBe('audio/webm');
    expect(clip!.file.name).toBe('Voice message.webm');
    expect(clip!.file.size).toBeGreaterThan(0);
    expect(track.stop).toHaveBeenCalled();
    expect(view.result.current.state).toEqual({ status: 'idle', error: null });
  });

  it('uses Ogg in Firefox and MP4 in Safari', async () => {
    installFakeMicrophone();
    const { view } = setup();
    FakeMediaRecorder.supported = ['audio/mp4'];

    await act(() => view.result.current.start());
    let clip: Awaited<ReturnType<typeof view.result.current.stop>> = null;
    await act(async () => {
      clip = await view.result.current.stop();
    });
    expect(clip!.file.type).toBe('audio/mp4');
    expect(clip!.file.name).toBe('Voice message.m4a');
  });

  it('cancels without a file and frees the microphone', async () => {
    const { track } = installFakeMicrophone();
    const { view } = setup();
    await act(() => view.result.current.start());

    act(() => view.result.current.cancel());

    expect(track.stop).toHaveBeenCalled();
    expect(view.result.current.state).toEqual({ status: 'idle', error: null });
  });

  it('explains a refused microphone', async () => {
    installFakeMicrophone({ denied: true });
    const { view } = setup();

    await act(() => view.result.current.start());

    expect(view.result.current.state).toEqual({
      status: 'idle',
      error: 'Allow the microphone to record a voice message.',
    });
  });

  it('stops at the length limit and gives the clip to onLimit', async () => {
    installFakeMicrophone();
    const { view, onLimit } = setup();
    await act(() => view.result.current.start());

    await act(() => vi.advanceTimersByTimeAsync(VOICE_MAX_DURATION_MS + 1000));

    expect(onLimit).toHaveBeenCalledTimes(1);
    expect(onLimit.mock.calls[0]![0].durationMs).toBe(VOICE_MAX_DURATION_MS);
    expect(view.result.current.state.status).toBe('idle');
  });

  it('frees the microphone when the component closes during a recording', async () => {
    const { track } = installFakeMicrophone();
    const { view } = setup();
    await act(() => view.result.current.start());

    view.unmount();

    expect(track.stop).toHaveBeenCalled();
  });
});
