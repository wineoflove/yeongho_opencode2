import { define } from "@opencode/plugin/effect/plugin"
import { Effect } from "effect"
import type { PluginInternal } from "../internal.js"

// This fork has no supported Google AI Plan OAuth client. Keep the plugin inert even when its flag is enabled,
// without registering login, refresh, revoke, or model hooks, and leave previously saved credentials untouched.
export const GoogleAIPlanPlugin = define({
  id: "opencode.provider.google-ai-plan",
  effect: () => Effect.void,
} satisfies PluginInternal.InternalPlugin)
