// Every literal dialog text in stick.sh must fit the car's jci-dialog, whose
// parse_lines keeps 5 lines of 63 characters and drops the rest unseen.
import assert from 'node:assert/strict';
import fs from 'node:fs';

const LINES = 5, CHARS = 63;
const source = fs.readFileSync(new URL('./stick.sh', import.meta.url), 'utf8');
let checked = 0;
const check = (text, where) => {
  const lines = text.split('\\n');
  assert.ok(lines.length <= LINES, `${where}: ${lines.length} lines: ${text}`);
  for (const line of lines) assert.ok(line.length <= CHARS, `${where}: ${line.length} chars: ${line}`);
  checked++;
};
source.split('\n').forEach((line, i) => {
  if (/^\s*#/.test(line)) return;
  const calls = /(?:\bpopup|\bask(?:_for|_hold)?\b[^"]*(?:"\$\w+"[^"]*)?|\bfail [a-z0-9-]+|--text=|\b(?:MESSAGE|STALL_TEXT|RUN_TEXT|hold_text)=)\s*"((?:[^"\\]|\\.)*)"/g;
  for (const [, text] of line.matchAll(calls)) check(text, `stick.sh:${i + 1}`);
});
assert.ok(checked > 60, `only ${checked} texts found`);

// The longest end of a dongle run: a two-line result, then one line each for
// Bluetooth, stock state and the save. The save line must still be drawn.
const suffixes = [...source.matchAll(/MESSAGE="\$MESSAGE\\n([^"]*)"/g)].map(m => m[1]);
assert.ok(suffixes.length >= 6);
for (const text of suffixes) assert.ok(!text.includes('\\n'), `suffix is one line: ${text}`);
assert.match(source, /popup "Unplug the Wi-Fi dongle[^"]*save the results[^"]*\\n\$MESSAGE"/,
  'the save instruction comes before the variable text');
console.log(`dialog texts: ${checked} literals fit ${LINES} lines of ${CHARS} characters`);
