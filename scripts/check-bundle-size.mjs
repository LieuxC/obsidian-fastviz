import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const BUNDLE_SIZE_LIMIT_BYTES = 1_800_000;

/**
 * Validates that a production bundle is non-empty and strictly below BUNDLE_SIZE_LIMIT_BYTES.
 */
export function checkBundleSizeBytes(bytes, options = {}) {
  const limit = options.limit ?? BUNDLE_SIZE_LIMIT_BYTES;
  const label = options.label ?? "main.js";
  const workerBytes = options.workerBytes;

  if (typeof bytes !== "number" || !Number.isFinite(bytes) || bytes <= 0) {
    return {
      ok: false,
      bytes: Number.isFinite(bytes) ? bytes : 0,
      limit,
      remainingBytes: limit,
      message: `${label} size must be a positive byte count (got ${String(bytes)}).`,
    };
  }

  const remainingBytes = limit - bytes;
  const workerPart = typeof workerBytes === "number" && Number.isFinite(workerBytes)
    ? `, embedded worker: ${workerBytes} bytes (${(workerBytes / 1024).toFixed(1)} KB)`
    : "";

  if (bytes >= limit) {
    return {
      ok: false,
      bytes,
      limit,
      remainingBytes,
      message: `${label} size ${bytes} bytes exceeds strict budget < ${limit} bytes (over by ${bytes - limit + 1} bytes${workerPart}).`,
    };
  }

  return {
    ok: true,
    bytes,
    limit,
    remainingBytes,
    message: `${label} size: ${bytes} bytes (${(bytes / 1024).toFixed(1)} KB), budget: < ${limit} bytes, remaining: ${remainingBytes} bytes${workerPart}`,
  };
}

export function checkBundleSizeFile(filePath = "main.js", options = {}) {
  let stat;
  try {
    stat = fs.statSync(filePath);
  } catch {
    return {
      ok: false,
      bytes: 0,
      limit: options.limit ?? BUNDLE_SIZE_LIMIT_BYTES,
      remainingBytes: options.limit ?? BUNDLE_SIZE_LIMIT_BYTES,
      message: `${filePath} not found or unreadable.`,
    };
  }
  if (!stat.isFile()) {
    return {
      ok: false,
      bytes: 0,
      limit: options.limit ?? BUNDLE_SIZE_LIMIT_BYTES,
      remainingBytes: options.limit ?? BUNDLE_SIZE_LIMIT_BYTES,
      message: `${filePath} is not a regular file.`,
    };
  }
  return checkBundleSizeBytes(stat.size, {
    ...options,
    label: options.label ?? filePath,
  });
}

const isMain = process.argv[1] !== undefined
  && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMain) {
  const target = process.argv[2] ?? "main.js";
  const result = checkBundleSizeFile(target);
  if (result.ok) {
    console.log(result.message);
  } else {
    console.error(result.message);
    process.exit(1);
  }
}
