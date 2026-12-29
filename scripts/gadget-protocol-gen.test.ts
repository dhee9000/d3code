import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import { GadgetDeviceMessage, GadgetServerMessage } from "@t3tools/contracts/gadget";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import {
  GADGET_PROTOCOL_FIXTURES,
  GADGET_PROTOCOL_FIXTURES_PATH,
  GADGET_PROTOCOL_HEADER_PATH,
  renderGadgetProtocolFixtures,
  renderGadgetProtocolHeader,
} from "./gadget-protocol-gen.ts";

const decodeServerMessage = Schema.decodeEffect(GadgetServerMessage);
const decodeDeviceMessage = Schema.decodeEffect(GadgetDeviceMessage);

it.effect("firmware's protocol header and sample frames match the contract", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const read = (file: string) => fs.readFileString(path.resolve(import.meta.dirname, "..", file));
    // A mismatch means the contract changed: run `node scripts/gadget-protocol-gen.ts`.
    assert.strictEqual(yield* read(GADGET_PROTOCOL_HEADER_PATH), renderGadgetProtocolHeader());
    assert.strictEqual(yield* read(GADGET_PROTOCOL_FIXTURES_PATH), renderGadgetProtocolFixtures());
    for (const frame of GADGET_PROTOCOL_FIXTURES.server) {
      yield* decodeServerMessage(frame);
    }
    for (const frame of GADGET_PROTOCOL_FIXTURES.device) {
      yield* decodeDeviceMessage(frame);
    }
  }).pipe(Effect.provide(NodeServices.layer)),
);
