'use client';

import { useEffect, useId, useState } from 'react';
import { Microphone, chooseMicrophone, chosenMicrophone } from '@/lib/voice/microphone';
import { Control } from './ui';
import { Visualizer } from './visualizer';

/** Level that speech passes and a quiet room does not. */
const HEARD_LEVEL = 0.12;

/** Lets the candidate see that they can be heard before the clock starts. */
export function MicCheck({ canChoose }: {
  /** The browser's own speech recognition always uses its default microphone. */
  canChoose: boolean;
}) {
  const selectId = useId();
  const [testing, setTesting] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [mic, setMic] = useState<Microphone | null>(null);
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [heard, setHeard] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!testing) return;
    let current = true;
    let opened: Microphone | null = null;
    setHeard(false);
    setError(null);
    const open = async () => {
      const next = await Microphone.open();
      if (!current) return next.close();
      opened = next;
      setMic(next);
      // Names are only given once the microphone is allowed.
      const all = await navigator.mediaDevices.enumerateDevices();
      if (current) setDevices(all.filter((d) => d.kind === 'audioinput'));
    };
    open().catch((err: unknown) => {
      if (!current) return;
      setError(err instanceof Error ? err.message : 'We could not test your microphone.');
      setTesting(false);
    });
    // Each reading covers about 10 ms, so they are taken often enough not to miss a short word.
    const listen = setInterval(() => opened && opened.level() > HEARD_LEVEL && setHeard(true), 25);
    return () => {
      current = false;
      clearInterval(listen);
      opened?.close();
      setMic(null);
    };
  }, [testing, attempt]);

  return (
    <section aria-label="Microphone test" className="border-room-line mt-8 space-y-4 rounded-lg border p-5">
      {mic && <Visualizer state="LISTENING" level={() => mic.level()} />}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <p role="status">{!testing ? 'Check that we can hear you first.' : !mic ? 'Opening your microphone' : heard ? 'We can hear you.' : 'Say something out loud.'}</p>
        <Control onClick={() => setTesting(!testing)}>{testing ? 'Stop test' : 'Test microphone'}</Control>
      </div>
      {testing && canChoose && devices.length > 1 && (
        <div>
          <label htmlFor={selectId} className="text-room-muted mb-1 block text-sm">
            Microphone
          </label>
          <select
            id={selectId}
            className="border-room-line bg-room w-full rounded-md border px-3 py-2"
            value={mic?.deviceId ?? chosenMicrophone()}
            onChange={(e) => {
              chooseMicrophone(e.target.value);
              setAttempt(attempt + 1);
            }}
          >
            {devices.map((d) => (
              <option key={d.deviceId} value={d.deviceId}>
                {d.label}
              </option>
            ))}
          </select>
        </div>
      )}
      {mic && !canChoose && <p className="text-room-muted text-sm">Using {mic.stream.getAudioTracks()[0]?.label}. To use another, change your browser’s default microphone.</p>}
      {error && (
        <p role="alert" className="border-marker border-l-2 px-4 text-sm">
          {error}
        </p>
      )}
    </section>
  );
}
