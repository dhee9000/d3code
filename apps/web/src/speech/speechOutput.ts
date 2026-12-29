import { getClientSettings } from "../hooks/useSettings";
import { environmentPlayback, warmReadAloud } from "./readAloud";
import { createSpeechOutput, serverVoiceConfigured } from "./speechOutputQueue";

function browserSpeechAvailable(): boolean {
  return typeof window !== "undefined" && "speechSynthesis" in window;
}

/** Whether this device can say a line, with the browser's voices or the read-aloud environment's. */
export function speechOutputAvailable(): boolean {
  if (browserSpeechAvailable()) return true;
  const settings = getClientSettings();
  return settings.speechOutputEngine === "server" && serverVoiceConfigured(settings.readAloud);
}

export function listSpeechOutputVoices(): ReadonlyArray<SpeechSynthesisVoice> {
  if (!browserSpeechAvailable()) return [];
  return window.speechSynthesis.getVoices();
}

const output = createSpeechOutput({
  settings: () => {
    const settings = getClientSettings();
    return {
      engine: settings.speechOutputEngine,
      rate: settings.speechOutputRate,
      readAloud: settings.readAloud,
    };
  },
  system: {
    available: browserSpeechAvailable,
    cancel: () => window.speechSynthesis.cancel(),
    speak: (text) => {
      const { speechOutputRate, speechOutputVoice } = getClientSettings();
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.rate = speechOutputRate;
      const voice =
        speechOutputVoice === ""
          ? undefined
          : window.speechSynthesis
              .getVoices()
              .find((candidate) => candidate.name === speechOutputVoice);
      if (voice) utterance.voice = voice;
      window.speechSynthesis.speak(utterance);
    },
  },
  server: (text, settings, signal) => {
    warmReadAloud(settings);
    return environmentPlayback(text, settings, signal, () => new Audio());
  },
});

/** The last thing said, so a screen can show it to someone who missed it. */
export const getLastSpoken = output.getLastSpoken;
export const subscribeLastSpoken = output.subscribeLastSpoken;
/**
 * Says `text`, cutting off whatever was being said; returns false when the device cannot speak.
 * The voice follows the device's companion settings.
 */
export const speak = output.speak;
