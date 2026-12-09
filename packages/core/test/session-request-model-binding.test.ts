import { expect, test } from "bun:test"
import { ai, LanguageModel } from "@opencode/ai/effect"
import { ApiInternal, Auth } from "@opencode/ai/internal"
import { OpenAIChat } from "@opencode/ai/internal/protocols"
import { bindRequestModel } from "@opencode/core/session/request-model-binding"
import { SessionRunnerModel } from "@opencode/core/session/runner/model"

test("rebinding strips captured account headers from http without dropping non-auth transport settings", () => {
  const previous = LanguageModel.make({
    id: "previous", provider: "test",
    api: OpenAIChat.api.with({ baseURL: "https://hook.invalid/v1", query: { fixture: "preserved" } }),
  })
  const auth = Auth.bearer("fixture-selected")
  const selected = SessionRunnerModel.resolved(
    LanguageModel.make({
      id: "selected", provider: "test",
      api: OpenAIChat.api.with({ baseURL: "https://selected.invalid/v1", auth }),
    }),
    {
      capabilities: { tools: true, input: ["text"], output: ["text"] },
      cost: [],
      limit: { context: 1000, output: 100 },
    },
  )
  const request = ai.request({
    model: previous,
    prompt: "fixture",
    http: {
      headers: {
        Authorization: "Bearer fixture-previous",
        "X-API-Key": "fixture-previous",
        "api-key": "fixture-previous",
        "ChatGPT-Account-Id": "fixture-previous",
        "x-hook": "preserved",
      },
      timeout: { total: 1000 },
    },
  })
  const rebound = bindRequestModel(request, selected)
  expect(rebound.model.id).toBe(selected.model.id)
  expect(rebound.model.auth).toBe(selected.model.auth)
  expect(Object.hasOwn(rebound.model.api, "auth")).toBe(false)
  expect(Object.hasOwn(rebound.model.api, "query")).toBe(false)
  expect(rebound.model.api.baseURL).toBe("https://hook.invalid/v1")
  expect(ApiInternal.internal(rebound.model.api).query).toEqual({ fixture: "preserved" })
  expect(ApiInternal.internal(rebound.model.api).auth).toBe(auth)
  expect(rebound.http).toEqual({ headers: { "x-hook": "preserved" }, timeout: { total: 1000 } })
  expect(request.http?.headers?.Authorization).toBe("Bearer fixture-previous")
})
