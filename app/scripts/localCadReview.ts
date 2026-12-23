import { execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Plugin } from 'vite'
import {
  CROSS_INSTRUCTIONS, CROSS_SCHEMA, cleanCross, crossRequest, PLACEMENT_INSTRUCTIONS, cleanPlacement, CAD_DEFINITION_INSTRUCTIONS, CAD_REVIEW_INSTRUCTIONS, ELEVATION_INSTRUCTIONS, cadDefinitionContext, cadReviewContext,
  CAD_VISION_MODEL, PLAN_SCHEMA, PLAN_INSTRUCTIONS, cleanPlan, PLACEMENT_SCHEMA, ELEVATION_SCHEMA, CAD_DEFINITION_SCHEMA, CAD_REVIEW_SCHEMA, SHEET_SCHEMA, cleanSheet, SHEET_INSTRUCTIONS, cleanCadDefinition, cleanElevation, elevationContext, type CadReviewCandidate,
} from '../../supabase/functions/_shared/cadReviewPrompt.mts'

/**
 * The Unit Builder's AI review, for local development only.
 *
 * Deployed, the Match stage calls the review-cad-opening edge function, which
 * calls the OpenAI API with a server-held key and meters the spend. A local
 * dev server has neither the function nor the key, so the AI layer could not
 * be tried at all before a deploy. This route answers the same request on the
 * dev server by running the Codex CLI on the developer's own sign-in, with the
 * same model, instructions and context (cadReviewPrompt.mts).
 *
 * `apply: 'serve'` keeps it out of every build, and the dev server listens on
 * loopback only, so this is never reachable by the crew.
 */
export const LOCAL_CAD_REVIEW_PATH = '/__local/review-cad-opening'

const crop = (value: unknown) =>
  typeof value === 'string' && value.length <= 2_000_000 &&
  /^data:image\/(png|jpeg);base64,[A-Za-z0-9+/=]+$/.test(value) ? value : null

let codexPath: string | null | undefined
function findCodex() {
  if (codexPath !== undefined) return codexPath
  const fromEnv = process.env.CODEX_BIN
  if (fromEnv && existsSync(fromEnv)) return (codexPath = fromEnv)
  try {
    execFileSync(process.platform === 'win32' ? 'where' : 'which', ['codex'], { stdio: 'ignore' })
    return (codexPath = 'codex')
  } catch { /* not on PATH */ }
  if (process.platform === 'win32') {
    // The Codex desktop app ships the CLI inside its package folder, which is
    // not on PATH and cannot be listed without admin rights; ask Windows where
    // the package is installed instead.
    try {
      const root = execFileSync('powershell', ['-NoProfile', '-Command',
        '(Get-AppxPackage -Name OpenAI.Codex).InstallLocation'], { encoding: 'utf8' }).trim()
      const exe = join(root, 'app', 'resources', 'codex.exe')
      if (root && existsSync(exe)) return (codexPath = exe)
    } catch { /* no desktop app */ }
  }
  return (codexPath = null)
}

function runCodex(codex: string, dir: string, images: string[], prompt: string) {
  return new Promise<string>((resolve, reject) => {
    const out = join(dir, 'answer.json')
    // Images first: `-i` takes several files, and anything after it that is
    // not a flag would be read as another image. The prompt goes in on stdin.
    const model = process.env.CODEX_CAD_MODEL?.trim() || CAD_VISION_MODEL
    // Match the hosted default unless explicitly testing another model.
    const child = spawn(codex, [
      'exec', ...images.flatMap(file => ['-i', file]),
      '-m', model, '-c', 'model_reasoning_effort="low"',
      '-s', 'read-only', '--skip-git-repo-check', '--ephemeral', '--ignore-rules',
      '-C', dir, '--output-schema', join(dir, 'schema.json'), '-o', out,
    ], { stdio: ['pipe', 'ignore', 'pipe'] })
    let stderr = ''
    child.stderr.on('data', chunk => { stderr = (stderr + chunk).slice(-2000) })
    const timer = setTimeout(() => { child.kill(); reject(new Error('Codex took longer than two minutes.')) }, 120_000)
    child.on('error', error => { clearTimeout(timer); reject(error) })
    child.on('close', code => {
      clearTimeout(timer)
      if (code === 0 && existsSync(out)) resolve(readFileSync(out, 'utf8'))
      else reject(new Error(stderr.trim().split('\n').pop() || `Codex exited with code ${code}.`))
    })
    child.stdin.end(prompt)
  })
}

