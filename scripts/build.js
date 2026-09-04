const path = require('path');
const os = require('os');
const { spawn } = require('child_process');

const cargoBin = path.join(os.homedir(), '.cargo', 'bin');
const env = {
  ...process.env,
  PATH: `${cargoBin}${path.delimiter}${process.env.PATH || ''}`,
  CARGO_TARGET_DIR: path.join(os.homedir(), '.cargo', 'target', 'vlc-media-library')
};

const child = spawn('npx', ['tauri', 'build'], {
  stdio: 'inherit',
  env,
  shell: true
});

child.on('exit', (code) => process.exit(code || 0));
