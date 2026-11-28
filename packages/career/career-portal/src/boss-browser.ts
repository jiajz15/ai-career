/** Keep browser setup and live BOSS verification inside the Career product boundary. */
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'

export async function bossBrowser(python: string, home: string, action: 'connect' | 'check', signal: AbortSignal): Promise<{ ok: boolean; message: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(python, [fileURLToPath(new URL('../runtime/boss-browser.py', import.meta.url)), action, home], {
      signal, stdio: ['ignore', 'pipe', 'pipe'],
      env: Object.fromEntries(Object.entries(process.env).filter(([key]) => !/KEY|SECRET|TOKEN|PASSWORD/i.test(key))),
    })
    let output = ''
    child.stdout.on('data', data => { output = (output + String(data)).slice(-16000) })
    child.stderr.resume()
    const timeout = setTimeout(() => child.kill('SIGTERM'), 60000)
    child.once('error', error => { clearTimeout(timeout); reject(error) })
    child.once('close', code => {
      clearTimeout(timeout)
      if (signal.aborted) { reject(signal.reason); return }
      if (code !== 0) { reject(new Error('BOSS浏览器连接未完成，请确认已安装Chrome后重试')); return }
      try { resolve(JSON.parse(output.trim().split('\n').at(-1) ?? '') as { ok: boolean; message: string }) }
      catch { reject(new Error('BOSS连接检测返回无效结果，请重试')) }
    })
  })
}
