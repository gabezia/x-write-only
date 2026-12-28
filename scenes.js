// Backdrops you can pick in the sidebar, the slow motion each one has, and the music.
const WO_SCENES = [
  { id: 'layers', name: 'Layers' },
  { id: 'stacks', name: 'Stacks' },
  { id: 'afterhours', name: 'After hours' },
  { id: 'chamber', name: 'Chamber' },
  { id: 'paper', name: 'Paper' },
];

// Played in this order once the music button is on, then round again.
const WO_MUSIC = [
  { id: 'satie-gymnopedie-1', name: 'Satie, Gymnopédie No. 1' },
  { id: 'chopin-waltz-b-minor', name: 'Chopin, Waltz in B minor' },
  { id: 'tchaikovsky-old-french-song', name: 'Tchaikovsky, Old French Song' },
  { id: 'chopin-prelude-e-minor', name: 'Chopin, Prelude in E minor' },
  { id: 'schumann-foreign-lands', name: 'Schumann, Of Foreign Lands and Peoples' },
  { id: 'bach-prelude-c', name: 'Bach, Prelude in C' },
];

// One small shader per scene. p is the position in the picture (0–1, y down), t is seconds.
// Each returns the picture's colour with something moving in it.
const WO_SHADERS = {
  // A pulse of light runs through the glass, front sheet to back.
  layers: `
    vec3 c = pic(p);
    float glow = smoothstep(.10, .55, lum(c));
    float x = (p.x - .40) / .56;
    float head = fract(t / 7.) * 1.7 - .3;
    float pulse = exp(-pow((x - head) * 5.5, 2.));
    float twinkle = noise(p * vec2(110., 62.) + vec2(t * .5, -t * .3));
    c *= 1. + glow * (pulse * 1.5 + (twinkle - .5) * .8 * smoothstep(.74, .66, p.y));
    c += vec3(.45, .85, .78) * pulse * smoothstep(.02, .16, lum(c)) * .10;
    return c;`,
  // The shelf lamp breathes, and dust turns in its light.
  stacks: `
    vec3 c = pic(p);
    float lamp = .5 + .5 * sin(t * .55) * .7 + .15 * sin(t * 1.7);
    c *= 1. + (lamp - .5) * .22 * smoothstep(.03, .4, lum(c));
    float zone = smoothstep(.42, .72, p.x) * smoothstep(1., .75, p.y);
    c += vec3(1., .72, .38) * motes(p, vec2(.006, -.010)) * zone * smoothstep(.30, .05, lum(c)) * .22;
    return c;`,
  // Haze crosses the sky, the horizon cools and warms, a few windows go on and off.
  afterhours: `
    vec3 c = pic(p);
    float sky = 1. - smoothstep(.655, .664, p.x);
    float haze = fbm(vec2(p.x * 2.4 - t * .035, p.y * 7. + t * .006));
    float low = smoothstep(.35, .86, p.y) * smoothstep(1., .88, p.y);
    c += sky * (haze - .45) * (vec3(.030, .045, .075) + vec3(.22, .10, .05) * low);
    c *= 1. + low * sky * .16 * sin(t * .3);
    // The windows line up with the tower's own mullions, and raise the lamps already in them.
    vec2 g = vec2((p.x - .7798) / .0217, (p.y - .0145 * (p.x - .87) / .2 - .5465) / .1193);
    vec2 f = fract(g);
    float h = hash(floor(g) + 11.);
    float on = step(.45, h) * smoothstep(.0, .5, sin(t * (.10 + h * .12) + h * 60.));
    float pane = smoothstep(.04, .16, f.x) * smoothstep(.98, .86, f.x) * smoothstep(.2, .7, f.y) * smoothstep(1., .95, f.y);
    pane *= step(.7798, p.x) * step(.548, p.y);
    c += on * pane * (c * vec3(3.4, 2.2, 1.1) + vec3(.075, .046, .018) * f.y);
    return c;`,
  // Dust falls through the shaft of light as it slowly shifts.
  chamber: `
    vec3 c = pic(p);
    float w = mix(.075, .15, p.y);
    float shaft = smoothstep(w, 0., abs(p.x - .785)) * smoothstep(.06, .16, p.y) * smoothstep(.86, .6, p.y);
    float drift = fbm(vec2(p.x * 9. + t * .05, p.y * 3. - t * .09));
    c += vec3(.80, .84, .90) * shaft * (drift - .32) * .26;
    c += vec3(1.) * motes(p, vec2(.003, .012)) * shaft * .75;
    c *= 1. + .10 * sin(t * .4) * smoothstep(.08, .5, lum(c));
    return c;`,
  // The sheet sways as if a window were open.
  paper: `
    float hold = smoothstep(.55, .80, p.x) * smoothstep(1., .90, p.x) * smoothstep(.0, .3, p.y) * smoothstep(1., .72, p.y);
    vec2 d = vec2(sin(t * .55 + p.y * 3.4), .55 * sin(t * .42 + p.x * 5.)) * .0125 * hold;
    vec3 c = pic(p + d);
    float body = smoothstep(.06, .25, max(c.r, c.b));
    c *= 1. + body * .13 * sin(t * .55 + p.y * 4. - p.x * 6.);
    return c;`,
};

