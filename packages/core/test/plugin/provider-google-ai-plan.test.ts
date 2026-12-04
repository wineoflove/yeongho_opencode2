import { Agent } from "@opencode/core/agent"
import { Credential } from "@opencode/core/credential"
import { Flag } from "@opencode/core/flag"
import { Integration } from "@opencode/core/integration"
import { Model } from "@opencode/core/model"
import { Plugin } from "@opencode/core/plugin"
import { PluginHooks } from "@opencode/core/plugin/hooks"
import { PluginHost } from "@opencode/core/plugin/host"
import { ProviderPlugins } from "@opencode/core/plugin/provider"
import { GoogleAIPlanPlugin } from "@opencode/core/plugin/provider/google-ai-plan"
import { Provider } from "@opencode/core/provider"
import { Session } from "@opencode/core/session"
import { expect } from "bun:test"
import { Effect } from "effect"
import { HttpClient } from "effect/http"
import { testEffect } from "../lib/effect"
import { PluginTestLayer } from "./fixture"

const it = testEffect(PluginTestLayer)
const integrationID = Integration.ID.make("google-ai-plan")
const providerID = Provider.ID.make("google-ai-plan")
const methodID = Integration.MethodID.make("google")

for (const overrides of ["google_ai_plan", "-google_ai_plan"]) {
  it.effect(`does not offer Google AI Plan with flag ${overrides}`, () =>
    Effect.gen(function* () {
      const integrations = yield* Integration.Service
      const providers = yield* Provider.Service
      const models = yield* Model.Service
      yield* integrations.transform((editor) =>
        editor.method.update({
          integrationID: Integration.ID.make("google"),
          method: { type: "key", label: "API key" },
        }),
      )
      const before = yield* integrations.get(Integration.ID.make("google"))
      expect(before?.methods).toHaveLength(1)
      const plugin = yield* Plugin.Service
      yield* GoogleAIPlanPlugin.effect(yield* PluginHost.make(plugin, "test")).pipe(
        Effect.provide(Flag.testLayer([], { app: { channel: "dev" }, overrides })),
      )
      expect(ProviderPlugins).toContain(GoogleAIPlanPlugin)
      expect(yield* integrations.get(integrationID)).toBeUndefined()
      expect((yield* providers.snapshot()).records.has(providerID)).toBe(false)
      expect(yield* models.get(providerID, Model.ID.make("gemini-4-hydrogen"))).toBeUndefined()
      expect(yield* integrations.get(Integration.ID.make("google"))).toEqual(before)
      const attempt = yield* integrations.oauth.connect({ integrationID, methodID }).pipe(Effect.exit)
      expect(attempt._tag).toBe("Failure")
    }),
  )
}

it.effect("preserves saved auth and cannot refresh an expired unsupported Google AI Plan credential", () =>
  Effect.gen(function* () {
    const credentials = yield* Credential.Service
    const integrations = yield* Integration.Service
    const providers = yield* Provider.Service
    const requests: string[] = []
    const http = HttpClient.make((request) => {
      requests.push(request.url)
      return Effect.die("Unexpected OAuth request")
    })
    const saved = yield* Effect.forEach(
      [
        { integrationID, methodID, expires: 1 },
        { integrationID, methodID, expires: 3_600_000 },
        {
          integrationID: Integration.ID.make("openai"),
          methodID: Integration.MethodID.make("chatgpt-headless"),
          expires: 3_600_000,
        },
        {
          integrationID: Integration.ID.make("openai"),
          methodID: Integration.MethodID.make("chatgpt-token-sharing"),
          expires: 3_600_000,
        },
      ],
      (entry) =>
        credentials.create({
          integrationID: entry.integrationID,
          value: Credential.OAuth.make({
            type: "oauth",
            methodID: entry.methodID,
            access: "fixture-access",
            refresh: "fixture-refresh",
            expires: entry.expires,
            metadata: { accountID: "fixture-account", clientID: "fixture-client", scopes: [] },
          }),
        }),
    )
    yield* credentials.create({
      integrationID: Integration.ID.make("google"),
      value: Credential.Key.make({ type: "key", key: "fixture-gemini-key" }),
    })
    const before = yield* credentials.all()
    const plugin = yield* Plugin.Service
    yield* GoogleAIPlanPlugin.effect(yield* PluginHost.make(plugin, "test")).pipe(
      Effect.provideService(HttpClient.HttpClient, http),
      Effect.provide(Flag.testLayer([], { app: { channel: "dev" }, overrides: "google_ai_plan" })),
    )
    for (const [index, entry] of saved.entries()) {
      const result = yield* integrations.connection
        .resolve({ type: "credential", id: entry.id, label: "Fixture", method: "oauth" })
        .pipe(Effect.provideService(HttpClient.HttpClient, http), Effect.result)
      expect(result._tag).toBe(index === 0 ? "Failure" : "Success")
      if (result._tag === "Failure") {
        expect(result.failure).toBeInstanceOf(Integration.AuthorizationError)
        expect(result.failure.cause).toBeInstanceOf(Integration.OAuthRefreshUnavailableError)
      }
      if (result._tag === "Success") expect(result.success).toEqual(entry.value)
    }
    expect(yield* integrations.get(integrationID)).toBeUndefined()
    expect((yield* providers.snapshot()).records.has(providerID)).toBe(false)
    expect(yield* credentials.all()).toEqual(before)
    expect(requests).toEqual([])
  }),
)

it.effect("does not install per-user-quota request or retry hooks", () =>
  Effect.gen(function* () {
    const plugin = yield* Plugin.Service
    yield* GoogleAIPlanPlugin.effect(yield* PluginHost.make(plugin, "test")).pipe(
      Effect.provide(Flag.testLayer([], { app: { channel: "dev" }, overrides: "google_ai_plan" })),
    )
    const hooks = yield* PluginHooks.Service
    const context = {
      sessionID: Session.ID.make("ses_google"),
      agent: Agent.ID.make("build"),
      model: Model.Ref.make({ providerID, id: Model.ID.make("gemini-4-hydrogen") }),
      kind: "primary" as const,
    }
    const request = new Request("https://generativelanguage.googleapis.com/v1beta/interactions", {
      headers: { "x-goog-api-key": "fixture-key" },
    })
    const event = yield* hooks.trigger("session", "http.request", { ...context, request })
    expect(event.request).toBe(request)
    expect(event.request.headers.has("authorization")).toBe(false)
    const retry = yield* hooks.trigger("session", "retry", {
      ...context,
      error: { type: "provider.auth", message: "Unauthenticated", status: 401 },
      attempt: 2,
      decision: { retry: false },
    })
    expect(retry.decision).toEqual({ retry: false })
  }),
)
