import { DIAGNOSTIC_LEVELS, LIMITS } from "./constants.js";
import { uniqueId } from "./time.js";

export class Logger {
  constructor(scope = "app", options = {}) {
    this.scope = scope;
    this.debugEnabled = Boolean(options.debug);
    this.sink = typeof options.sink === "function" ? options.sink : null;
    this.buffer = [];
    this.maxBuffer = options.maxBuffer || LIMITS.maxDiagnostics;
  }

  child(scope) {
    return new Logger(`${this.scope}:${scope}`, {
      debug: this.debugEnabled,
      sink: this.sink,
      maxBuffer: this.maxBuffer
    });
  }

  debug(message, data = {}) {
    if (!this.debugEnabled) return;
    this.write(DIAGNOSTIC_LEVELS.DEBUG, message, data);
  }

  info(message, data = {}) {
    this.write(DIAGNOSTIC_LEVELS.INFO, message, data);
  }

  warn(message, data = {}) {
    this.write(DIAGNOSTIC_LEVELS.WARN, message, data);
  }

  error(message, data = {}) {
    this.write(DIAGNOSTIC_LEVELS.ERROR, message, data);
  }

  critical(message, data = {}) {
    this.write(DIAGNOSTIC_LEVELS.CRITICAL, message, data);
  }

  write(level, message, data = {}) {
    const entry = {
      id: uniqueId("log"),
      ts: Date.now(),
      level,
      scope: this.scope,
      message: String(message || ""),
      data: sanitizeForLog(data)
    };

    this.buffer.push(entry);
    if (this.buffer.length > this.maxBuffer) {
      this.buffer.splice(0, this.buffer.length - this.maxBuffer);
    }

    if (this.sink) {
      try {
        this.sink(entry);
      } catch {
        // Sink failure must never break trading flow.
      }
    }

    if (level === DIAGNOSTIC_LEVELS.ERROR || level === DIAGNOSTIC_LEVELS.CRITICAL) {
      console.error(`[${entry.scope}] ${entry.message}`, entry.data);
    } else if (level === DIAGNOSTIC_LEVELS.WARN) {
      console.warn(`[${entry.scope}] ${entry.message}`, entry.data);
    } else if (this.debugEnabled || level === DIAGNOSTIC_LEVELS.INFO) {
      console.log(`[${entry.scope}] ${entry.message}`, entry.data);
    }
  }

  flush() {
    const out = this.buffer.slice();
    this.buffer.length = 0;
    return out;
  }

  recent(count = 50) {
    return this.buffer.slice(-count);
  }
}

export function sanitizeForLog(value, depth = 0) {
  if (depth > 4) return "[MaxDepth]";
  if (value == null) return value;
  if (typeof value === "number" || typeof value === "boolean" || typeof value === "string") {
    if (typeof value === "string" && value.length > 1000) {
      return `${value.slice(0, 1000)}...[truncated:${value.length}]`;
    }
    return value;
  }
  if (value instanceof Error) {
    return {
      name: value.name,
      message: value.message,
      stack: value.stack
    };
  }
  if (Array.isArray(value)) {
    return value.slice(0, 50).map((item) => sanitizeForLog(item, depth + 1));
  }
  if (typeof value === "object") {
    const out = {};
    for (const [key, item] of Object.entries(value).slice(0, 80)) {
      if (/password|token|secret|authorization|cookie/i.test(key)) {
        out[key] = "[redacted]";
      } else {
        out[key] = sanitizeForLog(item, depth + 1);
      }
    }
    return out;
  }
  return String(value);
}