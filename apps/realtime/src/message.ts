import { keyId } from "./key.ts";
import type { ClientMessage } from "@tetraboard/protocol";

export type Message =
  | Exclude<ClientMessage, { type: "enter" | "sit" }>
  | { readonly type: "enter"; readonly id: string }
  | { readonly type: "sit"; readonly profile: unknown };

export function parseMessage(data: string | ArrayBuffer): Message | null {
  if (typeof data !== "string" || data.length > 4096) return null;
  let input: unknown;
  try {
    input = JSON.parse(data);
  } catch {
    return null;
  }
  if (input === null || typeof input !== "object" || !("type" in input)) return null;
  switch (input.type) {
    case "enter": {
      const id = "key" in input ? keyId(input.key) : null;
      return id === null ? null : { type: "enter", id };
    }
    case "sit":
      return { type: "sit", profile: "profile" in input ? input.profile : undefined };
    case "ready":
      return "settingsVersion" in input &&
        typeof input.settingsVersion === "number" &&
        "memberId" in input &&
        typeof input.memberId === "number"
        ? { type: "ready", settingsVersion: input.settingsVersion, memberId: input.memberId }
        : null;
    case "unready":
      return { type: "unready" };
    case "changeSettings":
      return "settings" in input ? { type: "changeSettings", settings: input.settings } : null;
    case "remove":
      return "memberId" in input && typeof input.memberId === "number"
        ? { type: "remove", memberId: input.memberId }
        : null;
    case "act":
      return "turn" in input && typeof input.turn === "number" && "action" in input
        ? { type: "act", turn: input.turn, action: input.action }
        : null;
    case "resign":
      return { type: "resign" };
    case "leave":
      return "started" in input && typeof input.started === "boolean"
        ? { type: "leave", started: input.started }
        : null;
    default:
      return null;
  }
}
