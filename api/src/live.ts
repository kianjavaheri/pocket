import { DurableObject } from "cloudflare:workers";
import type { Device, DeviceInfo, DeviceKind, DeviceNow, FromHub, ToHub } from "../../shared/devices.ts";

/** Clients send a "ping" twice a minute (once a minute from a hidden tab). Quiet for longer: it's gone, or asleep. */
const QUIET_MS = 100_000;
const MAX_MESSAGE = 512_000;

/** Kept with a socket, so it's still there after the hub slept. */
interface Seat {
	device: DeviceInfo;
	now: DeviceNow | null;
	since: number;
}

const text = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : "");
const kindOf = (v: unknown): DeviceKind => (v === "phone" || v === "computer" ? v : "browser");
const nowOf = (v: unknown): DeviceNow | null => {
	if (!v || typeof v !== "object") return null;
	const { title, playing } = v as Partial<DeviceNow>;
	return { title: text(title, 200), playing: playing === true };
};

/**
 * One per user: holds a WebSocket for every open Pocket client (phone, desktop, browser tabs). It pings them when
 * the user's data changes so they refetch (that message carries no data), keeps the list of devices that are open,
 * and passes messages between them for playing on another device. Uses hibernation, so idle sockets cost nothing.
 */
export class LiveHub extends DurableObject<Env> {
	async fetch(req: Request): Promise<Response> {
		if (req.headers.get("upgrade") !== "websocket") return new Response("Expected WebSocket", { status: 426 });
		const pair = new WebSocketPair();
		const client = (new URL(req.url).searchParams.get("client") ?? "").slice(0, 100);
		this.ctx.acceptWebSocket(pair[1], client ? [client] : []);
		// Answer keep-alive pings without waking the object.
		this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
		return new Response(null, { status: 101, webSocket: pair[0] });
	}

	/** Tell every connected client (except the one that made the change) to refresh. */
	notify(from: string, what: string) {
		for (const ws of this.ctx.getWebSockets()) {
			if (from && this.ctx.getTags(ws).includes(from)) continue;
			this.send(ws, { type: "changed", what });
		}
	}

	/** A comment on a shared song, for every device that's open (older apps don't know about these). */
	comment(news: Omit<Extract<FromHub, { type: "comment" }>, "type">) {
		for (const ws of this.ctx.getWebSockets()) if (ws.deserializeAttachment()) this.send(ws, { type: "comment", ...news });
	}

	webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer) {
		if (typeof raw !== "string" || raw.length > MAX_MESSAGE) return;
		let m: ToHub;
		try {
			m = JSON.parse(raw) as ToHub;
		} catch {
			return;
		}
		if (!m || typeof m !== "object") return;
		const seat = ws.deserializeAttachment() as Seat | null;
		if (m.type === "hello") {
			const d = (m.device ?? {}) as Partial<DeviceInfo>;
			const device = { id: text(d.id, 60), name: text(d.name, 60) || "Pocket", kind: kindOf(d.kind) };
			ws.serializeAttachment({ device, now: nowOf(m.now), since: Date.now() } satisfies Seat);
			this.tellDevices();
		} else if (!seat) {
			return;
		} else if (m.type === "now") {
			ws.serializeAttachment({ ...seat, now: nowOf(m.now) } satisfies Seat);
			this.tellDevices();
		} else if (m.type === "who") {
			this.send(ws, { type: "devices", devices: this.devices() });
		} else if (m.type === "to") {
			const client = text(m.client, 100);
			const to = client ? this.ctx.getWebSockets(client).filter((x) => this.isHere(x)) : [];
			for (const x of to) this.send(x, { type: "from", client: this.ctx.getTags(ws)[0] ?? "", msg: m.msg });
			if (!to.length) this.send(ws, { type: "gone", client });
		}
	}

	webSocketClose(ws: WebSocket, code: number) {
		try {
			ws.close(code === 1005 || code === 1006 ? 1000 : code, "bye");
		} catch {
			// Already closed.
		}
		if (ws.deserializeAttachment()) this.tellDevices(ws);
	}

	webSocketError(ws: WebSocket) {
		if (ws.deserializeAttachment()) this.tellDevices(ws);
	}

	private isHere(ws: WebSocket): boolean {
		const seat = ws.deserializeAttachment() as Seat | null;
		if (!seat || ws.readyState !== WebSocket.OPEN) return false;
		return Date.now() - Math.max(seat.since, this.ctx.getWebSocketAutoResponseTimestamp(ws)?.getTime() ?? 0) < QUIET_MS;
	}

	private devices(except?: WebSocket): Device[] {
		return this.ctx
			.getWebSockets()
			.filter((ws) => ws !== except && this.isHere(ws))
			.map((ws) => {
				const { device, now } = ws.deserializeAttachment() as Seat;
				return { ...device, client: this.ctx.getTags(ws)[0] ?? "", now };
			});
	}

	/** Older apps never said hello, and get no lists. */
	private tellDevices(except?: WebSocket) {
		const devices = this.devices(except);
		for (const ws of this.ctx.getWebSockets()) {
			if (ws !== except && ws.deserializeAttachment()) this.send(ws, { type: "devices", devices });
		}
	}

	private send(ws: WebSocket, m: FromHub) {
		try {
			ws.send(JSON.stringify(m));
		} catch {
			// Socket already closing.
		}
	}
}

export const hubFor = (ctx: object, userId: string) => (ctx as ExecutionContext).exports.LiveHub.getByName(userId);
