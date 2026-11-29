// Installs the AVR core and the libraries the generated code uses, into .arduino-user.
import { LIBRARIES, runCli } from '../server/arduino';

const core = await runCli(['core', 'install', 'arduino:avr']);
console.log(core.out);
const libs = await runCli(['lib', 'install', ...LIBRARIES]);
console.log(libs.out);
process.exit(core.code || libs.code);
