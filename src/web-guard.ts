// The address guard of the front session's web tools. A fetch may reach public
// hosts only: the daemon's own API, the browser's live view and whatever else
// listens on this machine or its network must stay out of reach of a URL that a
// model, or a page it read, came up with. No Pi imports here.
//
// What the guard checks: the scheme (http and https only), the host name
// (localhost and its subdomains), and every address the name resolves to. Any
// blocked address refuses the whole name. Redirects are followed by hand and
// every hop is checked again.
//
// What remains open, and how far it is closed: a name can resolve to a public
// address for the check and to a private one for the connection (DNS rebinding).
// For plain http the request goes to the checked address itself, with the name
// in the Host header, so there is no second lookup. For https the request must
// go to the name, because the certificate is checked against it, so fetch looks
// the name up again. A rebinding name then reaches an internal service only if
// that service presents a valid certificate for the attacker's name, which
// internal services do not have, so the TLS handshake fails. When the daemon
// sends its requests through an HTTP proxy (HTTPS_PROXY and the like), the proxy
// does the lookup for https and this guard cannot see what it connects to.

import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

export class BlockedUrlError extends Error {}

/** Looks a host name up and returns every address it has. */
export type Resolver = (host: string) => Promise<string[]>;

export interface GuardOptions {
	/** Defaults to the system resolver. */
	resolve?: Resolver;
	/**
	 * Lets an address through that the guard would block. Only tests set it, to reach a
	 * server on 127.0.0.1 on purpose. The default lets nothing blocked through.
	 */
	allow?: (address: string) => boolean;
}

export const MAX_REDIRECTS = 5;

const systemResolver: Resolver = async (host) => (await lookup(host, { all: true, verbatim: true })).map((entry) => entry.address);

function ipv4Parts(address: string): number[] | undefined {
	const parts = address.split(".").map(Number);
	return parts.length === 4 && parts.every((part) => Number.isInteger(part) && part >= 0 && part <= 255) ? parts : undefined;
}

function blockedIpv4(address: string): boolean {
	const parts = ipv4Parts(address);
	if (!parts) return true;
	const [a = 0, b = 0, c = 0] = parts;
	return (
		a === 0 || // unspecified, "this network"
		a === 10 || // private
		(a === 100 && b >= 64 && b <= 127) || // CGNAT, 100.64.0.0/10
		a === 127 || // loopback
		(a === 169 && b === 254) || // link-local, cloud metadata services
		(a === 172 && b >= 16 && b <= 31) || // private
		(a === 192 && b === 0 && c === 0) || // IETF protocol assignments
		(a === 192 && b === 168) || // private
		(a === 198 && (b === 18 || b === 19)) || // benchmarking
		a >= 224 // multicast, reserved, broadcast
	);
}

