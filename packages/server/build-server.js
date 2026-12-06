// Builds the server with esbuild into build/, as the workspace package @redis-commander/shared is not
// published to npm:
// - build/shared/index.js: @redis-commander/shared bundled into one file, without zod (imported from node_modules)
// - build/lib/: one JavaScript file per .js and .ts file in lib/; imports of @redis-commander/shared point to build/shared/index.js,
//   imports of npm packages and of other files in lib/ stay as they are, so the modules load in the same
//   order as the source (lib/cli.ts loads node-config only after changing the working directory)
// - build/docs/scalar.js: the browser bundle of the API docs UI (Scalar, a devDependency), with its license notices:
//   the npm package and the Docker image get this one file instead of the ~480 packages Scalar depends on
// Type checks are done by tsc -b (noEmit for the server).
// @redis-commander/shared is not a declared dependency of the server: the published package.json must not name
// a package that is not on npm. It resolves through the link npm creates for every workspace in node_modules.
// Usage: node build-server.js (after tsc -b, which builds packages/shared/dist)

import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';
import { build } from 'esbuild';

const serverDir = import.meta.dirname;
const libDir = path.join(serverDir, 'lib');
const buildDir = path.join(serverDir, 'build');
const outDir = path.join(buildDir, 'lib');
const sharedOutFile = path.join(buildDir, 'shared', 'index.js');

const common = {
  absWorkingDir: serverDir,
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  sourcemap: true,
};

/** keeps all imports external, @redis-commander/shared as relative import of build/shared/index.js */
const externalImports = {
  name: 'external-imports',
  setup(b) {
    b.onResolve({ filter: /.*/ }, (args) => {
      if (args.kind === 'entry-point') return undefined;
      if (args.path === '@redis-commander/shared') {
        const outFile = path.join(outDir, path.relative(libDir, args.importer));
        let relative = path.relative(path.dirname(outFile), sharedOutFile).split(path.sep).join('/');
        if (!relative.startsWith('.')) relative = './' + relative;
        return { path: relative, external: true };
      }
      return { external: true };
    });
  },
};

// the source files of lib/ (a glob of esbuild fails once a pattern matches no file)
const entryPoints = fs
  .readdirSync(libDir, { recursive: true, encoding: 'utf8' })
  .filter((file) => /\.(js|ts)$/.test(file) && !file.endsWith('.d.ts'))
  .map((file) => path.join('lib', file));

/** the root directory of an installed package (its exports do not include package.json) */
function packageRoot(name) {
  let dir = path.dirname(createRequire(import.meta.url).resolve(name));
  while (
    !fs.existsSync(path.join(dir, 'package.json')) ||
    JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')).name !== name
  ) {
    const parent = path.dirname(dir);
    if (parent === dir) throw new Error(`package root of ${name} not found`);
    dir = parent;
  }
  return dir;
}

/** copies the standalone browser bundle of Scalar to build/docs/scalar.js, its license notices in front of it */
function copyScalarBundle() {
  const root = packageRoot('@scalar/api-reference');
  const { version } = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  const notices = ['LICENSE', 'THIRD_PARTY_NOTICES']
    .map((file) => fs.readFileSync(path.join(root, file), 'utf8').trim())
    .join('\n\n');
  if (notices.includes('*/')) throw new Error('license notices of @scalar/api-reference contain "*/"');
  const outFile = path.join(buildDir, 'docs', 'scalar.js');
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  fs.writeFileSync(
    outFile,
    `/*! @scalar/api-reference ${version} - https://github.com/scalar/scalar\n\n${notices}\n*/\n` +
      fs.readFileSync(path.join(root, 'dist', 'browser', 'standalone.js'), 'utf8'),
  );
}

fs.rmSync(outDir, { recursive: true, force: true });
fs.rmSync(path.dirname(sharedOutFile), { recursive: true, force: true });
fs.rmSync(path.join(buildDir, 'docs'), { recursive: true, force: true });
copyScalarBundle();
// zod stays external: one zod for the server, covenix and the schemas (no second copy, instanceof checks work)
await build({
  ...common,
  entryPoints: ['@redis-commander/shared'],
  outfile: sharedOutFile,
  external: ['zod'],
  logLevel: 'warning',
});
await build({
  ...common,
  entryPoints,
  outbase: 'lib',
  outdir: outDir,
  plugins: [externalImports],
  logLevel: 'warning',
});
