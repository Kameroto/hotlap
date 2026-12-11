import { isIP } from "node:net";
import { isAbsolute } from "node:path";

function normalizeAddress(address: string) {
  return isIP(address) === 6 ? new URL(`http://[${address}]`).hostname.slice(1, -1) : address;
}

export function refreshTarget(database: string, connectionUrl: string | undefined, expectedServerAddress?: string) {
  if (!connectionUrl) throw new Error("Set HOTLAP_CATALOGUE_REFRESH_URL explicitly.");
  const url = new URL(connectionUrl);
  const socket = url.searchParams.get("host");
  if (!["postgres:", "postgresql:"].includes(url.protocol) ||
      !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) ||
      !url.username || url.hash || decodeURIComponent(url.pathname) !== `/${database}` ||
      [...url.searchParams.keys()].some(key => key !== "host") ||
      (socket !== null && (!isAbsolute(socket) || url.searchParams.getAll("host").length !== 1))) {
    throw new Error("Use an explicit local PostgreSQL URL for the confirmed database, optionally with a Unix socket directory.");
  }
  if (expectedServerAddress !== undefined &&
      (socket !== null || !isIP(expectedServerAddress) || expectedServerAddress.includes("%"))) {
    throw new Error("HOTLAP_CATALOGUE_REFRESH_EXPECTED_SERVER_ADDRESS requires a TCP target and a literal IP address.");
  }

  const host = socket ?? (url.hostname === "[::1]" ? "::1" : "127.0.0.1");
  return {
    host,
    port: Number(url.port || 5432),
    database,
    user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password),
    serverAddress: socket === null ? normalizeAddress(expectedServerAddress ?? host) : null,
  };
}

export function assertRefreshIdentity(
  target: ReturnType<typeof refreshTarget>,
  identity: { name: string; role: string; address: string | null; port: number | null } | undefined,
) {
  if (identity?.name !== target.database || identity.role !== target.user ||
      (identity.address === null ? null : normalizeAddress(identity.address)) !== target.serverAddress ||
      identity.port !== (target.serverAddress === null ? null : target.port)) {
    throw new Error("Connected database identity did not match the explicit local target.");
  }
}