/** The eight 16-bit groups of an IPv6 address, or undefined when it is not one. */
function ipv6Groups(address: string): number[] | undefined {
	let text = address.toLowerCase().replace(/%.*$/, "");
	// A dotted IPv4 tail, as in ::ffff:127.0.0.1, becomes two groups.
	const tail = text.match(/(\d+\.\d+\.\d+\.\d+)$/);
	if (tail?.[1]) {
		const parts = ipv4Parts(tail[1]);
		if (!parts) return undefined;
		const [a = 0, b = 0, c = 0, d = 0] = parts;
		text = `${text.slice(0, -tail[1].length)}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
	}
	const halves = text.split("::");
	if (halves.length > 2) return undefined;
	const head = halves[0] ? halves[0].split(":") : [];
	const rest = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
	const missing = 8 - head.length - rest.length;
	if (halves.length === 1 ? missing !== 0 : missing < 1) return undefined;
	const groups = [...head, ...Array<string>(halves.length === 2 ? missing : 0).fill("0"), ...rest].map((group) =>
		/^[0-9a-f]{1,4}$/.test(group) ? Number.parseInt(group, 16) : Number.NaN,
	);
	return groups.every((group) => !Number.isNaN(group)) ? groups : undefined;
}

const embeddedIpv4 = (high: number, low: number) => `${high >> 8}.${high & 255}.${low >> 8}.${low & 255}`;

function blockedIpv6(address: string): boolean {
	const g = ipv6Groups(address);
	if (!g) return true;
	const [g0 = 0, g1 = 0, g2 = 0, g3 = 0, g4 = 0, g5 = 0, g6 = 0, g7 = 0] = g;
	const zeroTo = (n: number) => g.slice(0, n).every((group) => group === 0);
	if (zeroTo(8)) return true; // unspecified ::
	if (zeroTo(7) && g7 === 1) return true; // loopback ::1
	if (zeroTo(5) && g5 === 0xffff) return blockedIpv4(embeddedIpv4(g6, g7)); // IPv4-mapped ::ffff:a.b.c.d
	if (zeroTo(6)) return blockedIpv4(embeddedIpv4(g6, g7)); // IPv4-compatible ::a.b.c.d (deprecated)
	if (g0 === 0x64 && g1 === 0xff9b && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0) return blockedIpv4(embeddedIpv4(g6, g7)); // NAT64
	if (g0 === 0x2002) return blockedIpv4(embeddedIpv4(g1, g2)); // 6to4 carries an IPv4 address
	if ((g0 & 0xfe00) === 0xfc00) return true; // unique local fc00::/7
	if ((g0 & 0xffc0) === 0xfe80) return true; // link-local fe80::/10
	if ((g0 & 0xffc0) === 0xfec0) return true; // site-local fec0::/10 (deprecated)
	if ((g0 & 0xff00) === 0xff00) return true; // multicast
	return false;
}

/** Whether an address is one a fetch must not reach: loopback, private, link-local, unique local, CGNAT, unspecified and the like. Anything that is not an address is blocked too. */
export function isBlockedAddress(address: string): boolean {
	const bare = address.replace(/^\[|\]$/g, "");
	const family = isIP(bare.replace(/%.*$/, ""));
	if (family === 4) return blockedIpv4(bare);
	if (family === 6) return blockedIpv6(bare);
	return true;
}

/** Names that mean this machine whatever the resolver says. */
export function isBlockedHostName(host: string): boolean {
	const name = host.toLowerCase().replace(/\.$/, "");
	return name === "localhost" || name.endsWith(".localhost") || name === "ip6-localhost" || name === "ip6-loopback";
}

export interface CheckedUrl {
	url: URL;
	/** The address the request may connect to: one the guard checked. */
	address: string;
}

/** Checks one URL. Throws a BlockedUrlError that says why when it may not be fetched. */
export async function checkUrl(raw: string | URL, options: GuardOptions = {}): Promise<CheckedUrl> {
	let url: URL;
	try {
		url = new URL(raw);
	} catch {
		throw new BlockedUrlError(`Not a valid URL: ${String(raw).slice(0, 200)}`);
	}
	if (url.protocol !== "http:" && url.protocol !== "https:") throw new BlockedUrlError(`Only http and https URLs can be fetched, not ${url.protocol}`);
	if (url.username || url.password) throw new BlockedUrlError("URLs with a user name or password are not fetched.");
	const allowed = (address: string) => !isBlockedAddress(address) || (options.allow?.(address) ?? false);
	const host = url.hostname.replace(/^\[|\]$/g, "");
	if (isIP(host)) {
		if (!allowed(host)) throw new BlockedUrlError(`${host} is a local or private address and is not fetched.`);
		return { url, address: host };
	}
	if (isBlockedHostName(host) && !(options.allow?.(host) ?? false)) throw new BlockedUrlError(`${host} is this machine and is not fetched.`);
	let addresses: string[];
	try {
		addresses = await (options.resolve ?? systemResolver)(host);
	} catch (error) {
		throw new BlockedUrlError(`Could not resolve ${host}: ${error instanceof Error ? error.message : String(error)}`);
	}
	if (addresses.length === 0) throw new BlockedUrlError(`${host} has no address.`);
	const blocked = addresses.find((address) => !allowed(address));
	if (blocked) throw new BlockedUrlError(`${host} resolves to ${blocked}, a local or private address, and is not fetched.`);
	return { url, address: addresses[0] as string };
}

/** The URL a request is sent to: for plain http the checked address itself, so nothing is looked up twice. */
function connectUrl(checked: CheckedUrl): { url: string; host?: string } {
	if (checked.url.protocol !== "http:" || isIP(checked.url.hostname.replace(/^\[|\]$/g, ""))) return { url: checked.url.href };
	const pinned = new URL(checked.url.href);
	pinned.hostname = isIP(checked.address) === 6 ? `[${checked.address}]` : checked.address;
	return { url: pinned.href, host: checked.url.host };
}

export interface GuardedFetchOptions extends GuardOptions {
	signal?: AbortSignal;
	headers?: Record<string, string>;
	/** Defaults to the global fetch. */
	fetch?: typeof fetch;
}

export interface GuardedResponse {
	response: Response;
	/** The URL the response came from, after redirects. */
	url: URL;
}

/**
 * GETs a URL, following at most MAX_REDIRECTS redirects by hand and checking every hop
 * with checkUrl. Throws a BlockedUrlError for a URL or redirect that may not be fetched.
 */
export async function guardedFetch(raw: string, options: GuardedFetchOptions = {}): Promise<GuardedResponse> {
	const send = options.fetch ?? fetch;
	let current: string | URL = raw;
	for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
		const checked = await checkUrl(current, options);
		const target = connectUrl(checked);
		const response = await send(target.url, {
			redirect: "manual",
			...(options.signal ? { signal: options.signal } : {}),
			headers: { ...options.headers, ...(target.host ? { host: target.host } : {}) },
		});
		const location = response.headers.get("location");
		if (response.status >= 300 && response.status < 400 && location) {
			await response.body?.cancel().catch(() => {});
			try {
				current = new URL(location, checked.url);
			} catch {
				throw new BlockedUrlError(`The page redirects to an invalid URL: ${location.slice(0, 200)}`);
			}
			continue;
		}
		return { response, url: checked.url };
	}
	throw new BlockedUrlError(`More than ${MAX_REDIRECTS} redirects.`);
}
