import { test, expect } from "bun:test"
import { DEFAULT_CORPUS_ROOT } from "../src/shared/constants"

test("core constants remain available to the plugin installer", () => {
  expect(DEFAULT_CORPUS_ROOT).toBe("corpus")
})
