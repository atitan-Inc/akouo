// Builds the Windows hand mouse helper, bin/akouo-hands.exe, with the C# compiler that is part of Windows.
import { execFileSync } from 'node:child_process'
import { mkdirSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

if (process.platform !== 'win32') {
  console.error('The Windows helper is built on Windows.')
  process.exit(1)
}
const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const source = join(root, 'native/hand-mouse-windows')
const framework = join(process.env.WINDIR ?? 'C:\\Windows', 'Microsoft.NET\\Framework64\\v4.0.30319')
mkdirSync(join(root, 'bin'), { recursive: true })
execFileSync(join(framework, 'csc.exe'), [
  '/nologo', '/optimize', '/platform:x64', '/target:exe', `/out:${join(root, 'bin/akouo-hands.exe')}`,
  `/lib:${join(framework, 'WPF')}`,
  ...['System.Core', 'System.Drawing', 'System.Windows.Forms', 'System.Web.Extensions', 'UIAutomationClient', 'UIAutomationTypes', 'WindowsBase'].map((r) => `/reference:${r}.dll`),
  ...readdirSync(source).map((f) => join(source, f))
], { stdio: 'inherit' })
console.log('✓ Windows hand mouse helper ready')
