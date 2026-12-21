import type { LLMRequest } from "@opencode/ai/effect"
import { ApiInternal } from "@opencode/ai/effect/internal"
import type { ModelResolver } from "../model-resolver.js"

export function bindRequestModel(request: LLMRequest, selected: ModelResolver.Resolved): LLMRequest {
  return {
    ...request,
    model: {
      ...selected.model,
      api: selected.model.api.with({
        baseURL: request.model.api.baseURL,
        query: ApiInternal.internal(request.model.api).query,
      }),
    },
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
