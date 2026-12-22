// Exercise the production USB event allowlist with the CMU's BusyBox.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const rootfs = path.resolve(process.argv[2] || 'decrypted/rootfs-324A');
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'waa-audio-export-'));
const source = fs.readFileSync(new URL('./stick.sh', import.meta.url), 'utf8');
const start = source.indexOf('audio_events_export() {');
const end = source.indexOf('\naudio_diag_sample()', start);
assert.ok(start >= 0 && end > start);
const fn = source.slice(start, end);
const out = path.join(work, 'out');
const aawl = path.join(work, 'aawl');
fs.mkdirSync(out);
fs.mkdirSync(aawl);
const good = '2:3 grant_begin 10/3 9/0\n';
const video = '2:3 projection 4/1 0/0\n2:4 sink_setup_skip 0/6 0/3\n2:4 projection_replay_begin 4/1 0/3\n' +
  '2:4 projection_replay 4/1 0/4\n2:4 projection_replay_skip 0/2 0/3\n2:5 session 3/0 1/24\n' +
  // 1.0.38 video-grant caller: path/state, origin/input (other = unknown), session/projection.
  '6:48 focus_path 0/2 9/7\n6:48 focus_origin 0/1 other\n6:48 focus_session 3/2 0/1\n';
fs.writeFileSync(path.join(aawl, 'audio-events'),
  video + good + '2:3 audio 10/3 9/0 secret\n2:3 unknown 0/0 0/0\n2:3 sink_setup_skipped 0/6 0/3\n' +
  '123456:3 audio 0/0 0/0\nMAC=02:00:00:00:00:01\n' + good.repeat(600));
const bb = path.join(rootfs, 'bin/busybox');
const quote = s => "'" + s.replaceAll("'", "'\\''") + "'";
// Resolve every external command through the same target BusyBox.
const wrappers = ['grep', 'head', 'mv'].map(name =>
  `${name}() { /usr/bin/qemu-arm-static -L ${quote(rootfs)} ${quote(bb)} ${name} "$@"; }`
).join('\n');
execFileSync('/usr/bin/qemu-arm-static', ['-L', rootfs, bb, 'sh', '-c',
  `${wrappers}\n${fn}\naudio_events_export`],
  { env: { ...process.env, OUT: out, AAWL: aawl } });
assert.equal(fs.readFileSync(path.join(out, 'audio-events.txt'), 'utf8'), video + good.repeat(512 - video.split('\n').length + 1));
assert.equal(fs.existsSync(path.join(out, 'audio-events.tmp')), false);
console.log('Audio export: valid events retained, malformed/private lines rejected, 512-event cap enforced.');
