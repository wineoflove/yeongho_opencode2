import { LanguageModel, type LLMRequest } from "@opencode/ai/effect"
import { Api } from "@opencode/ai/internal"
import type { ModelResolver } from "../model-resolver.js"

export function bindRequestModel(request: LLMRequest, selected: ModelResolver.Resolved): LLMRequest {
  return {
    ...request,
    model: LanguageModel.update(selected.model, {
      api: Api.record(selected.model.api).with({
        baseURL: Api.record(request.model.api).baseURL,
        query: Api.record(request.model.api).query,
      }),
    }),
    http: {
      ...request.http,
      headers: Object.fromEntries(
        Object.entries(request.http?.headers ?? {}).filter(
          ([name]) => !["authorization", "x-api-key", "api-key", "chatgpt-account-id"].includes(name.toLowerCase()),
        ),
      ),
    },
  }
}
