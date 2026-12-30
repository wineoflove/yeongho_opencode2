export * as SessionGenerate from "./generate.js"

import type { FileSystem } from "../filesystem.js"
import { AI, AIError, Message, SystemPart } from "@opencode/ai/effect"
import { Context, Duration, Effect, Option, type JsonSchema } from "effect"
import { Agent } from "../agent.js"
import { Bus } from "../bus.js"
import { Database } from "../database/database.js"
import { Instance } from "../instance/service.js"
import { Plugin } from "../plugin/service.js"
import type { Instructions } from "../instructions/index.js"
import { SessionContext } from "./context.js"
import { SessionEvent } from "./event.js"
import type { PromptInput } from "@opencode/schema/prompt-input"
import type { Skill } from "../skill.js"
import { SessionPrompt } from "./prompt.js"
import { canInline, userContent } from "./runner/to-llm-message.js"
import { type AgentNotFoundError, AttachmentError, type SkillNotFoundError } from "./error.js"
import { SessionCompaction } from "./compaction.js"
import { SessionHistory } from "./history.js"
import { SessionModelRequest } from "./model-request.js"
import { SessionRunnerRetry } from "./runner/retry.js"
import { toSessionError } from "./to-session-error.js"
import type { Model } from "../model.js"
import { Tool } from "@opencode/schema/tool"
import type { Snapshot } from "../tool.js"
import type { SessionRunnerModel } from "./runner/model.js"
import type { SessionSchema } from "./schema.js"
import { SessionUsage } from "./usage.js"
import { AccountPool } from "../account-pool.js"
import { AccountPoolFailure } from "../account-pool-failure.js"
import { Integration } from "../integration.js"
import { Token } from "../util/token.js"
import { bindRequestModel } from "./request-model-binding.js"
import { assertPortableAccountHistory, assertPortableAccountRequest } from "./account-pool-history.js"

export type Error =
  | AttachmentError
  | SkillNotFoundError
  | Skill.LoadError
  | AgentNotFoundError
  | Instructions.InitializationBlocked
  | SessionRunnerModel.Error
  | AIError
  | FileSystem.DirectoryNotFoundError

export type Result = SessionUsage.Recorded & { readonly text: string; readonly output?: unknown }

export const OUTPUT_TOOL = "respond"

export interface Input {
  readonly session: SessionSchema.Info
  readonly prompt: string
  readonly files?: PromptInput.Prompt["files"]
  readonly skills?: PromptInput.Prompt["skills"]
  readonly history?: boolean
  readonly system?: string
  readonly model?: Model.Ref
  readonly output?: JsonSchema.JsonSchema
}

const userMessage = Effect.fnUntraced(function* (input: Input) {
  if (!input.files?.length && !input.skills?.length) return Message.user(input.prompt)
  const prompt = yield* SessionPrompt.materialize(
    { text: input.prompt, files: input.files, skills: input.skills },
    { stage: false },
  )
  // Transient requests have no follow-up tool calls to read opaque binaries from disk.
  for (const file of prompt.files ?? []) {
    if (!canInline(file))
      return yield* new AttachmentError({
        uri: file.name ?? "attachment",
        message: `Cannot include ${file.name ?? "this attachment"} in a one-shot answer (${file.mime}).`,
      })
  }
  return Message.user(userContent(prompt))
})

/**
 * Generates text from current Session context without mutating history.
 * Usage is reported like a step's and added to the Session's totals.
 */
