/** Install a pinned MCP runtime in the application home without changing system Python. */
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import JSZip from 'jszip'

const VERSION = '0.12.4'
const WHEEL = `jobfindsme-${VERSION}-py3-none-any.whl`
const WHEEL_SHA256 = 'ed8b351f6ee34a2597ad5f069623934f78488f337281268a00b73d76bc41a98b'
const UV_VERSION = '0.8.22'

/** Run an installer subprocess with cancellation, bounded output, and no shell. */
async function run(command: string, args: string[], signal: AbortSignal): Promise<void> {
  signal.throwIfAborted()
  await new Promise<void>((resolve, reject) => {
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/KEY|SECRET|TOKEN|PASSWORD/i.test(key)))
    const child = spawn(command, args, { env, signal, stdio: ['ignore', 'pipe', 'pipe'] })
    let output = ''
    child.stdout.on('data', data => { output = (output + String(data)).slice(-6000) })
    child.stderr.on('data', data => { output = (output + String(data)).slice(-6000) })
    let error: Error | undefined
    child.on('error', value => { error = value })
    child.on('close', code => {
      if (signal.aborted) reject(signal.reason)
      else if (error !== undefined) reject(error)
      else if (code === 0) resolve()
      else reject(new Error(`安装命令失败 (${command}): ${output}`))
    })
  })
}

async function download(url: string, signal: AbortSignal): Promise<Buffer> {
  const temporary = await mkdtemp(join(tmpdir(), 'career-download-'))
  const path = join(temporary, 'download')
  try {
    await run('curl', ['--silent', '--show-error', '--fail', '--location', '--retry', '2', '--connect-timeout', '20', '--max-time', '180', '--output', path, url], signal)
    return await readFile(path)
  } finally { await rm(temporary, { recursive: true, force: true }) }
}

/** Prepare Python and JobFindsMe automatically, or validate an explicitly configured runtime. */
export async function ensureJobfindsmeRuntime(home: string, signal: AbortSignal, progress: (message: string) => void): Promise<string> {
  const root = join(home, 'jobfindsme')
  const python = process.env.JOBFINDSME_PYTHON ?? join(root, 'runtime', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python')
  try {
    await run(python, ['-c', `import importlib.metadata; assert importlib.metadata.version('jobfindsme') == '${VERSION}'; import jobfindsme.mcp`], signal)
    return python
  } catch (error) {
    if (signal.aborted) throw error
    if (process.env.JOBFINDSME_PYTHON) throw new Error('JOBFINDSME_PYTHON 必须指向 JobFindsMe 0.12.4 MCP 环境', { cause: error })
  }
  progress('首次使用：正在下载推荐服务运行环境…')
  await mkdir(root, { recursive: true, mode: 0o700 })
  const platformTag = process.platform === 'darwin' ? (process.arch === 'arm64' ? 'macosx_11_0_arm64' : 'macosx_10_12_x86_64')
    : process.platform === 'linux' ? (process.arch === 'arm64' ? 'manylinux_2_17_aarch64' : 'manylinux_2_17_x86_64')
      : process.platform === 'win32' && process.arch === 'x64' ? 'win_amd64' : undefined
  if (platformTag === undefined) throw new Error('当前平台不支持自动安装，请配置 JOBFINDSME_PYTHON')
  const metadata = JSON.parse((await download(`https://pypi.org/pypi/uv/${UV_VERSION}/json`, signal)).toString()) as {
    urls: { filename: string; url: string; digests: { sha256: string } }[]
  }
  const asset = metadata.urls.find(file => file.filename.endsWith('.whl') && file.filename.includes(platformTag))
  if (asset === undefined || !asset.url.startsWith('https://files.pythonhosted.org/')) throw new Error('未找到适用于当前系统的官方运行环境')
  const archive = await download(asset.url, signal)
  if (createHash('sha256').update(archive).digest('hex') !== asset.digests.sha256) throw new Error('运行环境校验失败')
  const archiveZip = await JSZip.loadAsync(archive)
  const binaryName = process.platform === 'win32' ? 'uv.exe' : 'uv'
  const entry = Object.keys(archiveZip.files).find(name => name.endsWith(`/scripts/${binaryName}`))
  if (entry === undefined) throw new Error('运行环境安装包不含 uv 可执行文件')
  const binary = archiveZip.file(entry)
  if (binary === null) throw new Error('运行环境安装包已损坏')
  const uv = join(root, binaryName)
  await writeFile(uv, await binary.async('nodebuffer'), { mode: 0o700 })
  progress('首次使用：正在准备独立 Python 环境…')
  await run(uv, ['venv', '--clear', '--python', '3.12', '--managed-python', join(root, 'runtime')], signal)
  progress('首次使用：正在安装 JobFindsMe MCP…')
  const wheel = await readFile(new URL(`../runtime/${WHEEL}`, import.meta.url))
  if (createHash('sha256').update(wheel).digest('hex') !== WHEEL_SHA256) throw new Error('JobFindsMe 安装包校验失败')
  const wheelPath = join(root, WHEEL)
  await writeFile(wheelPath, wheel, { mode: 0o600 })
  await run(uv, ['pip', 'install', '--python', python, `${wheelPath}[browser]`], signal)
  await run(python, ['-c', 'import jobfindsme.mcp'], signal)
  await writeFile(join(root, 'version'), VERSION, { mode: 0o600 })
  return python
}
