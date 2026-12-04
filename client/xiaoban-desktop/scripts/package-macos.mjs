import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const guideRenderer = fileURLToPath(new URL('../src-tauri/macos/render-install-guide.swift', import.meta.url));
const icon = fileURLToPath(new URL('../src-tauri/icons/icon.png', import.meta.url));
const installCommand = 'xattr -r -s -d com.apple.quarantine "/Applications/小伴.app"';
const guideName = '安装图示.png';
const commandName = '安装命令.txt';

export async function packageMacosZip(app, outputDirectory = path.dirname(app)) {
  const info = path.join(app, 'Contents/Info.plist');
  const plistValue = (key) => execFileSync('/usr/libexec/PlistBuddy', ['-c', `Print :${key}`, info], { encoding: 'utf8' }).trim();
  const version = plistValue('CFBundleShortVersionString');
  if (!/^[0-9][0-9A-Za-z.+-]*$/.test(version)) {
    throw new Error(`Invalid macOS bundle version: ${version}`);
  }
  const minimumMacOS = plistValue('LSMinimumSystemVersion').replace(/\.0$/, '');
  const fileName = `XiaoBanWallpaper-${version}-MacOS-aarch64.zip`;
  await mkdir(outputDirectory, { recursive: true });
  const work = await mkdtemp(path.join(outputDirectory, '.xiaoban-macos-zip-'));
  try {
    const contents = path.join(work, 'contents');
    const appName = path.basename(app);
    const archive = path.join(work, fileName);
    await mkdir(contents);
    execFileSync('/usr/bin/ditto', [app, path.join(contents, appName)], { stdio: 'inherit' });
    execFileSync('/usr/bin/swift', [
      guideRenderer, icon, path.join(contents, guideName), installCommand, minimumMacOS,
    ], { stdio: 'inherit' });
    await writeFile(path.join(contents, commandName), installCommand, 'utf8');
    execFileSync('/usr/bin/ditto', ['-c', '-k', '--sequesterRsrc', contents, archive], { stdio: 'inherit' });
    execFileSync('/usr/bin/unzip', ['-tq', archive], { stdio: 'inherit' });
    // macOS zipinfo can misread ditto's UTF-8 filenames.
    const names = execFileSync('/usr/bin/tar', ['-tf', archive], {
      encoding: 'utf8',
      env: { ...process.env, LC_ALL: 'en_US.UTF-8' },
    }).trim().split('\n').map((name) => name.split('/')[0]);
    const items = new Set(names.filter((name) => name !== '__MACOSX'));
    if (items.size !== 3 || ![appName, guideName, commandName].every((name) => items.has(name))) {
      throw new Error(`Unexpected contents in ${fileName}: ${[...items].join(', ')}`);
    }
    const destination = path.join(outputDirectory, fileName);
    await rename(archive, destination);
    return destination;
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}
