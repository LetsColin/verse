const { test } = require("node:test");
const assert = require("node:assert/strict");
const net = require("node:net");
const { once } = require("node:events");
const { WebSocket } = require("ws");
const wsServer = require("../electron/ws-server.cjs");
const mobile = require("../electron/mobile-server.cjs");

async function unusedPort() {
	const server = net.createServer();
	server.listen(0, "127.0.0.1"); await once(server, "listening");
	const port = server.address().port;
	await new Promise((resolve) => server.close(resolve));
	return port;
}

test("WebSocket verlangt einen Schlüssel und blockiert Netzwerk-Lauschadressen", async (t) => {
	let error;
	wsServer.start("0.0.0.0:11444", { token: "a".repeat(48), onError: (s) => { error = s; } });
	assert.match(error, /nur lokal/);
	const port = await unusedPort(), token = "a".repeat(48);
	wsServer.start(`127.0.0.1:${port}`, { token });
	t.after(() => wsServer.stop());
	const unauthorized = new WebSocket(`ws://127.0.0.1:${port}/`);
	await assert.rejects(once(unauthorized, "open"), /401/);
	const client = new WebSocket(`ws://127.0.0.1:${port}/?token=${token}`);
	client.on("error", () => {});
	await once(client, "open");
	client.send(JSON.stringify({ type: "initialize" }));
	const reply = once(client, "message");
	client.send(JSON.stringify({ type: "ping" }));
	assert.equal(JSON.parse((await reply)[0].toString()).type, "pong");
	client.close(); await once(client, "close");
});

test("Handy-API schützt Anmeldung, Origin und Kopplungscode", async (t) => {
	const token = "a".repeat(48);
	await assert.rejects(mobile.start({ host: "0.0.0.0", token, port: 47800 }), /sicheren Schlüssel/);
	await assert.rejects(mobile.start({ host: "127.0.0.1", token: "weak", port: 47800 }), /sicheren Schlüssel/);
	const port = await unusedPort();
	await mobile.start({ host: "127.0.0.1", port, token, name: "Test", version: "1.0.1", lanUrls: () => [] });
	t.after(() => mobile.stop());
	const base = `http://127.0.0.1:${port}`;
	assert.equal((await fetch(`${base}/api/hello`)).status, 401);
	assert.equal((await fetch(`${base}/api/hello`, { headers: { Authorization: `Bearer ${token}`, Origin: "https://evil.example" } })).status, 403);
	assert.equal((await fetch(`${base}/api/hello`, { headers: { Authorization: `Bearer ${token}`, Origin: "capacitor://localhost" } })).status, 200);
	const pin = mobile.newPin();
	const pair = () => fetch(`${base}/api/pair`, { method: "POST", headers: { "Content-Type": "application/json", "X-Forwarded-Proto": "https" }, body: JSON.stringify({ pin: pin.code, app: true }) });
	const first = await pair();
	assert.equal(first.status, 200);
	assert.match(first.headers.get("set-cookie"), /Secure/);
	assert.equal((await pair()).status, 403);
});
