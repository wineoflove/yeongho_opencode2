import { LanguageModel, type LLMRequest } from "@opencode/ai/effect"
import type { ModelResolver } from "../model-resolver.js"

export function bindRequestModel(request: LLMRequest, selected: ModelResolver.Resolved): LLMRequest {
  return {
    ...request,
    model: LanguageModel.update(selected.model, {
      route: selected.model.route.with({ endpoint: request.model.route.endpoint }),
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
