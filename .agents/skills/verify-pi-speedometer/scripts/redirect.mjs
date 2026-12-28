const PROVIDER = process.env.VERIFY_PROVIDER_URL;
const REDIRECTED = /^https:\/\/(?:api\.anthropic\.com|api\.fireworks\.ai|openrouter\.ai)(\/.*)$/;

let real = globalThis.fetch;
const redirecting = (input, init) => {
	const url = String(input?.url ?? input);
	const path = url.match(REDIRECTED)?.[1];
	if (path) return real(PROVIDER + path, init);
	if (url.startsWith(PROVIDER)) return real(input, init);
	return Promise.reject(new Error(`verify-pi-speedometer blocked ${url}`));
};
// Pi installs its own fetch during startup.
Object.defineProperty(globalThis, "fetch", {
	configurable: true,
	get: () => redirecting,
	set: (value) => {
		if (value !== redirecting) real = value;
	},
});
