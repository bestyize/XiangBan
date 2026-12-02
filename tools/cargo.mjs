import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { constants, tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Cargo keeps binaries and bundles in its normal target directory. Only this
// invocation owns the intermediate directory, including during dev/watch runs.
export async function runRustBuild(command, args, { cwd, env = process.env } = {}) {
  const buildDir = await mkdtemp(path.join(tmpdir(), 'xiangban-cargo-'));
  try {
    const child = spawn(command, args, {
      cwd, env: { ...env, CARGO_BUILD_BUILD_DIR: buildDir }, stdio: 'inherit',
    });
    const interrupt = () => child.kill('SIGINT');
    const terminate = () => child.kill('SIGTERM');
    process.on('SIGINT', interrupt);
    process.on('SIGTERM', terminate);
    try {
      return await new Promise((resolve, reject) => {
        child.once('error', reject);
        child.once('close', (code, signal) => resolve(code ?? (128 + constants.signals[signal])));
      });
    } finally {
      process.off('SIGINT', interrupt);
      process.off('SIGTERM', terminate);
    }
  } finally {
    await rm(buildDir, { recursive: true, force: true, maxRetries: 5 });
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    process.exitCode = await runRustBuild('cargo', process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