export const generate = Effect.fn("SessionGenerate.generate")(function* (input: Input) {
  const instances = yield* Instance.Service
  const database = yield* Database.Service
  const llm = yield* AI.Service
  const bus = yield* Bus.Service

  return yield* Effect.gen(function* () {
    yield* Plugin.awaitActivation
    const context = yield* SessionContext.Service
    const pools = Option.getOrUndefined(yield* Effect.serviceOption(AccountPool.Service))
    const message = yield* userMessage(input)
    // Without history, skip context.select() (MCP flush, tool snapshot, and instruction loading).
    const selected = yield* input.history === false
      ? Effect.gen(function* () {
          const agent = input.session.agent ?? Agent.defaultID
          const session = input.model === undefined ? input.session : { ...input.session, model: input.model }
          const model = yield* context.resolveModel(session, {
            kind: "generate",
            agent,
            useAccountPool: true,
            advanceAccountPool: false,
          })
          const tools = input.output === undefined ? undefined : outputTools(input.output)
          const prepared = yield* context.request.generate({
            session,
            agent,
            model,
            tools,
            system: input.system === undefined ? [] : [SystemPart.make(input.system)],
            messages: [message],
            inputTokens: {
              measured: 0,
              estimated:
                Token.estimate(input.system ?? "") +
                (tools?.definitions.reduce(
                  (sum, tool) => sum + Token.estimate(tool.name + tool.description + JSON.stringify(tool.inputSchema)),
                  0,
                ) ?? 0) +
                message.content.reduce((sum, part) => sum + SessionCompaction.estimatePart(part), 0),
            },
            ...(input.output === undefined ? {} : { toolChoice: { type: "tool", name: OUTPUT_TOOL } }),
          })
          return { session, agent, model, prepared, messages: [] }
        })
      : Effect.gen(function* () {
          const selection = yield* context.select(input.session.id)
          const session = input.model === undefined ? selection.session : { ...selection.session, model: input.model }
          const model = yield* context.resolveModel(session, {
            kind: "generate",
            agent: selection.agent.id,
            useAccountPool: true,
            advanceAccountPool: false,
          })
          const history = yield* SessionHistory.preview(database.db, session.id, selection.instructions, model)
          yield* assertPortableAccountHistory(model, history.messages)
          const attachmentPaths = yield* context.attachmentPaths(history.messages)
          const transcript = SessionModelRequest.baseTranscript({
            agent: selection.agent.info,
            model,
            tools: selection.tools,
            initial: history.initial,
            messages: history.messages,
            attachmentPaths,
          })
          const added = [...(history.instructionUpdate ? [Message.system(history.instructionUpdate)] : []), message]
          const tools = input.output === undefined ? selection.tools : outputTools(input.output)
          const estimate = SessionCompaction.estimatePrompt({
            session,
            agent: selection.agent,
            model,
            initial: history.initial,
            messages: history.messages,
            tools: selection.tools,
            attachmentPaths,
          })
          const prepared = yield* context.request.generate({
            session,
            agent: selection.agent.id,
            model,
            tools,
            system: [...transcript.system, ...(input.system === undefined ? [] : [SystemPart.make(input.system)])],
            messages: [...transcript.messages, ...added],
            inputTokens: {
              measured: estimate.measured,
              estimated:
                estimate.estimated +
                Token.estimate(input.system ?? "") +
                (input.output === undefined
                  ? 0
                  : tools.definitions.reduce(
                      (sum, tool) => sum + Token.estimate(tool.name + tool.description + JSON.stringify(tool.inputSchema)),
                      0,
                    )) +
                added.reduce(
                  (sum, item) => sum + item.content.reduce((total, part) => total + SessionCompaction.estimatePart(part), 0),
                  0,
                ),
            },
            ...(input.output === undefined ? {} : { toolChoice: { type: "tool", name: OUTPUT_TOOL } }),
          })
          return { session, agent: selection.agent.id, model, prepared, messages: history.messages }
        })
    const preview = selected.model
    const prepared = selected.prepared
    const decide = yield* SessionRunnerRetry.policy(selected.session.id)
    let autoOutput = false
    while (true) {
      const model = yield* context.resolveModel(selected.session, {
        kind: "generate",
        agent: selected.agent,
        useAccountPool: true,
      })
      if (model.accountBinding && !pools)
        return yield* new Integration.AuthorizationError({ cause: "Account pool service is unavailable" })
      if (
        Boolean(preview.accountBinding) !== Boolean(model.accountBinding) ||
        preview.requestAuth?.integrationID !== model.requestAuth?.integrationID ||
        preview.requestAuth?.method !== model.requestAuth?.method
      )
        return yield* new Integration.AuthorizationError({
          cause: "Authentication changed during auxiliary generation",
        })
      const request = model.accountBinding ? bindRequestModel(prepared.request, model) : prepared.request
      yield* assertPortableAccountHistory(model, selected.messages)
      yield* assertPortableAccountRequest(model, request)
      yield* Effect.logInfo("sending session generation request", {
        sessionID: selected.session.id,
        providerID: model.ref.providerID,
        modelID: model.ref.id,
      })
      const fallback = () =>
        llm.generate(
          {
            ...request,
            toolChoice: { type: "auto" },
            system: [...request.system, SystemPart.make(`Return your answer by calling the \`${OUTPUT_TOOL}\` tool.`)],
          },
          prepared.options,
        )
      const send = autoOutput ? fallback() : llm.generate(request, prepared.options)
      const operation = (
        input.output === undefined || autoOutput
          ? send
          : send.pipe(
              Effect.catchIf(isToolChoiceRejected, () => {
                autoOutput = true
                return fallback()
              }),
            )
      ).pipe(
        Effect.provideContext(prepared.context ?? Context.empty()),
        Effect.flatMap((response) => {
          if (model.accountBinding && pools && response.finish.reason === "content-filter")
            return pools
              .reportFailure(model.accountBinding, "access-denied")
              .pipe(
                Effect.andThen(
                  Effect.fail(new Integration.AuthorizationError({ cause: "Auxiliary generation was denied" })),
                ),
              )
          return Effect.succeed(response)
        }),
      )
      const result = yield* (
        model.accountBinding && pools
          ? pools.withAccount(
              model.accountBinding,
              operation.pipe(
                Effect.tapError((error) =>
                  model.accountBinding && error instanceof AIError
                    ? pools.reportFailure(
                        model.accountBinding,
                        AccountPoolFailure.classify(error),
                        AccountPoolFailure.retryAfterMs(error, model.accountBinding.integrationID),
                      )
                    : Effect.void,
                ),
              ),
            )
          : operation
      ).pipe(
        Effect.mapError((error) =>
          error instanceof AIError ? error : new Integration.AuthorizationError({ cause: error }),
        ),
        Effect.result,
      )
      if (result._tag === "Failure") {
        const cause = result.failure
        if (!(cause instanceof AIError)) return yield* Effect.fail(cause)
        const decision = yield* decide({
          cause,
          error: toSessionError(cause),
          agent: selected.agent,
          model: model.ref,
          hook: prepared.retry,
          retry: cause.isRetryable,
        })
        if (!decision.retry) return yield* Effect.fail(cause)
        yield* Effect.sleep(Duration.millis(decision.delay))
        continue
      }
      const response = result.success
      const usage = SessionUsage.record(response.usage, model.cost)
      yield* bus.publish(SessionEvent.UsageRecorded, { sessionID: selected.session.id, source: "generate", ...usage })
      const call =
        input.output === undefined
          ? undefined
          : Message.toolCalls(response.message).find((item) => item.name === OUTPUT_TOOL)
      return { text: Message.text(response.message), ...(call === undefined ? {} : { output: call.input }), ...usage }
    }
  }).pipe(instances.provide(input.session))
})

const isToolChoiceRejected = (error: unknown): error is AIError => {
  if (!(error instanceof AIError)) return false
  if (error.reason._tag === "Unsupported") return true
  if (error.reason._tag !== "InvalidRequest") return false
  if (error.reason.parameter === "tool_choice" || error.reason.parameter === "toolChoice") return true
  return /tool[_ ]?choice/i.test(`${error.reason.message}\n${error.reason.body ?? ""}`)
}

const outputTools = (schema: JsonSchema.JsonSchema): Snapshot => ({
  definitions: [
    { type: "tool", name: OUTPUT_TOOL, description: "Return your answer by calling this tool.", inputSchema: schema },
  ],
  execute: () => new Tool.Error({ message: `${OUTPUT_TOOL} only carries the answer; it does not run.` }),
})
