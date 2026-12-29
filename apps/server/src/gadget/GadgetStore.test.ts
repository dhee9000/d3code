import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import { GADGET_DEFAULT_SETTINGS } from "@t3tools/contracts/gadget";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as TestClock from "effect/testing/TestClock";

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

      // A change made in Settings survives the gadget connecting, however often it reconnects.
      yield* gadgets.write({ ...found, permissions: { respond: false, stop: true, send: false } });
      yield* gadgets.markSeen(paired.id, { board: "esp32", firmware: "1.0" });
      const seen = yield* gadgets.get(paired.id);
      assert.isFalse(seen.permissions.respond);
      assert.strictEqual(seen.firmware, "1.0");
      yield* TestClock.adjust("5 seconds");
      yield* gadgets.markSeen(paired.id, { board: "esp32", firmware: "1.0" });
      assert.strictEqual((yield* gadgets.get(paired.id)).lastSeenAt, seen.lastSeenAt);
      yield* TestClock.adjust("2 minutes");
      yield* gadgets.markSeen(paired.id, { board: "esp32", firmware: "1.0" });
      assert.notStrictEqual((yield* gadgets.get(paired.id)).lastSeenAt, seen.lastSeenAt);

      // A gadget paired before settings existed, or holding ones this version cannot read, has the defaults.
      assert.deepStrictEqual(GadgetStore.settingsOf(seen), GADGET_DEFAULT_SETTINGS);
      const tuned = yield* gadgets.write({
        ...seen,
        settings: { ...GADGET_DEFAULT_SETTINGS, screen: 40 },
      });
      assert.strictEqual(GadgetStore.settingsOf(yield* gadgets.get(paired.id)).screen, 40);
      yield* gadgets.write({ ...tuned, settings: { screen: "bright" } });
      assert.deepStrictEqual(
        GadgetStore.settingsOf(yield* gadgets.get(paired.id)),
        GADGET_DEFAULT_SETTINGS,
      );

      yield* gadgets.remove(paired.id);
      assert.isTrue(Option.isNone(yield* gadgets.findByToken(paired.token)));
      assert.deepStrictEqual(yield* gadgets.list, []);
    }),
  );

  it.effect("a run of wrong pairing codes closes pairing to everyone for a minute", () =>
    Effect.gen(function* () {
      const gadgets = yield* GadgetStore.GadgetStore;
      const { code } = yield* gadgets.createPairingCode;
      for (let attempt = 0; attempt < 10; attempt++) {
        yield* gadgets.pair({ code: `WRONG${attempt}` }).pipe(Effect.flip);
      }
      const refused = yield* gadgets.pair({ code }).pipe(Effect.flip);
      assert.strictEqual(refused.reason, "forbidden");

      yield* TestClock.adjust("61 seconds");
      // Being refused did not spend the code.
      const paired = yield* gadgets.pair({ code });
      assert.isTrue(Option.isSome(yield* gadgets.findByToken(paired.token)));
    }),
  );
});
