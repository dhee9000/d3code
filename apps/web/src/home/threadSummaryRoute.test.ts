import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { expect, it } from "vite-plus/test";

import { selectThreadSummaryRoute } from "./threadSummaryRoute";

const home = EnvironmentId.make("home");
const official = EnvironmentId.make("official");
const threadId = ThreadId.make("thread-1");

function route(environmentId: EnvironmentId, linked: boolean, homeEnvironmentId = home) {
  return selectThreadSummaryRoute({
    thread: { id: threadId, environmentId },
    summarizes: (candidate) => candidate === home,
    homeEnvironmentId: homeEnvironmentId as EnvironmentId | null,
    homeLinks: new Set(linked ? [official] : []),
  });
}

it("asks the thread's own environment when it writes summaries", () => {
  expect(route(home, false)).toEqual({ rpcEnvironmentId: home, input: { threadId } });
});

it("asks home for a thread on an official server it is linked to", () => {
  expect(route(official, true)).toEqual({
    rpcEnvironmentId: home,
    input: { threadId, environmentId: official },
  });
});

it("has no summary without a link or without a home", () => {
  expect(route(official, false)).toBeNull();
  expect(
    selectThreadSummaryRoute({
      thread: { id: threadId, environmentId: official },
      summarizes: () => false,
      homeEnvironmentId: null,
      homeLinks: new Set([official]),
    }),
  ).toBeNull();
});
