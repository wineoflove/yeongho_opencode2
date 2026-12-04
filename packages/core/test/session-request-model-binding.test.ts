import { expect, test } from "bun:test"
import { ai, LanguageModel } from "@opencode/ai/effect"
import { OpenAIChat } from "@opencode/ai/protocols/openai-chat"
import { bindRequestModel } from "@opencode/core/session/request-model-binding"
import { SessionRunnerModel } from "@opencode/core/session/runner/model"

test("rebinding strips captured account headers from http without dropping non-auth transport settings", () => {
  const previous = LanguageModel.make({ id: "previous", provider: "test", route: OpenAIChat.route })
  const selected = SessionRunnerModel.resolved(
    LanguageModel.make({ id: "selected", provider: "test", route: OpenAIChat.route }),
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
  expect(rebound.http).toEqual({ headers: { "x-hook": "preserved" }, timeout: { total: 1000 } })
  expect(request.http?.headers?.Authorization).toBe("Bearer fixture-previous")
})
