// Run: (cd rust && cargo build --release --examples) && node tools/golden.mjs
// Runs the JS reference bakeMaps (extracted verbatim from engine.src.js) and compares with the Rust dump.
import fs from 'node:fs'; import { execFileSync } from 'node:child_process';
const root = new URL('..', import.meta.url).pathname;
const src = fs.readFileSync(root + 'src/core/engine.src.js', 'utf8').split('\n');
const helpers = src.slice(25, 28).join('\n');
const i0 = src.findIndex((l) => l.includes('function profH'));
const i1 = src.findIndex((l) => l.includes('const dispRGBA = new Uint8ClampedArray'));
let body = src.slice(i0, i1).join('\n').replace(/let wasmBaker = null;[\s\S]*?function bakeMaps/, 'function bakeMaps').replace(/if \(wasmBaker\) \{[\s\S]*?\n    \}\n/, '');
body += '\n    return { W, H, dx, dy, spec, shade, maxD, scale: (maxD * 2 * 255) / 254 };\n  }';
const bake = new Function(helpers + '\n' + body + '\nreturn bakeMaps;')();
const KEYS = ['ior','thickness','bezel','base','refr','profile','cornerN','lightAngle','shadowR','glareR','rimW','rimI','rimFar','glareConv','glareFar','glareI','fresnel','contact','shadowA','noInvert'];
const D = { ior:1.5,thickness:44,bezel:30,base:0,refr:1,profile:0,cornerN:3.25,lightAngle:-135,shadowR:28,glareR:12,rimW:1.6,rimI:.8,rimFar:.55,glareConv:2,glareFar:.5,glareI:.5,fresnel:.35,contact:1,shadowA:.22,noInvert:1 };
const cases = [
  ['button 60x60 r30', 60, 60, 30, {}],
  ['navbar 560x58 r29', 560, 58, 29, { bezel: 22, thickness: 30 }],
  ['card 300x190 r34', 300, 190, 34, { bezel: 40, thickness: 60, ior: 1.7 }],
  ['orb circle profile', 150, 150, 75, { profile: 1, bezel: 75, thickness: 90, noInvert: 0, refr: 1.25 }],
  ['lip profile', 220, 90, 20, { profile: 2, bezel: 30, glareI: .9 }],
  ['tiny 20x14', 20, 14, 7, { bezel: 12 }],
  ['odd 123.6x77.2 r11', 123.6, 77.2, 11, { cornerN: 4, lightAngle: 60, rimFar: .2 }],
];
let worst = 0, bad = 0;
for (const [name, w, h, r, o] of cases) {
  const P = Object.assign({}, D, o);
  const js = bake(w, h, r, P);
  const out = (process.env.TMPDIR || '/tmp') + '/lg-golden';
  const res = execFileSync(root + 'rust/target/release/examples/dump', [w, h, r, out, ...KEYS.map(k => P[k])].map(String)).toString().trim().split(' ');
  const [W, H, scale] = [+res[0], +res[1], +res[2]];
  if (W !== js.W || H !== js.H) throw new Error(name + ' size mismatch');
  const disp = fs.readFileSync(out + '.disp'), spec = fs.readFileSync(out + '.spec'), shade = fs.readFileSync(out + '.shade');
  let maxDiff = 0, n = 0;
  for (let i = 0; i < W * H; i++) {
    const jd = [128 + (js.dx[i] / js.maxD) * 127, 128 + (js.dy[i] / js.maxD) * 127];
    const jr = [Math.max(0,Math.min(255,jd[0])), Math.max(0,Math.min(255,jd[1]))].map(v => { const f = Math.floor(v), d = v - f; return d < .5 ? f : d > .5 ? f + 1 : (f % 2 ? f + 1 : f); });
    const pairs = [[disp[i*4], jr[0]], [disp[i*4+1], jr[1]], [spec[i*4+3], js.spec[i*4+3]], [shade[i*4+3], js.shade[i*4+3]]];
    for (const [a, b] of pairs) { const df = Math.abs(a - b); if (df > maxDiff) maxDiff = df; if (df > 1) n++; }
  }
  const sd = Math.abs(scale - js.scale);
  worst = Math.max(worst, maxDiff); bad += n;
  console.log(name.padEnd(22), `${W}x${H}`.padEnd(8), 'max byte diff', maxDiff, ' >1:', n, ' scale diff', sd.toExponential(1));
}
console.log(bad === 0 ? 'PASS: Rust matches JS reference (<=1/255 everywhere)' : 'FAIL ' + bad);
process.exit(bad ? 1 : 0);
