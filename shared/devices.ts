// What Pocket on one device tells the others, over the live connection (api/src/live.ts, app/src/lib/live.ts).

export type DeviceKind = "phone" | "computer" | "browser";

export interface DeviceInfo {
	/** Stays the same between launches. */
	id: string;
	name: string;
	kind: DeviceKind;
}

/** The song a device has on, for the list of devices. */
export interface DeviceNow {
	title: string;
	playing: boolean;
}

/** One open Pocket. `client` is new every launch, and is where messages go. */
export interface Device extends DeviceInfo {
	client: string;
	now: DeviceNow | null;
}

export type ToHub =
	| { type: "hello"; device: DeviceInfo; now: DeviceNow | null }
	| { type: "now"; now: DeviceNow | null }
	/** Send me the list again. */
	| { type: "who" }
	/** Passed on as it is to one other device of this account. */
	| { type: "to"; client: string; msg: unknown };

export type FromHub =
	| { type: "changed"; what: string }
	| { type: "devices"; devices: Device[] }
	/** A listener commented on a shared song. */
	| { type: "comment"; id: string; trackId: string; title: string; name: string; text: string }
	| { type: "from"; client: string; msg: unknown }
	/** A message couldn't be passed on: that device isn't there anymore. */
	| { type: "gone"; client: string };
