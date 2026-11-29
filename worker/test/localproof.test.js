import test from "node:test";
import assert from "node:assert/strict";
import {
  validateLocalProofObservation,
  canonicalLocalProofMessage,
  sha256Hex
} from "../src/localproof.js";

test("LocalProof accepts only bounded, typed observation metadata", () => {
  const observation = validateLocalProofObservation({
    eventUuid: "123e4567-e89b-42d3-a456-426614174000",
    amountMinor: 12500,
    direction: "credit",
    packageName: "com.example.bank",
    observedAt: new Date().toISOString(),
    parserVersion: "1.0.0"
  });
  assert.equal(observation.amountMinor, 12500);
  assert.equal(observation.direction, "credit");
  assert.equal(observation.packageName, "com.example.bank");
});

test("LocalProof rejects debit-direction confusion and invalid amounts", () => {
  const base = {
    eventUuid: "123e4567-e89b-42d3-a456-426614174000",
    amountMinor: 100,
    direction: "credit",
    packageName: "com.example.bank",
    observedAt: new Date().toISOString(),
    parserVersion: "1"
  };
  assert.throws(() => validateLocalProofObservation({ ...base, amountMinor: -1 }), /amount/i);
  assert.throws(() => validateLocalProofObservation({ ...base, direction: "incoming" }), /direction/i);
});

test("LocalProof rejects stale observations", () => {
  assert.throws(() => validateLocalProofObservation({
    eventUuid: "123e4567-e89b-42d3-a456-426614174000",
    amountMinor: null,
    direction: "unknown",
    packageName: "com.example.bank",
    observedAt: "2020-01-01T00:00:00.000Z",
    parserVersion: "1"
  }), /timestamp/i);
});

test("canonical signing message has a stable field order", () => {
  const message = canonicalLocalProofMessage({
    nonce: "nonce",
    deviceId: "device",
    observation: {
      eventUuid: "event",
      amountMinor: 100,
      observedAt: "2026-01-01T00:00:00.000Z",
      packageName: "com.example.bank",
      parserVersion: "1"
    },
    payloadHash: "hash"
  });
  assert.equal(message, "nonce.device.event.100.2026-01-01T00:00:00.000Z.com.example.bank.1.hash");
});

test("payload hashes are SHA-256 hex", async () => {
  assert.equal(await sha256Hex("abc"), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
});
