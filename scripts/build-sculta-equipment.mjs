import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

const runFile = promisify(execFile)
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const source = resolve(root, 'assets_src/sculta/knight_kite.sculta')
const output = resolve(root, 'assets_src/sculta/generated')
const generator = 'sculta-3d@0.5.1'
const packageRoot = resolve(root, 'node_modules/sculta-3d')
const installed = JSON.parse(await readFile(resolve(packageRoot, 'package.json'), 'utf8'))
if (installed.name !== 'sculta-3d' || installed.version !== '0.5.1') {
  throw new Error(`Expected ${generator}, found ${installed.name}@${installed.version}`)
}

await mkdir(output, { recursive: true })
const code = await readFile(source, 'utf8')
const glbPath = resolve(output, 'knight_kite.raw.glb')
const previewPath = resolve(output, 'knight_kite.quad.png')
let stdout
try {
  const result = await runFile(process.execPath, [
    resolve(packageRoot, 'bin/sculta.mjs'), 'eval',
    '--strict', '--unit', 'm', '--json', '--critique', '--profile', 'visual',
    '--scene', '--out', glbPath, '--render', previewPath,
    '--size', '1024', '--view', 'quad', source,
  ], { cwd: root, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024, timeout: 120_000 })
  stdout = result.stdout
  if (result.stderr.trim()) process.stderr.write(result.stderr)
} catch (error) {
  throw new Error(`Sculta CLI failed (${error.code ?? 'unknown'}): ${
    error.stdout?.trim() || error.stderr?.trim() || error.message
  }`, { cause: error })
}

let observation
try {
  observation = JSON.parse(stdout)
} catch (error) {
  throw new Error('Sculta CLI did not return valid JSON', { cause: error })
}
if (observation.ok !== true || observation.boolean_approximate !== false) {
  throw new Error(`Sculta strict evaluation failed: ${observation.error ?? observation.text}`)
}
const parts = observation.parts
if (!parts || Array.isArray(parts) || !Object.keys(parts).length || !observation.lint) {
  throw new Error('Sculta CLI omitted geometry or visual lint diagnostics')
}
const errorCounts = ['non_manifold_edges', 'non_manifold_verts', 'boundary_edges',
  'degenerate_faces', 'nan_verts']
for (const [name, part] of Object.entries(parts)) {
  if (part.watertight !== true || part.consistent_winding !== true
    || errorCounts.some((key) => part[key] !== 0)
    || !Number.isInteger(part.tris) || part.tris <= 0) {
    throw new Error(`Invalid Sculta solid ${name}: ${JSON.stringify(part)}`)
  }
}

const bytes = await readFile(glbPath)
if (bytes.length < 20 || bytes.toString('ascii', 0, 4) !== 'glTF'
  || bytes.readUInt32LE(4) !== 2 || bytes.readUInt32LE(8) !== bytes.length
  || bytes.readUInt32LE(16) !== 0x4e4f534a) {
  throw new Error('Sculta output is not a complete glTF 2.0 GLB container')
}
let chunkOffset = 12
while (chunkOffset < bytes.length) {
  if (chunkOffset + 8 > bytes.length) throw new Error('Truncated Sculta GLB chunk header')
  const chunkLength = bytes.readUInt32LE(chunkOffset)
  if (chunkLength % 4 || chunkOffset + 8 + chunkLength > bytes.length) {
    throw new Error('Invalid Sculta GLB chunk length')
  }
  chunkOffset += 8 + chunkLength
}
const jsonLength = bytes.readUInt32LE(12)
const document = JSON.parse(bytes.toString('utf8', 20, 20 + jsonLength))
if (document.asset?.version !== '2.0' || !document.meshes?.length) {
  throw new Error('Sculta GLB omitted glTF 2.0 mesh data')
}
const preview = await readFile(previewPath)
if (preview.length < 24 || !preview.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))
  || preview.toString('ascii', 12, 16) !== 'IHDR'
  || preview.readUInt32BE(16) !== 1024 || preview.readUInt32BE(20) !== 1024) {
  throw new Error('Sculta quad preview is not a 1024×1024 PNG')
}

const report = {
  generator,
  source: 'assets_src/sculta/knight_kite.sculta',
  sourceSha256: createHash('sha256').update(code).digest('hex'),
  strict: true,
  booleanApproximate: observation.boolean_approximate,
  triangles: Object.values(parts).reduce((sum, part) => sum + part.tris, 0),
  bytes: bytes.byteLength,
  parts,
  lint: observation.lint,
}
await writeFile(resolve(output, 'sculta-audit.json'), `${JSON.stringify(report, null, 2)}\n`)
console.log(JSON.stringify({ generator, triangles: report.triangles,
  bytes: report.bytes, strict: true, output }, null, 2))
