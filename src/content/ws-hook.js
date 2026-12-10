(() => {
  "use strict";

  const INSTALL_KEY = "__SSP3_WS_HOOK_INSTALLED__";
  const PAGE_NAMESPACE = "__SSP3_PAGE__";

  const MAX_TEXT_LENGTH = 1_000_000;
  const MAX_BINARY_BYTES = 1_000_000;
  const MAX_CAPTURE_FRAMES = 1500;
  const MAX_FRAMES_PER_SECOND = 500;
  const MAX_SOCKET_QUEUE = 1000;

  if (window[INSTALL_KEY]) {
    return;
  }

  Object.defineProperty(window, INSTALL_KEY, {
    value: true,
    writable: false,
    configurable: false
  });

  const script = document.currentScript;
  const token = String(script?.dataset?.sspToken || "");
  const targetOrigin = window.location.origin;
  const OriginalWebSocket = window.WebSocket;

  if (!token || typeof OriginalWebSocket !== "function") {
    return;
  }

  let socketCounter = 0;
  let quotaStartedAt = Date.now();
  let framesInQuota = 0;

  const socketMetadata = new WeakMap();

  if (!Array.isArray(window.__SSP3_WS_CAPTURE__)) {
    window.__SSP3_WS_CAPTURE__ = [];
  }

  window.__SSP3_EXPORT_WS_CAPTURE__ = function exportWsCapture() {
    const frames = Array.isArray(window.__SSP3_WS_CAPTURE__)
      ? window.__SSP3_WS_CAPTURE__
      : [];

    const output = {
      page: window.location.href,
      title: document.title,
      exportedAt: new Date().toISOString(),
      frames: frames.slice(-MAX_CAPTURE_FRAMES)
    };

    const json = JSON.stringify(output, null, 2);

    try {
      navigator.clipboard
        .writeText(json)
        .then(() => {
          console.log(
            `SSP3 capture copied to clipboard. frames=${output.frames.length}`
          );
        })
        .catch(() => {
          try {
            copy(json);
            console.log(
              `SSP3 capture copied to clipboard. frames=${output.frames.length}`
            );
          } catch {
            console.log(json);
          }
        });
    } catch {
      try {
        copy(json);
        console.log(
          `SSP3 capture copied to clipboard. frames=${output.frames.length}`
        );
      } catch {
        console.log(json);
      }
    }

    return output;
  };

  function emit(type, payload = {}) {
    try {
      window.postMessage(
        {
          namespace: PAGE_NAMESPACE,
          token,
          type,
          payload,
          ts: Date.now()
        },
        targetOrigin
      );
    } catch {
      // Never interfere with the page WebSocket.
    }
  }

  function capture(record) {
    try {
      const frames = window.__SSP3_WS_CAPTURE__;

      if (!Array.isArray(frames)) {
        return;
      }

      frames.push({
        time: Date.now(),
        ...record
      });

      while (frames.length > MAX_CAPTURE_FRAMES) {
        frames.shift();
      }
    } catch {
      // Capture errors must never affect the page.
    }
  }

  function consumeQuota() {
    const now = Date.now();

    if (now - quotaStartedAt >= 1000) {
      quotaStartedAt = now;
      framesInQuota = 0;
    }

    if (framesInQuota >= MAX_FRAMES_PER_SECOND) {
      return false;
    }

    framesInQuota += 1;
    return true;
  }

  function sanitizeSocketUrl(value) {
    try {
      const parsed = new URL(String(value), window.location.href);
      return `${parsed.protocol}//${parsed.host}${parsed.pathname}`;
    } catch {
      return String(value || "").slice(0, 1000);
    }
  }

  function bytesToHex(bytes) {
    let output = "";

    for (let index = 0; index < bytes.length; index += 1) {
      output += bytes[index].toString(16).padStart(2, "0");
    }

    return output;
  }

  function bytesToBase64(bytes) {
    let binary = "";
    const chunkSize = 0x8000;

    for (let index = 0; index < bytes.length; index += chunkSize) {
      const chunk = bytes.subarray(index, index + chunkSize);
      binary += String.fromCharCode.apply(null, chunk);
    }

    return btoa(binary);
  }

  function decodeUtf8(bytes) {
    try {
      return new TextDecoder("utf-8", {
        fatal: false
      }).decode(bytes);
    } catch {
      return "";
    }
  }

  async function decodeFrame(data) {
    if (typeof data === "string") {
      if (!data || data.length > MAX_TEXT_LENGTH) {
        return null;
      }

      return {
        dataType: "string",
        text: data,
        byteLength: new TextEncoder().encode(data).byteLength,
        hex: null,
        base64: null,
        decimal: null
      };
    }

    let bytes = null;
    let dataType = "";

    if (data instanceof ArrayBuffer) {
      bytes = new Uint8Array(data);
      dataType = "arraybuffer";
    } else if (ArrayBuffer.isView(data)) {
      bytes = new Uint8Array(
        data.buffer,
        data.byteOffset,
        data.byteLength
      );

      dataType =
        String(data.constructor?.name || "typedarray").toLowerCase();
    } else if (data instanceof Blob) {
      const buffer = await data.arrayBuffer();
      bytes = new Uint8Array(buffer);
      dataType = "blob";
    }

    if (
      !bytes ||
      bytes.byteLength <= 0 ||
      bytes.byteLength > MAX_BINARY_BYTES
    ) {
      return null;
    }

    return {
      dataType,
      text: decodeUtf8(bytes),
      byteLength: bytes.byteLength,
      hex: bytesToHex(bytes),
      base64: bytesToBase64(bytes),
      decimal: Array.from(bytes.slice(0, 500))
    };
  }

  function queueFrame(socket, data, direction) {
    const meta = socketMetadata.get(socket);

    if (!meta || !consumeQuota()) {
      return;
    }

    if (meta.queueDepth >= MAX_SOCKET_QUEUE) {
      meta.droppedFrames += 1;

      capture({
        socketId: meta.socketId,
        url: meta.url,
        direction: "meta",
        dataType: "queue-overflow",
        byteLength: 0,
        droppedFrames: meta.droppedFrames
      });

      return;
    }

    const arrivalNumber = ++meta.arrivalCounter;
    const receivedAt = Date.now();

    meta.queueDepth += 1;

    /*
     * Every socket owns a serial promise chain. This is necessary because
     * Blob decoding is asynchronous. Without this queue, Socket.IO's
     * placeholder can be delivered after its binary attachment.
     */
    meta.decodeChain = meta.decodeChain
      .then(async () => {
        const decoded = await decodeFrame(data);

        if (!decoded) {
          return;
        }

        meta.processedCounter += 1;
        meta.lastFrameAt = receivedAt;

        const isBinary = decoded.dataType !== "string";

        const record = {
          socketId: meta.socketId,
          url: meta.url,
          protocol: socket.protocol || meta.protocol || "",
          direction,
          dataType: decoded.dataType,
          byteLength: decoded.byteLength,
          frameNumber: arrivalNumber,
          processedNumber: meta.processedCounter,
          receivedAt,
          text: decoded.text
            ? String(decoded.text).slice(0, MAX_TEXT_LENGTH)
            : "",
          hex: decoded.hex,
          base64: decoded.base64,
          decimal: decoded.decimal
        };

        capture(record);

        emit("WS_MESSAGE", {
          socketId: record.socketId,
          url: record.url,
          protocol: record.protocol,
          direction: record.direction,
          dataType: record.dataType,
          byteLength: record.byteLength,
          frameNumber: record.frameNumber,
          processedNumber: record.processedNumber,
          receivedAt: record.receivedAt,
          text: record.text,
          isBinary,
          hex: isBinary ? record.hex : null,
          base64: isBinary ? record.base64 : null,
          decimal: isBinary ? record.decimal : null
        });
      })
      .catch((error) => {
        capture({
          socketId: meta.socketId,
          url: meta.url,
          direction,
          dataType: "decode-error",
          byteLength: 0,
          frameNumber: arrivalNumber,
          receivedAt,
          error: error?.message || String(error)
        });
      })
      .finally(() => {
        meta.queueDepth = Math.max(0, meta.queueDepth - 1);
      });
  }

  function attachSocket(socket, url) {
    const meta = {
      socketId:
        `ws_${Date.now().toString(36)}_` +
        `${(++socketCounter).toString(36)}`,
      url: sanitizeSocketUrl(url),
      protocol: "",
      createdAt: Date.now(),
      openedAt: 0,
      lastFrameAt: 0,
      arrivalCounter: 0,
      processedCounter: 0,
      queueDepth: 0,
      droppedFrames: 0,
      decodeChain: Promise.resolve()
    };

    socketMetadata.set(socket, meta);

    capture({
      socketId: meta.socketId,
      url: meta.url,
      direction: "meta",
      dataType: "socket-created",
      text: "",
      byteLength: 0
    });

    socket.addEventListener("open", () => {
      meta.openedAt = Date.now();
      meta.protocol = socket.protocol || "";

      capture({
        socketId: meta.socketId,
        url: meta.url,
        protocol: meta.protocol,
        direction: "meta",
        dataType: "socket-open",
        text: "",
        byteLength: 0
      });

      emit("WS_OPEN", {
        socketId: meta.socketId,
        url: meta.url,
        protocol: meta.protocol,
        extensions: socket.extensions || "",
        binaryType: socket.binaryType || "",
        openedAt: meta.openedAt
      });
    });

    socket.addEventListener("message", (event) => {
      queueFrame(socket, event.data, "incoming");
    });

    socket.addEventListener("close", (event) => {
      capture({
        socketId: meta.socketId,
        url: meta.url,
        protocol: socket.protocol || meta.protocol || "",
        direction: "meta",
        dataType: "socket-close",
        text: String(event.reason || ""),
        byteLength: 0,
        code: event.code,
        clean: Boolean(event.wasClean),
        frameCount: meta.arrivalCounter,
        droppedFrames: meta.droppedFrames
      });

      emit("WS_CLOSE", {
        socketId: meta.socketId,
        url: meta.url,
        protocol: socket.protocol || meta.protocol || "",
        code: event.code,
        reason: String(event.reason || "").slice(0, 500),
        clean: Boolean(event.wasClean),
        frameCount: meta.arrivalCounter,
        droppedFrames: meta.droppedFrames,
        lifetimeMs: Date.now() - meta.createdAt
      });
    });

    socket.addEventListener("error", () => {
      capture({
        socketId: meta.socketId,
        url: meta.url,
        protocol: socket.protocol || meta.protocol || "",
        direction: "meta",
        dataType: "socket-error",
        text: "",
        byteLength: 0,
        frameCount: meta.arrivalCounter
      });

      emit("WS_ERROR", {
        socketId: meta.socketId,
        url: meta.url,
        protocol: socket.protocol || meta.protocol || "",
        frameCount: meta.arrivalCounter
      });
    });

    const nativeSend = socket.send;

    socket.send = function patchedSend(data) {
      queueFrame(socket, data, "outgoing");
      return Reflect.apply(nativeSend, this, [data]);
    };

    return socket;
  }

  function HookedWebSocket(url, protocols) {
    const socket =
      protocols === undefined
        ? new OriginalWebSocket(url)
        : new OriginalWebSocket(url, protocols);

    return attachSocket(socket, url);
  }

  HookedWebSocket.prototype = OriginalWebSocket.prototype;

  try {
    Object.setPrototypeOf(HookedWebSocket, OriginalWebSocket);
  } catch {
    // Non-critical.
  }

  for (const key of ["CONNECTING", "OPEN", "CLOSING", "CLOSED"]) {
    try {
      Object.defineProperty(HookedWebSocket, key, {
        value: OriginalWebSocket[key],
        enumerable: true,
        configurable: false,
        writable: false
      });
    } catch {
      // Non-critical.
    }
  }

  try {
    Object.defineProperty(HookedWebSocket, "name", {
      value: "WebSocket",
      configurable: true
    });
  } catch {
    // Non-critical.
  }

  try {
    Object.defineProperty(HookedWebSocket, "toString", {
      value: () => OriginalWebSocket.toString(),
      configurable: true
    });
  } catch {
    // Non-critical.
  }

  window.WebSocket = HookedWebSocket;

  emit("HOOK_READY", {
    href: window.location.href,
    hostname: window.location.hostname,
    installedAt: Date.now(),
    captureEnabled: true,
    orderedDecoding: true
  });

  console.log(
    "%cSSP3 WebSocket capture active with ordered decoding.",
    "color:#00d084;font-weight:bold"
  );
})();