/**
 * Checks TRUST_PROXY_HOPS on a deployed backend, from the outside.
 *
 *   node deployment/scripts/check-client-ip.js https://your-api.onrender.com
 *
 * Every visitor should have their own rate limit. The backend finds a visitor's
 * address by counting back through the proxies in front of it, so the count has
 * to be right:
 *   - too low:  a proxy is taken for the visitor, and strangers share one limit
 *   - too high: a visitor can send a fake address and get a fresh limit each time
 *
 * It sends empty chat messages, which are refused before the AI or the database
 * is used, and reads the "remaining" counter in the replies. It uses up this
 * machine's chat limit for 15 minutes.
 */
const base = process.argv[2]?.replace(/\/+$/, "");
if (!base) {
  console.error("Usage: node check-client-ip.js <backend url>");
  process.exit(1);
}

const http = require(base.startsWith("https:") ? "https" : "http");

/** A new connection each time (`agent: false`), so requests can arrive through different proxies. */
function remaining(headers = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      `${base}/api/v1/ai/chat`,
      {
        method: "POST",
        agent: false,
        timeout: 90_000, // a sleeping free host needs about a minute to wake
        headers: { "content-type": "application/json", "content-length": 2, ...headers },
      },
      (res) => {
        res.resume();
        const value = res.headers["ratelimit-remaining"];
        if (value === undefined) reject(new Error(`No rate limit header in the reply (HTTP ${res.statusCode}).`));
        else resolve(Number(value));
      }
    );
    req.on("timeout", () => req.destroy(new Error("No reply in 90 seconds.")));
    req.on("error", reject);
    req.end("{}");
  });
}

/** One counter goes down by exactly 1 each time. Anything else means a second counter. */
const isOneCounter = (values) => values.every((v, i) => i === 0 || v === values[i - 1] - 1);

(async () => {
  const plain = [];
  for (let i = 0; i < 8; i++) plain.push(await remaining());
  const last = plain[plain.length - 1];
  const faked = [last];
  for (let i = 1; i <= 4; i++) faked.push(await remaining({ "x-forwarded-for": `203.0.113.${i}` }));
  console.log("Same visitor:       ", plain.join(" "));
  console.log("With a fake address:", faked.slice(1).join(" "));

  if (last <= 4) console.log("UNCLEAR: this machine's limit is nearly used up. Try again in 15 minutes.");
  else if (!isOneCounter(plain)) console.log("TOO LOW: one visitor got several counters. Raise TRUST_PROXY_HOPS by 1.");
  else if (!isOneCounter(faked)) console.log("TOO HIGH: a fake address got its own counter. Lower TRUST_PROXY_HOPS by 1.");
  else {
    console.log("LOOKS RIGHT: one visitor, one counter, and a fake address changes nothing.");
    console.log("Confirm it: run this again from another network, such as a phone hotspot. It must start at 19.");
    console.log("If it carries on from the numbers above, two visitors share a counter: raise TRUST_PROXY_HOPS by 1.");
  }
})().catch((err) => {
  console.error("Could not check:", err.message);
  process.exit(1);
});
