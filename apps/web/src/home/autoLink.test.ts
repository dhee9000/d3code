import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { PeerLinkCreateInput } from "@t3tools/contracts/peerLink";
import * as Result from "effect/Result";
import { getMessages } from "gt-react";
import { describe, expect, it } from "vite-plus/test";

import { attemptAutoLink, autoLinkFailureText, autoLinkSkip } from "./autoLink";

const homeId = EnvironmentId.make("home");
const targetId = EnvironmentId.make("t3");
const strangerId = EnvironmentId.make("stranger");

const ready = {
  enabled: true,
  excluded: false,
  home: {
    environmentId: homeId,
    offersLinks: true,
    writable: true,
    links: new Set<EnvironmentId>(),
  },
  target: { environmentId: targetId, connected: true, companionHome: false, writable: true },
};

describe("autoLinkSkip", () => {
  it("links an environment the client can manage on both sides", () => {
    expect(autoLinkSkip(ready)).toBeNull();
  });

  it.each([
    ["no_home", { home: null }],
    ["is_home", { target: { ...ready.target, environmentId: homeId } }],
    ["also_a_home", { target: { ...ready.target, companionHome: true } }],
    ["home_links_off", { home: { ...ready.home, offersLinks: false } }],
    ["links_unknown", { home: { ...ready.home, links: null } }],
    ["linked", { home: { ...ready.home, links: new Set([targetId]) } }],
    ["off", { enabled: false }],
    ["excluded", { excluded: true }],
    ["home_no_access", { home: { ...ready.home, writable: false } }],
    ["not_connected", { target: { ...ready.target, connected: false } }],
    ["no_access", { target: { ...ready.target, writable: false } }],
  ] as const)("skips with %s", (skip, change) => {
    expect(autoLinkSkip({ ...ready, ...change })).toBe(skip);
  });

  it("reports an existing link even while linking is off", () => {
    expect(
      autoLinkSkip({
        ...ready,
        enabled: false,
        home: { ...ready.home, links: new Set([targetId]) },
      }),
    ).toBe("linked");
  });
});

function harness(answer: (input: PeerLinkCreateInput) => Result.Result<EnvironmentId, unknown>) {
  const calls: Array<PeerLinkCreateInput> = [];
  const unlinked: Array<EnvironmentId> = [];
  let minted = 0;
  return {
    calls,
    unlinked,
    run: (urls: ReadonlyArray<string>, sameMachineUrls: ReadonlyArray<string>) =>
      attemptAutoLink({
        target: { environmentId: targetId, label: "T3", urls, sameMachineUrls },
        mint: async () => Result.succeed(`code-${++minted}`),
        link: async (input) => {
          calls.push(input);
          return Result.map(answer(input), (environmentId) => ({ environmentId }));
        },
        unlink: async (environmentId) => {
          unlinked.push(environmentId);
        },
      }),
  };
}

const refusal = (reason: string, message: string) =>
  Result.fail({ _tag: "PeerLinkError", reason, message });

describe("attemptAutoLink", () => {
  it("links at full access through an address that must answer as the target", async () => {
    const { run, calls } = harness(() => Result.succeed(targetId));
    expect(await run(["https://t3.example"], ["http://127.0.0.1:3773"])).toEqual({
      kind: "linked",
    });
    expect(calls).toEqual([
      {
        url: "https://t3.example",
        expectedEnvironmentId: targetId,
        expectedLabel: "T3",
        pairingCode: "code-1",
        access: "full-access",
      },
    ]);
  });

  it("falls back to loopback by address alone, with a fresh code, when nothing else reaches it", async () => {
    const { run, calls } = harness((input) =>
      input.expectedEnvironmentId === undefined
        ? Result.succeed(targetId)
        : refusal("unreachable", "no route"),
    );
    expect(await run(["http://192.168.1.4:3773"], ["http://127.0.0.1:3773"])).toEqual({
      kind: "linked",
    });
    expect(calls[1]).toEqual({
      url: "http://127.0.0.1:3773",
      pairingCode: "code-2",
      access: "full-access",
    });
  });

  it("undoes a loopback link that another environment answered", async () => {
    const { run, unlinked } = harness(() => Result.succeed(strangerId));
    expect(await run([], ["http://127.0.0.1:3773"])).toEqual({
      kind: "failed",
      failure: { kind: "wrong_environment", detail: null },
    });
    expect(unlinked).toEqual([strangerId]);
  });

  it("does not try loopback after the target refused the code", async () => {
    const { run, calls } = harness(() =>
      refusal(
        "pairing_rejected",
        "Linked environments is off on that machine. Turn it on in its Settings → Labs.",
      ),
    );
    const outcome = await run(["https://t3.example"], ["http://127.0.0.1:3773"]);
    expect(outcome).toEqual({ kind: "failed", failure: { kind: "labs_off", detail: null } });
    expect(calls).toHaveLength(1);
    expect(
      outcome.kind === "failed" &&
        autoLinkFailureText(outcome.failure, { home: "D3", target: "T3" }, await getMessages()),
    ).toContain("Settings → Labs → Linked environments");
  });

  it("fails without asking when home has no address for the target", async () => {
    const { run, calls } = harness(() => Result.succeed(targetId));
    expect(await run([], [])).toEqual({
      kind: "failed",
      failure: { kind: "no_address", detail: null },
    });
    expect(calls).toHaveLength(0);
  });
});
