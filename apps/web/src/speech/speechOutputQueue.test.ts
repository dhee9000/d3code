import type { SpeechPlayback } from "@t3tools/client-runtime/read-aloud";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { DEFAULT_READ_ALOUD_SETTINGS, type ReadAloudSettings } from "@t3tools/contracts/readAloud";
import { expect, it, onTestFinished, vi } from "vite-plus/test";

import { createSpeechOutput } from "./speechOutputQueue";

const readAloud: ReadAloudSettings = {
  ...DEFAULT_READ_ALOUD_SETTINGS,
  provider: "local",
  environmentId: EnvironmentId.make("environment-1"),
};

function playback() {
  let finish = () => {};
  const finished = new Promise<void>((resolve) => {
    finish = resolve;
  });
  return {
    play: vi.fn(async () => {}),
    pause: vi.fn(),
    stop: vi.fn(() => finish()),
    setSpeed: vi.fn(),
    finished,
  } satisfies SpeechPlayback;
}

function setup(
  server: (text: string, signal: AbortSignal) => Promise<SpeechPlayback>,
  settings = { engine: "server" as "server" | "system", rate: 2, readAloud },
) {
  const system = { available: () => true, speak: vi.fn(), cancel: vi.fn() };
  const requested: Array<{ text: string; speed: number }> = [];
  const output = createSpeechOutput({
    settings: () => settings,
    system,
    server: (text, requestSettings, signal) => {
      requested.push({ text, speed: requestSettings.speed });
      return server(text, signal);
    },
  });
  return { output, system, requested };
}

it("speaks on the server at the rate setting, beyond the speed environments accept", async () => {
  const line = playback();
  const { output, system, requested } = setup(async () => line);

  expect(output.speak("  Tests pass.  ")).toBe(true);
  await vi.waitFor(() => expect(line.play).toHaveBeenCalledOnce());

  expect(requested).toEqual([{ text: "Tests pass.", speed: 1.5 }]);
  expect(line.setSpeed).toHaveBeenCalledWith(2);
  expect(system.speak).not.toHaveBeenCalled();
  expect(output.getLastSpoken()).toEqual({ id: 1, text: "Tests pass." });
});

it("cuts off the line being said, and never plays speech that arrives after its line was replaced", async () => {
  const first = playback();
  const late = playback();
  const second = playback();
  let deliverLate = (_: SpeechPlayback) => {};
  const lines: Record<string, Promise<SpeechPlayback>> = {
    first: Promise.resolve(first),
    late: new Promise((resolve) => {
      deliverLate = resolve;
    }),
    second: Promise.resolve(second),
  };
  const { output, system } = setup((text) => lines[text]!);

  output.speak("first");
  await vi.waitFor(() => expect(first.play).toHaveBeenCalledOnce());
  output.speak("late");
  expect(first.stop).toHaveBeenCalled();
  output.speak("second");
  deliverLate(late);
  await vi.waitFor(() => expect(late.stop).toHaveBeenCalled());
  await vi.waitFor(() => expect(second.play).toHaveBeenCalledOnce());

  expect(late.play).not.toHaveBeenCalled();
  expect(system.speak).not.toHaveBeenCalled();
  expect(output.getLastSpoken()).toEqual({ id: 3, text: "second" });
});

it("says a line in the system voice when the server fails or is too slow to start", async () => {
  const failing = setup(async () => {
    throw new Error("Add your ElevenLabs API key in Settings → Voice.");
  });
  failing.output.speak("Approved.");
  await vi.waitFor(() => expect(failing.system.speak).toHaveBeenCalledWith("Approved."));
  expect(failing.output.getLastSpoken().fallback).toEqual({
    timedOut: false,
    detail: "Add your ElevenLabs API key in Settings → Voice.",
  });

  vi.useFakeTimers();
  onTestFinished(() => void vi.useRealTimers());
  const slow = setup(() => new Promise(() => {}));
  slow.output.speak("Checking.");
  await vi.advanceTimersByTimeAsync(8_000);
  expect(slow.system.speak).toHaveBeenCalledWith("Checking.");
  expect(slow.output.getLastSpoken().fallback).toEqual({ timedOut: true, detail: "" });
});

it("uses the system voice without asking the server when read aloud has no environment voice", async () => {
  const { output, system, requested } = setup(async () => playback(), {
    engine: "server",
    rate: 1,
    readAloud: DEFAULT_READ_ALOUD_SETTINGS,
  });

  output.speak("Declined.");

  expect(system.speak).toHaveBeenCalledWith("Declined.");
  expect(requested).toEqual([]);
  expect(output.getLastSpoken().fallback).toBeUndefined();
});
