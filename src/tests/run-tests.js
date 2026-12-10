import { readdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const testsRoot = resolve("tests/unit");
const files = collectTestFiles(testsRoot);

let passed = 0;
let failed = 0;

globalThis.test = async function test(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log(`✓ ${name}`);
  } catch (error) {
    failed += 1;
    console.error(`✗ ${name}`);
    console.error(error?.stack || error?.message || String(error));
  }
};

globalThis.assert = function assert(condition, message = "Assertion failed") {
  if (!condition) throw new Error(message);
};

globalThis.assertEqual = function assertEqual(actual, expected, message = "Values are not equal") {
  if (actual !== expected) {
    throw new Error(`${message}. actual=${JSON.stringify(actual)} expected=${JSON.stringify(expected)}`);
  }
};

globalThis.assertNear = function assertNear(actual, expected, tolerance = 0.000001, message = "Values are not near") {
  if (Math.abs(actual - expected) > tolerance) {
    throw new Error(`${message}. actual=${actual} expected=${expected} tolerance=${tolerance}`);
  }
};

for (const file of files) {
  await import(pathToFileURL(file).href);
}

setTimeout(() => {
  console.log("");
  console.log(`Tests: ${passed + failed}, Passed: ${passed}, Failed: ${failed}`);

  if (failed > 0) {
    process.exitCode = 1;
  }
}, 0);

function collectTestFiles(dir) {
  const out = [];

  for (const item of readdirSync(dir)) {
    const full = join(dir, item);
    const stat = statSync(full);

    if (stat.isDirectory()) {
      out.push(...collectTestFiles(full));
      continue;
    }

    if (item.endsWith(".test.js")) {
      out.push(full);
    }
  }

  return out.sort();
}