// Starts the miner's worker. The page's policy requires Trusted Types, so the browser takes a
// worker's address only from the policy made here, and this policy knows one address.

const ADDRESS = new URL("../workers/miner.js", import.meta.url).href;

/** The policy, made on first use. A host that refuses the name leaves the plain address. */
let policy;
function address() {
  if (policy === undefined) {
    try {
      policy = globalThis.trustedTypes?.createPolicy("miner", { createScriptURL: () => ADDRESS }) ?? null;
    } catch {
      policy = null;
    }
  }
  return policy ? policy.createScriptURL("") : ADDRESS;
}

/** @returns {Worker} Throws where a worker cannot run. */
export function startMinerWorker() {
  return new Worker(address(), { type: "module" });
}
