// Copies the build of the web client (packages/client/dist) into the package as client/, where the server serves it
// from (lib/ui.ts). Run by prepack after the client is built; the Dockerfile copies it the same way.
import fs from 'node:fs';
import path from 'node:path';

const packageDir = path.join(import.meta.dirname, '..');
const source = path.join(packageDir, '..', 'client', 'dist');
const target = path.join(packageDir, 'client');

if (process.argv[2] === '--remove') {
  fs.rmSync(target, { recursive: true, force: true });
} else {
  if (!fs.existsSync(path.join(source, 'index.html'))) {
    console.error(`no client build in ${source}: run "npm run build -w packages/client" first`);
    process.exit(1);
  }
  fs.rmSync(target, { recursive: true, force: true });
  fs.cpSync(source, target, { recursive: true });
}
