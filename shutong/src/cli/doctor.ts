import { existsSync } from "fs"
import { discoverConfig, hasProjectConfig, projectConfigPath, userConfigPath } from "../engine/config"
export async function runDoctor(root = process.cwd()): Promise<number> {
  const config = discoverConfig(root)
  const checks: Array<{ name: string; ok: boolean; detail: string }> = []

  checks.push({
    name: "Project config",
    ok: hasProjectConfig(root),
    detail: hasProjectConfig(root) ? projectConfigPath(root) : "Missing .shutong/config.toml",
  })
  checks.push({
    name: "Global config",
    ok: true,
    detail: existsSync(userConfigPath()) ? userConfigPath() : "Optional global config not found",
  })
  checks.push({
    name: "Corpus directory",
    ok: existsSync(config.corpus_root),
    detail: config.corpus_root,
  })
  checks.push({
    name: "Library directory",
    ok: existsSync(config.library_root),
    detail: config.library_root,
  })

  const mcp = Bun.spawnSync(["shutong-mcp", "doctor"], {
    cwd: root,
    env: { ...process.env, SHUTONG_CORPUS_ROOT: config.corpus_root },
    stdout: "inherit",
    stderr: "inherit",
  })
  checks.push({ name: "TypeScript MCP", ok: mcp.exitCode === 0, detail: "shutong-mcp doctor" })

  let failures = 0
  for (const check of checks) {
    const status = check.ok ? "OK" : "FAIL"
    console.log(`[${status}] ${check.name}: ${check.detail}`)
    if (!check.ok) failures += 1
  }
  return failures
}
