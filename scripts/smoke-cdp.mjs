import assert from "node:assert/strict";

const port = Number(process.argv[2] ?? "9222");
const viewport = parseViewport(process.argv[3]);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function waitFor(read, label) {
  const limit = Date.now() + 45_000;
  while (Date.now() < limit) {
    const value = await read();
    if (value) return value;
    await sleep(90);
  }
  throw new Error(`Timed out waiting for ${label}.`);
}

let lastDiscovery;
const page = await waitFor(async () => {
  try {
    const targets = await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(1200) })
      .then((response) => response.json());
    lastDiscovery = targets.map(({ type, url }) => ({ type, url }));
    return targets.find(({ type, url }) => type === "page" && /tauri|127\.0\.0\.1|localhost/.test(url));
  } catch (error) {
    lastDiscovery = String(error.cause ?? error);
    return null;
  }
}, "the application target").catch((error) => {
  throw new Error(`${error.message} Last discovery: ${JSON.stringify(lastDiscovery)}`, { cause: error });
});

const socket = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((resolve, reject) => {
  socket.addEventListener("open", resolve, { once: true });
  socket.addEventListener("error", reject, { once: true });
});

let nextId = 0;
const pending = new Map();
const externalRequests = new Set();
socket.addEventListener("message", ({ data }) => {
  const message = JSON.parse(data);
  if (message.id !== undefined) {
    const reply = pending.get(message.id);
    if (reply !== undefined) {
      pending.delete(message.id);
      if (message.error) reply.reject(new Error(JSON.stringify(message.error)));
      else reply.resolve(message.result);
    }
  }
  if (message.method === "Network.requestWillBeSent") {
    const url = new URL(message.params.request.url);
    if (/^https?:$/.test(url.protocol) && !["127.0.0.1", "localhost", "tauri.localhost"].includes(url.hostname)) {
      externalRequests.add(url.origin);
    }
  }
});
function call(method, params = {}) {
  const id = ++nextId;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    socket.send(JSON.stringify({ id, method, params }));
  });
}
async function evaluate(expression) {
  const value = await call("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true, userGesture: true });
  if (value.exceptionDetails !== undefined) throw new Error(value.exceptionDetails.exception?.description ?? value.exceptionDetails.text);
  return value.result.value;
}
function element(testId) {
  return `document.querySelector(${JSON.stringify(`[data-testid="${testId}"]`)})`;
}
const visible = (testId) => waitFor(async () => {
  try {
    return await evaluate(`!!${element(testId)}?.getClientRects().length`);
  } catch (error) {
    if (!/Cannot find default execution context|Execution context was destroyed/.test(error.message)) throw error;
    return false;
  }
}, testId);
async function press(testId) {
  await visible(testId);
  await evaluate(`(() => {
    const target = ${element(testId)};
    target.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    target.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
  })()`);
}
try {
  if (viewport !== null) {
    await call("Emulation.setDeviceMetricsOverride", {
      width: viewport.width,
      height: viewport.height,
      deviceScaleFactor: 1,
      mobile: false,
    });
    assert.deepEqual(await evaluate("({ width: window.innerWidth, height: window.innerHeight })"), viewport,
      "The browser did not apply the requested CSS viewport.");
  }
  if (await evaluate("document.hidden")) {
    throw new Error("The CDP application target is hidden. Bring it to the foreground to verify audio playback.");
  }
  await call("Network.enable");
  await visible("campaign-title");
  await evaluate(`(() => {
    window.__sanguoSounds = 0;
    const start = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (...args) {
      window.__sanguoSounds += 1;
      return start.apply(this, args);
    };
  })()`);
  await press("choose-scen_guandu_200");
  await press("launch-campaign");
  await press("recommended-first-command");
  await waitFor(() => evaluate(`${element("save-status")}?.textContent.includes("명령 1개")`), "first autosave");
  await press("city-node-city_luoyang");
  await press("march-command");
  await visible("hex-map");
  await waitFor(() => evaluate("window.__sanguoSounds >= 2"), "bundled audio decoded and started");
  await call("Page.reload");
  await press("continue-game");
  await visible("hex-map");
  assert.deepEqual([...externalRequests], []);
  const dimensions = viewport === null ? "" : ` at ${viewport.width}×${viewport.height}`;
  console.log(`PASS title, new campaign, playable command, battle, local audio and autosave reload${dimensions}`);
} finally {
  socket.close();
}

function parseViewport(value) {
  if (value === undefined) return null;
  const match = /^(\d+)x(\d+)$/.exec(value);
  assert.ok(match, `Viewport must be WIDTHxHEIGHT, got '${value}'.`);
  return { width: Number(match[1]), height: Number(match[2]) };
}
