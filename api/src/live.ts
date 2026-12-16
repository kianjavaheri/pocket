import { DurableObject } from "cloudflare:workers";

/**
 * One per user: holds a WebSocket for every open Pocket client (phone, desktop, browser tabs) and
 * pings them when the user's data changes so they refetch. Uses hibernation, so idle sockets cost
 * nothing. Messages carry no data; clients just refresh.
 */
export class LiveHub extends DurableObject<Env> {
	async fetch(req: Request): Promise<Response> {
		if (req.headers.get("upgrade") !== "websocket") return new Response("Expected WebSocket", { status: 426 });
		const pair = new WebSocketPair();
		const client = new URL(req.url).searchParams.get("client") ?? "";
		this.ctx.acceptWebSocket(pair[1], client ? [client] : []);
		// Answer keep-alive pings without waking the object.
		this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
		return new Response(null, { status: 101, webSocket: pair[0] });
	}

	/** Tell every connected client (except the one that made the change) to refresh. */
	notify(from: string, what: string) {
		const msg = JSON.stringify({ type: "changed", what });
		for (const ws of this.ctx.getWebSockets()) {
			if (from && this.ctx.getTags(ws).includes(from)) continue;
			try {
				ws.send(msg);
			} catch {
				// Socket already closing.
			}
		}
	}

	webSocketMessage() {}

	webSocketClose(ws: WebSocket, code: number) {
		try {
			ws.close(code === 1005 ? 1000 : code, "bye");
		} catch {
			// Already closed.
		}
	}
}

export const hubFor = (ctx: object, userId: string) => (ctx as ExecutionContext).exports.LiveHub.getByName(userId);
