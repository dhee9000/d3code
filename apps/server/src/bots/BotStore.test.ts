import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import { ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";

import * as ServerConfig from "../config.ts";
import * as BotStore from "./BotStore.ts";

const layer = BotStore.layer.pipe(
  Layer.provide(ServerConfig.layerTest(process.cwd(), { prefix: "t3code-bot-store-test-" })),
  Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
);

it.layer(layer)("BotStore", (it) => {
  it.effect("a bot's main chat carries its identity and the memory it last saved", () =>
    Effect.gen(function* () {
      const bots = yield* BotStore.BotStore;
      const threadId = ThreadId.make("thread-main");
      const created = yield* bots.save({
        name: "Release notes",
        projectId: ProjectId.make("project-1"),
        identity: "Draft notes from merged pull requests.",
      });
      assert.isTrue(Option.isNone(yield* bots.forThread(threadId)));

      yield* bots.setMainThread(created.id, threadId);
      // What a bot does to remember: only memory is passed, everything else stays.
      yield* bots.save({ id: created.id, memory: "The owner wants British spelling." });

      const [context] = yield* BotStore.appContextForThread(bots, threadId);
      assert.match(context?.key ?? "", /^bot_[\w.-]+$/);
      assert.include(context?.text, 'bot "Release notes"');
      assert.include(context?.text, "Draft notes from merged pull requests.");
      assert.include(context?.text, "The owner wants British spelling.");
      assert.include(context?.text, `id "${created.id}"`);
      assert.deepStrictEqual(yield* BotStore.appContextForThread(bots, ThreadId.make("other")), []);

      yield* bots.remove(created.id);
      assert.deepStrictEqual(yield* bots.list, []);
      assert.deepStrictEqual(yield* BotStore.appContextForThread(bots, threadId), []);
    }),
  );

  it.effect("a new bot needs a name and a project; an unknown id is not created", () =>
    Effect.gen(function* () {
      const bots = yield* BotStore.BotStore;
      const invalid = yield* bots.save({ name: "No project" }).pipe(Effect.flip);
      assert.strictEqual(invalid.reason, "invalid");
      const missing = yield* bots.save({ id: "missing" as never, memory: "x" }).pipe(Effect.flip);
      assert.strictEqual(missing.reason, "not_found");
      assert.deepStrictEqual(yield* bots.list, []);
    }),
  );
});
