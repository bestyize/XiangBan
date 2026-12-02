import { readFile, writeFile, stat } from 'node:fs/promises'
import { basename, extname } from 'node:path'
import { File } from 'node:buffer'
import { convertPublishHtml, inspectPackZip, isPublishHtml } from '../src/lib/publishPack.ts'

const [source, destination] = process.argv.slice(2)
try {
  const html = isPublishHtml(source)
  if (!html && extname(source).toLowerCase() !== '.zip') throw new Error('请选择 HTML、HTM 或 V2 ZIP')
  const info = await stat(source)
  if (!info.isFile() || info.size > (html ? 50 : 100) * 1024 ** 2) throw new Error('作品文件超过大小限制或不是文件')
  const file = new File([await readFile(source)], basename(source))
  const prepared = html ? await convertPublishHtml(file) : await inspectPackZip(file)
  if (!['app', 'game'].includes(prepared.kind) || prepared.protocol !== 2) throw new Error('帖子体验入口需要 V2 应用或游戏')
  await writeFile(destination, new Uint8Array(await prepared.file.arrayBuffer()), {flag: 'wx', mode: 0o600})
  console.log(JSON.stringify({kind: prepared.kind, title: prepared.name, summary: prepared.description}))
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
