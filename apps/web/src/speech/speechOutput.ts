import { getClientSettings } from "../hooks/useSettings";

/** Browser text-to-speech. Voice and rate follow the device's companion settings. */
export function speechOutputAvailable(): boolean {
  return typeof window !== "undefined" && "speechSynthesis" in window;
}

export function listSpeechOutputVoices(): ReadonlyArray<SpeechSynthesisVoice> {
  if (!speechOutputAvailable()) return [];
  return window.speechSynthesis.getVoices();
}

export interface SpokenLine {
  readonly id: number;
  readonly text: string;
}

let lastSpoken: SpokenLine = { id: 0, text: "" };
const spokenListeners = new Set<() => void>();

/** The last thing said, so a screen can show it to someone who missed it. */
export function getLastSpoken(): SpokenLine {
  return lastSpoken;
}

export function subscribeLastSpoken(listener: () => void): () => void {
  spokenListeners.add(listener);
  return () => {
    spokenListeners.delete(listener);
  };
}

/** Says `text`, cutting off whatever was being said; returns false when the device cannot speak. */
export function speak(text: string): boolean {
  if (!speechOutputAvailable()) return false;
  const trimmed = text.trim();
  if (trimmed.length === 0) return false;
  const { speechOutputRate, speechOutputVoice } = getClientSettings();
  const utterance = new SpeechSynthesisUtterance(trimmed);
  utterance.rate = speechOutputRate;
  const voice =
    speechOutputVoice === ""
      ? undefined
      : window.speechSynthesis
          .getVoices()
          .find((candidate) => candidate.name === speechOutputVoice);
  if (voice) utterance.voice = voice;
  lastSpoken = { id: lastSpoken.id + 1, text: trimmed };
  for (const listener of spokenListeners) listener();
  window.speechSynthesis.cancel();
  window.speechSynthesis.speak(utterance);
  return true;
}
