import type { TextRequest } from "@opencode/ai/effect"
import { ApiInternal } from "@opencode/ai/effect/internal"
import { ModelCredential } from "../model-credential.js"
import { ModelResolver } from "../model-resolver.js"

export function bindRequestModel(request: TextRequest, selected: ModelResolver.Resolved): TextRequest {
  const model =
    request.model.capabilities?.tools?.updates === undefined
      ? ModelResolver.withoutToolUpdates(selected.model)
      : selected.model
  return {
    ...request,
    model: {
      ...model,
      api: model.api.with({
        baseURL: request.model.api.baseURL,
        query: ApiInternal.internal(request.model.api).query,
      }),
    },
    http: {
      ...request.http,
      headers: ModelCredential.withoutAccountHeaders(request.http?.headers ?? {}),
    },
  }
}
