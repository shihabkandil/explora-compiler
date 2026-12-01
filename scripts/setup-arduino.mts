// Installs the AVR core and the libraries the generated code uses, into .arduino-user.
import { LIBRARIES, runCli } from '../server/arduino';

const core = await runCli(['core', 'install', 'arduino:avr'], 30 * 60_000);
console.log(core.out);
const libs = await runCli(['lib', 'install', ...LIBRARIES], 30 * 60_000);
console.log(libs.out);
process.exit(core.code || libs.code);
