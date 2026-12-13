import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";

import * as ServerConfig from "../config.ts";
import * as GadgetStore from "./GadgetStore.ts";

const layer = GadgetStore.layer.pipe(
  Layer.provide(ServerConfig.layerTest(process.cwd(), { prefix: "t3code-gadget-store-test-" })),
  Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
);

it.layer(layer)("GadgetStore", (it) => {
  it.effect("a pairing code pairs one gadget, whose token works until it is removed", () =>
    Effect.gen(function* () {
      const gadgets = yield* GadgetStore.GadgetStore;
      const wrong = yield* gadgets.pair({ code: "NOTACODE" }).pipe(Effect.flip);
      assert.strictEqual(wrong.reason, "invalid");

      const { code } = yield* gadgets.createPairingCode;
      const paired = yield* gadgets.pair({ code: code.toLowerCase(), name: "Desk" });
      const reused = yield* gadgets.pair({ code }).pipe(Effect.flip);
      assert.strictEqual(reused.reason, "invalid");

      const found = Option.getOrThrow(yield* gadgets.findByToken(paired.token));
      assert.strictEqual(found.id, paired.id);
      // A new gadget may answer and stop, but may not put words into a thread.
      assert.deepStrictEqual(found.permissions, { respond: true, stop: true, send: false });
      assert.isTrue(Option.isNone(yield* gadgets.findByToken(`${paired.token}x`)));

      yield* gadgets.remove(paired.id);
      assert.isTrue(Option.isNone(yield* gadgets.findByToken(paired.token)));
      assert.deepStrictEqual(yield* gadgets.list, []);
    }),
  );
});
