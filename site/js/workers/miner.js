// Mines off the main thread, so the page stays smooth. The work itself is in lib/miner.js.

import { createMiningLoop } from "../lib/miner.js";

// A message to ourselves is the quickest way to let a waiting "pause" in between slices.
const channel = new MessageChannel();
const queue = [];
channel.port1.onmessage = () => queue.shift()?.();

const handle = createMiningLoop({
  send: (message) => self.postMessage(message),
  defer: (fn) => {
    queue.push(fn);
    channel.port2.postMessage(0);
  },
  now: () => performance.now(),
});

self.onmessage = (event) => handle(event.data);
