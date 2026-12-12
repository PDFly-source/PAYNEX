import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../..", import.meta.url));
const appPath = join(root, "android/ownerApp/src/main/java/com/paynex/owner/MainActivity.kt");
// The Android app lives in the native-app branches. When this suite runs on a
// worker-only branch the contract cannot be checked, so those assertions skip
// instead of failing on a missing file.
const appPresent = existsSync(appPath);
const workerSrc = join(root, "worker/src");

/** Every /api path the Android app hardcodes, without query strings. */
function appPaths(source) {
  const found = new Set();
  for (const match of source.matchAll(/["'](\/api\/[A-Za-z0-9_./-]+)["']/g)) {
    found.add(match[1].replace(/\/$/, ""));
  }
  return found;
}

/** Every path literal the Worker recognises, from all source files. */
function workerPaths(dir) {
  const found = new Set();
  for (const file of readdirSync(dir).filter((name) => name.endsWith(".js"))) {
    const source = readFileSync(join(dir, file), "utf8");
    for (const match of source.matchAll(/["'`](\/api\/[A-Za-z0-9_./-]+)["'`]/g)) {
      found.add(match[1].replace(/\/$/, ""));
    }
  }
  return found;
}

test("the owner app only calls Worker routes that exist", { skip: appPresent ? false : "native app source is not in this branch" }, () => {
  const app = appPaths(readFileSync(appPath, "utf8"));
  const worker = workerPaths(workerSrc);
  assert.ok(app.size >= 8, `expected the app to call several routes, saw ${app.size}`);
  const missing = [...app].filter((path) => !worker.has(path));
  assert.deepEqual(missing, [], `app calls routes the Worker does not serve: ${missing.join(", ")}`);
});

test("the owner app never calls a deferred provider route", { skip: appPresent ? false : "native app source is not in this branch" }, () => {
  const app = appPaths(readFileSync(appPath, "utf8"));
  const forbidden = [...app].filter((path) => /provider|paytm/i.test(path));
  assert.deepEqual(forbidden, [], `deferred provider routes must not be called: ${forbidden.join(", ")}`);
});
