// Directory of the redis-commander package (package.json, config/, web/), for the source in lib/ as well as
// for the tsc build in build/lib/. Loads no config, the bin scripts use it before node-config is loaded.

import fs from 'fs';
import path from 'path';

function findPackageDir(dir: string): string {
  while (!fs.existsSync(path.join(dir, 'package.json'))) {
    const parent = path.dirname(dir);
    if (parent === dir) throw new Error(`no package.json found above ${import.meta.dirname}`);
    dir = parent;
  }
  return dir;
}

export const packageDir = findPackageDir(import.meta.dirname);
