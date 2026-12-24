// One shared passcode. Signing in sets a cookie signed with that passcode,
// so changing the passcode signs everyone out.

const COOKIE = "dictionary";
const LIFETIME = 180 * 24 * 60 * 60; // seconds
const encoder = new TextEncoder();

const hmacKey = (secret: string) =>
	crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, [
		"sign",
		"verify",
	]);

const toHex = (bytes: ArrayBuffer) =>
	[...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, "0")).join("");

const fromHex = (hex: string) =>
	new Uint8Array((hex.match(/../g) ?? []).map((pair) => Number.parseInt(pair, 16)));

const normalize = (passcode: string) => passcode.trim().toLowerCase();

export async function passcodeMatches(given: string, passcode: string) {
	// Comparing through HMAC keeps the check constant-time.
	const key = await hmacKey(passcode);
	const expected = await crypto.subtle.sign("HMAC", key, encoder.encode(normalize(passcode)));
	return crypto.subtle.verify("HMAC", key, expected, encoder.encode(normalize(given)));
}

export async function sessionCookie(passcode: string, secure: boolean) {
	const expires = String(Math.floor(Date.now() / 1000) + LIFETIME);
	const signature = await crypto.subtle.sign(
		"HMAC",
		await hmacKey(passcode),
		encoder.encode(`session:${expires}`),
	);
	return `${COOKIE}=${expires}.${toHex(signature)}; Path=/; Max-Age=${LIFETIME}; HttpOnly; SameSite=Lax${secure ? "; Secure" : ""}`;
}

export async function hasSession(request: Request, passcode: string) {
	const cookies = request.headers.get("Cookie") ?? "";
	const match = new RegExp(`(?:^|; )${COOKIE}=(\\d+)\\.([0-9a-f]{64})(?:;|$)`).exec(cookies);
	if (!match) {
		return false;
	}
	const [, expires, signature] = match;
	if (Number(expires) * 1000 < Date.now()) {
		return false;
	}
	return crypto.subtle.verify(
		"HMAC",
		await hmacKey(passcode),
		fromHex(signature),
		encoder.encode(`session:${expires}`),
	);
}
