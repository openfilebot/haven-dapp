import { existsSync } from 'fs';
import { execSync } from 'child_process';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const sdkDir = join(root, 'haven-aol', 'packages', 'typescript');

if (!existsSync(join(sdkDir, 'package.json'))) {
  console.log(
    'Skipping haven-aol SDK install: clone https://github.com/openfilebot/haven-aol to haven-aol'
  );
  process.exit(0);
}

execSync('npm install', { cwd: sdkDir, stdio: 'inherit' });
