import { readFileSync } from "node:fs";

/**
 * A free loopback port below the kernel's ephemeral range: a server started on it a moment later never gets it
 * handed to another test's `Bun.serve({ port: 0 })` in between.
 */
export function freePort(): number {
  const low = ephemeralLow();
  const span = Math.min(2_000, low - 1024);
  const first = low - span;
  const offset = Math.floor(Math.random() * span);
  for (let i = 0; i < span; i++) {
    const port = first + ((offset + i) % span);
    try {
      const probe = Bun.serve({ hostname: "127.0.0.1", port, fetch: () => new Response() });
      void probe.stop(true);
      return probe.port ?? port;
    } catch {
      // Another process holds this one; try the next.
    }
  }
  throw new Error(`no free loopback port below ${low}`);
}

function ephemeralLow(): number {
  try {
    const [low, high] = readFileSync("/proc/sys/net/ipv4/ip_local_port_range", "utf8").trim().split(/\s+/).map(Number);
    if (low && high && low > 1024 && high <= 65535) return low;
  } catch {}
  // macOS and Windows default to 49152-65535.
  return 49152;
}
