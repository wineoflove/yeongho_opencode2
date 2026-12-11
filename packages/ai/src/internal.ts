import { httpFailure } from "./route/executor.js"

export { Api } from "./api.js"
export * as ApiInternal from "./api-internal.js"
export * as AuthSource from "./auth-source.js"
export * as RequestCredential from "./route/credential.js"
export { Auth } from "./route/auth.js"
export { ProviderShared } from "./protocols/shared.js"
export { WebSocketTransport } from "./route/transport/index.js"
export type {
  ChannelCheckpoint,
  ChannelObservation,
  WebSocketChannelExchange,
  WebSocketChannelExecution,
  WebSocketChannelExecutor,
  WebSocketConnection,
  WebSocketConnector,
} from "./route/transport/index.js"

export const RequestExecutor = { httpFailure }