export function localCadReviewPlugin(): Plugin {
  return {
    name: 'local-cad-review',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use(LOCAL_CAD_REVIEW_PATH, (req, res) => {
        const reply = (status: number, body: unknown) => {
          res.statusCode = status
          res.setHeader('Content-Type', 'application/json')
          res.setHeader('Cache-Control', 'no-store')
          res.end(JSON.stringify(body))
        }
        if (req.method !== 'POST') return reply(405, { error: 'POST required.' })
        const chunks: Buffer[] = []
        let size = 0
        req.on('data', (chunk: Buffer) => { size += chunk.length; if (size <= 9_000_000) chunks.push(chunk) })
        req.on('end', () => void (async () => {
          let dir: string | undefined
          try {
            const body = size > 9_000_000 ? null : JSON.parse(Buffer.concat(chunks).toString('utf8'))
            if (body?.task === 'crossDrawing') {
              const request = crossRequest(body)
              if (!request) return reply(400, { error: 'Invalid drawing comparison.' })
              const cli = findCodex()
              if (!cli) return reply(503, { error: 'Codex is unavailable.' })
              dir = mkdtempSync(join(tmpdir(), 'forge-comparison-'))
              const files = request.images.map((image, i) => {
                const file = join(dir!, String(i)+(image.startsWith('data:image/png') ? '.png' : '.jpg'))
                writeFileSync(file, Buffer.from(image.split(',')[1], 'base64'))
                return file
              })
              writeFileSync(join(dir,'schema.json'), JSON.stringify(CROSS_SCHEMA))
              const text = await runCodex(cli, dir, files, CROSS_INSTRUCTIONS+'\nContext, as JSON: '+JSON.stringify(request.context))
              return reply(200, {...cleanCross(JSON.parse(text),request),provider:'codex-local'})
            }
            if (body?.task === 'placement') {
              const image = crop(body.planCrop)
              if (!image || typeof body.mark !== 'string' || !/^[A-Z0-9-]{1,16}$/i.test(body.mark))
                return reply(400, { error: 'A plan crop and mark are required.' })
              const cli = findCodex()
              if (!cli) return reply(503, { error: 'Codex is unavailable.' })
              dir = mkdtempSync(join(tmpdir(), 'forge-placement-'))
              const file = join(dir, image.startsWith('data:image/png') ? 'plan.png' : 'plan.jpg')
              writeFileSync(file, Buffer.from(image.split(',')[1], 'base64'))
              writeFileSync(join(dir, 'schema.json'), JSON.stringify(PLACEMENT_SCHEMA))
              const text = await runCodex(cli, dir, [file], PLACEMENT_INSTRUCTIONS +
                '\nUse only the attached image. Do not run commands or read files.\n' + JSON.stringify({mark: body.mark}))
              return reply(200, { ...cleanPlacement(JSON.parse(text)), provider: 'codex-local' })
            }
            if (body?.task === 'elevation') {
              const image = crop(body.image)
              const asked = elevationContext(body)
              if (!image || !asked.marks.length) return reply(400, { error: 'An elevation image and its unit marks are required.' })
              const cli = findCodex()
              if (!cli) return reply(503, { error: 'Codex was not found on this computer. Install it, or set CODEX_BIN to codex.exe, then restart the dev server.' })
              dir = mkdtempSync(join(tmpdir(), 'forge-cad-review-'))
              const [, type, data] = /^data:image\/(png|jpeg);base64,(.+)$/.exec(image)!
              const file = join(dir, `elevation.${type === 'png' ? 'png' : 'jpg'}`)
              writeFileSync(file, Buffer.from(data, 'base64'))
              writeFileSync(join(dir, 'schema.json'), JSON.stringify(ELEVATION_SCHEMA))
              const text = await runCodex(cli, dir, [file],
                `${ELEVATION_INSTRUCTIONS}\n\nDo not run commands or read files; answer from the image and this context only.\n\n${JSON.stringify(asked)}`)
              return reply(200, { ...cleanElevation(JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)), asked), provider: 'codex-local' })
            }
            if (body?.task === 'definition' || body?.task === 'sheet' || body?.task === 'planSheet') {
              const drawing = crop(body.drawing)
              if (!drawing) return reply(400, { error: 'A drawing crop is required.' })
              const cli = findCodex()
              if (!cli) return reply(503, { error: 'Codex was not found on this computer. Install it, or set CODEX_BIN to codex.exe, then restart the dev server.' })
              dir = mkdtempSync(join(tmpdir(), 'forge-cad-review-'))
              const [, type, data] = /^data:image\/(png|jpeg);base64,(.+)$/.exec(drawing)!
              const file = join(dir, `drawing.${type === 'png' ? 'png' : 'jpg'}`)
              writeFileSync(file, Buffer.from(data, 'base64'))
              if (body.task === 'planSheet') {
                writeFileSync(join(dir, 'schema.json'), JSON.stringify(PLAN_SCHEMA))
                const text = await runCodex(cli, dir, [file], PLAN_INSTRUCTIONS)
                return reply(200, { ...cleanPlan(JSON.parse(text)), provider: 'codex-local' })
              }
              if (body.task === 'sheet') {
                writeFileSync(join(dir, 'schema.json'), JSON.stringify(SHEET_SCHEMA))
                const text = await runCodex(cli, dir, [file], SHEET_INSTRUCTIONS)
                return reply(200, { ...cleanSheet(JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1))), provider: 'codex-local' })
              }
              writeFileSync(join(dir, 'schema.json'), JSON.stringify(CAD_DEFINITION_SCHEMA))
              const text = await runCodex(cli, dir, [file],
                `${CAD_DEFINITION_INSTRUCTIONS}\n\nDo not run commands or read files; answer from the image and this context only.\n\n${JSON.stringify(cadDefinitionContext(body))}`)
              return reply(200, { ...cleanCadDefinition(JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1))), provider: 'codex-local' })
            }
            const plan = crop(body?.planCrop)
            const candidates: CadReviewCandidate[] = (Array.isArray(body?.candidates) ? body.candidates : []).slice(0, 80)
              .filter((item: CadReviewCandidate) => item && typeof item.key === 'string' && typeof item.label === 'string')
              .map(({ key, label }: CadReviewCandidate) => ({ key, label }))
            if (!plan || !candidates.length || typeof body.mark !== 'string' || !/^[A-Z0-9-]{1,16}$/i.test(body.mark)) {
              return reply(400, { error: 'A plan crop, opening mark, and CAD choices are required.' })
            }
            const codex = findCodex()
            if (!codex) return reply(503, { error: 'Codex was not found on this computer. Install it, or set CODEX_BIN to codex.exe, then restart the dev server.' })
            const evidence = (Array.isArray(body.evidence) ? body.evidence : []).slice(0, 3).flatMap((item: { key?: unknown; image?: unknown }) => {
              const image = crop(item?.image)
              return image && candidates.some(candidate => candidate.key === item?.key) ? [{ key: item.key as string, image }] : []
            })
            dir = mkdtempSync(join(tmpdir(), 'forge-cad-review-'))
            const files = [plan, ...evidence.map((item: { image: string }) => item.image)].map((image, index) => {
              const [, type, data] = /^data:image\/(png|jpeg);base64,(.+)$/.exec(image)!
              const file = join(dir!, `${index === 0 ? 'plan' : `cad-${index}`}.${type === 'png' ? 'png' : 'jpg'}`)
              writeFileSync(file, Buffer.from(data, 'base64'))
              return file
            })
            writeFileSync(join(dir, 'schema.json'), JSON.stringify(CAD_REVIEW_SCHEMA))
            const context = cadReviewContext(body, candidates, evidence.map((item: { key: string }) => item.key))
            const text = await runCodex(codex, dir, files,
              `${CAD_REVIEW_INSTRUCTIONS}\n\nThe attached images are, in order: ${context.imageOrder.join(', ')}. Do not run commands or read files; answer from the images and this context only.\n\n${JSON.stringify(context)}`)
            const answer = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)) as { key?: unknown; reason?: unknown }
            reply(200, {
              key: candidates.find(item => item.key === answer.key)?.key ?? null,
              reason: typeof answer.reason === 'string' ? answer.reason.slice(0, 400) : 'AI could not establish a match.',
              provider: 'codex-local',
            })
          } catch (error) {
            reply(502, { error: `Local AI review could not complete. ${error instanceof Error ? error.message : ''}`.trim() })
          } finally {
            if (dir) rmSync(dir, { recursive: true, force: true })
          }
        })())
      })
    },
  }
}