const WO_SHADER_HEAD = `
precision highp float;
uniform sampler2D img; uniform vec2 size; uniform float t; uniform float ratio;
float hash(vec2 v) { v = fract(v * vec2(123.34, 456.21)); v += dot(v, v + 45.32); return fract(v.x * v.y); }
float lum(vec3 c) { return dot(c, vec3(.299, .587, .114)); }
vec3 pic(vec2 p) { return texture2D(img, p).rgb; }
float noise(vec2 v) {
  vec2 i = floor(v), f = fract(v); f = f * f * (3. - 2. * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
float fbm(vec2 v) { return noise(v) * .55 + noise(v * 2.1 + 7.) * .3 + noise(v * 4.3 + 3.) * .15; }
// Soft specks that drift and fade in and out.
float motes(vec2 p, vec2 v) {
  float sum = 0.;
  for (int i = 0; i < 3; i++) {
    float k = float(i), n = 16. + k * 9.;
    vec2 q = (p * vec2(ratio, 1.) - v * t * (1. + k * .4) + k * 3.7) * n;
    vec2 id = floor(q); float h = hash(id + k * 17.);
    vec2 at = vec2(.25 + .5 * h, .25 + .5 * hash(id + 9.)) + .15 * vec2(sin(t * .5 + h * 40.), cos(t * .4 + h * 30.));
    float r = .025 + .035 * hash(id + 4.);
    sum += step(.72, h) * smoothstep(r, 0., length(fract(q) - at)) * (.5 + .5 * sin(t * .7 + h * 50.));
  }
  return sum;
}`;

// Draws a scene on a canvas, cropped like object-fit: cover; object-position: right.
// Calls ready() after the first frame. Returns a function that stops it, or null without WebGL.
function woAnimate(canvas, id, bitmap, ready) {
  const gl = canvas.getContext('webgl', { alpha: false, antialias: false, powerPreference: 'low-power' });
  if (!gl) return null;
  const make = (type, src) => { const x = gl.createShader(type); gl.shaderSource(x, src); gl.compileShader(x); return x; };
  const prog = gl.createProgram();
  gl.attachShader(prog, make(gl.VERTEX_SHADER, 'attribute vec2 a; void main() { gl_Position = vec4(a, 0., 1.); }'));
  gl.attachShader(prog, make(gl.FRAGMENT_SHADER, `${WO_SHADER_HEAD}
    vec3 scene(vec2 p) { ${WO_SHADERS[id]} }
    void main() {
      vec2 q = vec2(gl_FragCoord.x, size.y - gl_FragCoord.y) / size;
      float r = size.x / size.y;
      vec2 p = r > ratio ? vec2(q.x, .5 + (q.y - .5) * ratio / r) : vec2(1. - (1. - q.x) * r / ratio, q.y);
      vec3 c = scene(p) + (hash(gl_FragCoord.xy) - .5) / 255.;
      gl_FragColor = vec4(c, 1.);
    }`));
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) { console.warn('Writer backdrop:', gl.getProgramInfoLog(prog)); return null; }
  gl.useProgram(prog);
  const buf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const a = gl.getAttribLocation(prog, 'a');
  gl.enableVertexAttribArray(a);
  gl.vertexAttribPointer(a, 2, gl.FLOAT, false, 0, 0);
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, bitmap);
  for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
  const at = (n) => gl.getUniformLocation(prog, n);
  const [uSize, uT] = [at('size'), at('t')];
  gl.uniform1f(at('ratio'), bitmap.width / bitmap.height);

  let raf = 0, last = 0, clock = 0, first = true;
  const frame = (now) => {
    raf = requestAnimationFrame(frame); // the browser pauses this in background tabs
    if (now - last < 32) return; // about 30 frames a second is plenty for slow motion
    clock += Math.min(now - last, 100) / 1000;
    last = now;
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h) return; // hidden
    const k = Math.min(devicePixelRatio || 1, 2048 / w, 1.5);
    const W = Math.round(w * k), H = Math.round(h * k);
    if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H; gl.viewport(0, 0, W, H); }
    gl.uniform2f(uSize, W, H);
    gl.uniform1f(uT, clock);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    if (first) { first = false; ready?.(); }
  };
  raf = requestAnimationFrame(frame);
  return () => {
    cancelAnimationFrame(raf);
    gl.getExtension('WEBGL_lose_context')?.loseContext();
  };
}
