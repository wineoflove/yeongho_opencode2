import { expect, test } from "bun:test"

test("keeps the credential bridge on its explicit Effect-only path", async () => {
  const bridge = await import("@opencode/ai/effect/internal")
  expect(Object.keys(bridge).sort()).toEqual(["Api", "ApiInternal", "Auth", "AuthSource", "RequestCredential"])
  for (const entry of [await import("@opencode/ai"), await import("@opencode/ai/effect")])
    for (const name of ["Internal", "ApiInternal", "Auth", "AuthSource", "RequestCredential"])
      expect(Object.hasOwn(entry, name)).toBe(false)
})
