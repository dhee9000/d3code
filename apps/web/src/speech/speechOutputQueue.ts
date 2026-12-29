import type { SpeechPlayback } from "@t3tools/client-runtime/read-aloud";
import type { ReadAloudSettings } from "@t3tools/contracts/readAloud";

export interface SpokenLine {
  readonly id: number;
  readonly text: string;
  /** Why the server voice did not say this line and the system voice did instead. */
  readonly fallback?: { readonly timedOut: boolean; readonly detail: string };
}

export interface SpeechOutputSettings {
  readonly engine: "system" | "server";
  readonly rate: number;
  readonly readAloud: ReadAloudSettings;
}

// A status line heard late is worse than one heard in the plainer voice.
const SERVER_START_TIMEOUT_MS = 8_000;
// The range environments accept; the player covers the rest of the rate setting.
const MIN_SYNTHESIS_SPEED = 0.7;
const MAX_SYNTHESIS_SPEED = 1.5;

/** Whether read aloud names an environment voice the server engine can speak with. */
export function serverVoiceConfigured(readAloud: ReadAloudSettings): boolean {
  return (
    readAloud.provider !== "off" &&
    readAloud.provider !== "system" &&
    readAloud.environmentId !== null
  );
}

/**
 * Says one line at a time: a new line cuts off the one being said or still being made. Lines for
 * the server voice fall back to the system voice when the environment cannot say them in time.
 */
export function createSpeechOutput(options: {
  readonly settings: () => SpeechOutputSettings;
  readonly system: {
    readonly available: () => boolean;
    readonly speak: (text: string) => void;
    readonly cancel: () => void;
  };
  readonly server: (
    text: string,
    settings: ReadAloudSettings,
    signal: AbortSignal,
  ) => Promise<SpeechPlayback>;
  readonly startTimeoutMs?: number;
}) {
  let lastSpoken: SpokenLine = { id: 0, text: "" };
  let current: AbortController | null = null;
  const listeners = new Set<() => void>();
  const publish = (next: SpokenLine) => {
    lastSpoken = next;
    for (const listener of listeners) listener();
  };

  const speakOnServer = async (
    text: string,
    { rate, readAloud }: SpeechOutputSettings,
    owner: AbortController,
  ) => {
    let playback: SpeechPlayback | undefined;
    let started = false;
    let timedOut = false;
    const aborted = new Promise<never>((_, reject) => {
      owner.signal.addEventListener("abort", () => {
        playback?.stop();
        reject(new Error("Speech was cut off."));
      });
    });
    aborted.catch(() => {});
    const timer = setTimeout(() => {
      timedOut = true;
      owner.abort();
    }, options.startTimeoutMs ?? SERVER_START_TIMEOUT_MS);
    try {
      const pending = options.server(
        text,
        {
          ...readAloud,
          speed: Math.min(MAX_SYNTHESIS_SPEED, Math.max(MIN_SYNTHESIS_SPEED, rate)),
        },
        owner.signal,
      );
      // Speech that arrives after its line was cut off is never played.
      void pending.then(
        (late) => {
          if (owner.signal.aborted) late.stop();
        },
        () => {},
      );
      playback = await Promise.race([pending, aborted]);
      playback.setSpeed?.(rate);
      await Promise.race([playback.play(), aborted]);
      started = true;
      clearTimeout(timer);
      await playback.finished;
    } catch (error) {
      // A newer line took over; it speaks instead.
      if (current !== owner) return;
      // Speech that broke off midway is not said again from the top.
      if (started || !options.system.available()) return;
      options.system.speak(text);
      publish({
        ...lastSpoken,
        fallback: { timedOut, detail: !timedOut && error instanceof Error ? error.message : "" },
      });
    } finally {
      clearTimeout(timer);
      playback?.stop();
      if (current === owner) current = null;
    }
  };

  return {
    getLastSpoken: () => lastSpoken,
    subscribeLastSpoken: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    /** Says `text`, cutting off whatever was being said; false when the device cannot speak. */
    speak: (text: string): boolean => {
      const trimmed = text.trim();
      if (trimmed.length === 0) return false;
      const settings = options.settings();
      const onServer = settings.engine === "server" && serverVoiceConfigured(settings.readAloud);
      const system = options.system.available();
      if (!onServer && !system) return false;
      const previous = current;
      current = onServer ? new AbortController() : null;
      previous?.abort();
      if (system) options.system.cancel();
      publish({ id: lastSpoken.id + 1, text: trimmed });
      if (current) void speakOnServer(trimmed, settings, current);
      else options.system.speak(trimmed);
      return true;
    },
  };
}
