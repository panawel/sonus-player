// The wall of covers: a second drawing on the stage's canvas, by the stage's clock (stage.setPass). It
// stands still until it is moved, draws nothing by itself, and has its covers only while it is shown.
// The places are wallLayout.js, the covers wallCache.js; WallPage.jsx has the pointer, keys and words.
import { createCovers } from './wallCache.js';
import { GROW, MAX_ANGLE, indexAt, keepIn, leanFor, leanToSee, pick, placeOf, project, soften, spread, wallLayout } from './wallLayout.js';

const FLOATS = 10;
// i: column, row, layer, light   k: colour before the cover is there, how much of the cover   j: pointed at, playing
const VERT = `#version 300 es
layout(location=0)in vec4 i;layout(location=1)in vec4 k;layout(location=2)in vec2 j;
uniform vec2 R,C;uniform vec4 G;uniform vec3 V;uniform float D;out vec2 u;flat out float L,play;flat out vec4 K;out float sh,al;
void main(){vec2 q=(vec2(gl_VertexID&1,gl_VertexID>>1)*2.-1.)*1.05;u=q;float a=(i.x-V.x)*G.x,c=cos(a),n=sin(a);
 float s=G.y*(1.+${(GROW - 1).toFixed(2)}*j.x);vec3 P=vec3(n*G.z+c*q.x*s,(i.y-V.y)*G.y*2.24+q.y*s,c*G.z-n*q.x*s-46.*j.x);
 float e=clamp(V.z*2.2-.75*abs(a)-.13*abs(i.y)-.1*fract(i.x*.37+i.y*.61),0.,1.);e=1.-pow(1.-e,3.);P.y+=(1.-e)*120.;
 float z=(P.z+G.w)/(G.z+G.w);vec2 p=C+P.xy/z;gl_Position=abs(a)>${MAX_ANGLE}||z<.15||e<=0.?vec4(3,3,0,1):vec4(p.x/R.x*2.-1.,1.-p.y/R.y*2.,0,1);
 L=i.z;K=k;play=j.y;al=e*D;sh=i.w*mix(mix(.96,.26,smoothstep(.12,.95,abs(a))),1.1,j.x);}`;
const FRAG = `#version 300 es
precision highp float;precision highp sampler2DArray;
in vec2 u;flat in float L,play;flat in vec4 K;in float sh,al;out vec4 O;uniform sampler2DArray t;
void main(){vec2 q=abs(u)-.87;float d=length(max(q,0.))+min(max(q.x,q.y),0.)-.13;
 float w=max(fwidth(d),1e-4),a=smoothstep(w*.5,-w*.5,d)*al;if(a<.004)discard; // (a width of 0 drew a dotted line across the middle covers)
 vec3 c=mix(K.rgb,texture(t,vec3(u*.5+.5,max(L,0.)),-.35).rgb,K.a)*sh;
 c+=smoothstep(-.035,0.,d)*(.10+.27*max(-u.y,0.))*sh;
 c=mix(c,vec3(1.),play*.92*smoothstep(-.026-w,-.026,d));
 O=vec4(c,a);}`;

// A pane of glass: the picture and the covers behind it, blurred, and held dark enough for words.
const PANE_VERT = `#version 300 es
uniform vec2 R;uniform vec4 P;out vec2 p;void main(){p=P.xy+(vec2(gl_VertexID&1,gl_VertexID>>1)*(P.zw+2.)-1.);gl_Position=vec4(p.x/R.x*2.-1.,1.-p.y/R.y*2.,0,1);}`;
const PANE = `#version 300 es
precision highp float;in vec2 p;out vec4 O;uniform vec2 R;uniform vec4 P;uniform float r,al;uniform sampler2D s;
float box(vec2 q,vec2 b){q=abs(q)-b+r;return length(max(q,0.))+min(max(q.x,q.y),0.)-r;}
vec4 cub(float v){vec4 n=vec4(1,2,3,4)-v,s=n*n*n;float x=s.x,y=s.y-4.*s.x,z=s.z-4.*s.y+6.*s.x;return vec4(x,y,z,6.-x-y-z)/6.;}
vec3 bic(vec2 uv,float L){vec2 z=vec2(textureSize(s,int(L)));vec2 q=uv*z-.5,f=fract(q);q-=f;vec4 x=cub(f.x),y=cub(f.y),c=q.xxyy+vec2(-.5,1.5).xyxy,g=vec4(x.xz+x.yw,y.xz+y.yw),o=(c+vec4(x.yw,y.yw)/g)/z.xxyy;float k=g.x/(g.x+g.y),l=g.z/(g.z+g.w);
return mix(mix(textureLod(s,o.yw,L).rgb,textureLod(s,o.xw,L).rgb,k),mix(textureLod(s,o.yz,L).rgb,textureLod(s,o.xz,L).rgb,k),l);}
void main(){vec2 h=P.zw*.5,c=p-P.xy-h;float d=box(c,h);float a=smoothstep(.6,-.6,d)*al;if(a<=0.)discard;
 vec2 e=vec2(.5,0);vec2 n=normalize(vec2(box(c+e.xy,h)-box(c-e.xy,h),box(c+e.yx,h)-box(c-e.yx,h))+1e-5);
 float ed=smoothstep(-26.,0.,d);vec2 q=(p-n*ed*ed*ed*30.)/R;q.y=1.-q.y;
 vec3 g=bic(q,2.);float l=dot(g,vec3(.2126,.7152,.0722));g=mix(vec3(l),g,1.25)*min(1.,.075/(l+.01));
 O=vec4(max(g,0.)*.85+vec3(.006,.006,.008)+ed*ed*.02,a);}`;

const build = (gl, vert, frag) => {
  const p = gl.createProgram();
  for (const [type, src] of [[gl.VERTEX_SHADER, vert], [gl.FRAGMENT_SHADER, frag]]) { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); gl.attachShader(p, s); gl.deleteShader(s); }
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS) && !gl.isContextLost()) console.error('Sonus: the wall could not be built:', gl.getProgramInfoLog(p));
  const u = {};
  for (let i = 0, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i < n; i++) { const { name } = gl.getActiveUniform(p, i); u[name] = gl.getUniformLocation(p, name); }
  return { p, u };
};
// What a place shows until its cover is read: a dark colour of its own.
const waiting = new WeakMap();
const waitingColour = (album) => {
  let c = waiting.get(album);
  if (!c) {
    let n = 7;
    for (const ch of album.title + album.artist) n = (n * 31 + ch.codePointAt(0)) >>> 0;
    c = [0, 2.1, 4.2].map((k) => 0.1 + 0.05 * Math.cos(n % 628 / 100 + k));
    waiting.set(album, c);
  }
  return c;
};

/** `onPoint(index)`: another cover is pointed at, or none (-1). `onMove({ rot, tile })`: after each drawing. */
export function createWall({ onPoint, onMove, calm = false, at = 0 }) {
  let albums = [], place = { w: 1, h: 1 }, g = wallLayout({ w: 1, h: 1, count: 0 }), panes = [], playing = null;
  let rot = at, to = at, rate = 12, lean = 0, leanTo = 0, entered = calm ? 1 : 0, glass = calm ? 1 : 0;
  let pointed = -1, byKeys = false, pointer = null, drag = null, near = new Map(), hidden = null;
  let sunk = 0, seen = 1;
  let gl = null, covers = null, tiles, pane, buffer, vao, bare, small = null, data = new Float32Array(0);
  let wake = () => {}, closing = false, done = false;

  const point = (i, keys = false) => { byKeys = keys; if (i === pointed) return; pointed = i; if (i >= 0 && !near.has(i)) near.set(i, 0); onPoint(i); wake(); };
  const look = () => { if (!pointer || drag?.moved || byKeys || sunk > 12) return; point(pick(g, pointer.x, pointer.y, rot, lean)); };
  const layout = () => { g = wallLayout({ ...place, count: albums.length }); g.cy -= sunk; if (place.w < 2 || !albums.length) return; rot = keepIn(g, rot); to = keepIn(g, to); lean = leanTo = Math.max(-g.lean, Math.min(g.lean, leanTo)); };
  const go = (x, speed) => { to = x; rate = speed; if (calm) rot = to; wake(); };

  const release = () => {
    if (!gl) return;
    covers?.free(); covers = null;
    if (small) { gl.deleteTexture(small.tex); gl.deleteFramebuffer(small.fb); small = null; }
    gl.deleteBuffer(buffer); gl.deleteVertexArray(vao); gl.deleteVertexArray(bare); gl.deleteProgram(tiles.p); gl.deleteProgram(pane.p);
    gl = null;
  };
  const prepare = (context) => {
    gl = context;
    tiles = build(gl, VERT, FRAG); pane = build(gl, PANE_VERT, PANE);
    buffer = gl.createBuffer(); vao = gl.createVertexArray(); bare = gl.createVertexArray();
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    [[0, 4, 0], [1, 4, 4], [2, 2, 8]].forEach(([at0, n, from]) => { gl.enableVertexAttribArray(at0); gl.vertexAttribPointer(at0, n, gl.FLOAT, false, FLOATS * 4, from * 4); gl.vertexAttribDivisor(at0, 1); });
  };
  // A copy an eighth of the size, which the glass blurs further.
  const smallCopy = (pw, ph) => {
    const w = Math.max(8, Math.round(pw / 8)), h = Math.max(8, Math.round(ph / 8));
    if (small?.w === w && small.h === h) return small;
    if (small) { gl.deleteTexture(small.tex); gl.deleteFramebuffer(small.fb); }
    const tex = gl.createTexture(), fb = gl.createFramebuffer();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texStorage2D(gl.TEXTURE_2D, 4, gl.RGBA8, w, h);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    return (small = { tex, fb, w, h });
  };

  // The covers in view, and the next ones to come, the nearest first.
  const inView = () => {
    const n = spread(g), mid = Math.round(rot), ahead = Math.sign(to - rot), out = [];
    for (let d = 0; d <= n + 2; d++) for (const c of d ? [mid + (ahead < 0 ? -d : d), mid + (ahead < 0 ? d : -d)] : [mid]) for (let r = 0; r < g.rows; r++) { const i = indexAt(g, c, r - (g.rows - 1) / 2); if (i >= 0) out.push(i); }
    return out;
  };

  const wall = {
    attach(wakeStage) { wake = wakeStage; },
    get done() { return done; },
    get layout() { return g; },
    get rot() { return to; },
    get pointed() { return pointed; },
    get held() { return covers?.count() ?? 0; },
    setAlbums(next, { deal = false } = {}) {
      const old = new Map(albums.map((a) => [a.id, a.thumb]));
      const was = albums[pointed]?.id;
      albums = next;
      for (const a of next) if (old.has(a.id) && old.get(a.id) !== a.thumb) covers?.forget(a.id);
      near = new Map();
      layout();
      if (deal) { if (!calm) entered = 0.3; }
      const again = was ? albums.findIndex((a) => a.id === was) : -1;
      pointed = -2; point(byKeys ? again : pointer ? pick(g, pointer.x, pointer.y, rot, lean) : -1, byKeys);
      wake();
    },
    setPlace(next, nextPanes) { place = next; panes = nextPanes; layout(); wake(); },
    /** The list in front comes up over the covers: they give way by `px` and fade to `part`. */
    sink(px, part) { if (px === sunk && part === seen) return; g.cy += sunk - px; sunk = px; seen = part; if (px > 12 && pointed >= 0) point(-1); wake(); },
    setPlaying(id) { if (playing !== id) { playing = id; wake(); } },
    // the pointer, in css px of the window; null once it is off the wall
    setPointer(x, y) {
      pointer = x === null ? null : { x, y };
      if (!pointer) { if (!byKeys) point(-1); return; }
      byKeys = false;
      if (drag) {
        const d = x - drag.x;
        if (Math.abs(x - drag.from) > 5) drag.moved = true;
        if (drag.moved) { const now = performance.now(); const cols = -d / (g.half * 2.5); drag.speed = drag.speed * 0.6 + 0.4 * cols / Math.max(4, now - drag.at) * 1000; drag.at = now; drag.raw += cols; rot = to = soften(g, drag.raw); drag.x = x; point(-1); wake(); }
        return;
      }
      if (!calm) { const l = leanFor(g, y); if (Math.abs(l - leanTo) > 0.004) { leanTo = l; wake(); } }
      look();
    },
    press(x) { drag = { from: x, x, raw: rot, speed: 0, at: performance.now(), moved: false }; to = rot; },
    /** Returns the cover clicked, or -1 if the wall was moved instead. */
    lift() {
      const d = drag; drag = null;
      if (!d) return -1;
      if (d.moved) { go(keepIn(g, rot + (performance.now() - d.at < 80 && !calm ? d.speed * 0.28 : 0)), 6); return -1; }
      return pointed;
    },
    scroll(px) { byKeys = false; go(keepIn(g, to + px / (g.half * 2.24)), 14); },
    jump(part) { byKeys = false; go(g.first + (g.last - g.first) * Math.max(0, Math.min(1, part)), 9); },
    partOf: (x) => (g.last > g.first ? (x - g.first) / (g.last - g.first) : 0),
    /** At once, without travelling there. */
    goTo(x) { rot = to = keepIn(g, x); wake(); },
    /** Points at a cover from the keyboard and brings it into view. */
    show(i) {
      if (i < 0 || i >= albums.length) return;
      const p = placeOf(g, i);
      const d = p.column - to, free = Math.max(0.5, g.reach - 0.2);
      if (p.column === 0 || p.column === g.columns - 1) go(p.column ? g.last : g.first, 9); // (an end: all the way)
      else if (Math.abs(d) > free) go(keepIn(g, p.column - Math.sign(d) * (Math.abs(d) > g.reach * 3 ? 0 : free)), 9);
      leanTo = leanToSee(g, p.row, Math.abs(p.column - to));
      if (calm) lean = leanTo;
      point(i, true);
      wake();
    },
    step(dx, dy) {
      if (pointed < 0) { const c = Math.max(0, Math.min(g.columns - 1, Math.round(rot))); wall.show(indexAt(g, c, 0) >= 0 ? indexAt(g, c, 0) : albums.length - 1); return; }
      const p = placeOf(g, pointed), next = indexAt(g, p.column + dx, p.row + dy);
      if (next >= 0) wall.show(next); else if (dx > 0 && p.column + 1 < g.columns) wall.show(albums.length - 1);
    },
    tile(i) { const p = placeOf(g, i); return project(g, p.column, p.row, rot, lean, near.get(i) ?? 0); },
    /** The cover that has flown to the front is no longer on the wall. */
    hide(i) { hidden = albums[i]?.id ?? null; },
    close() { closing = true; pointer = null; point(-1); wake(); },
    lost() { gl = null; covers = null; small = null; },
    destroy() { closing = done = true; release(); },

    // Called by the stage for each frame, after its own picture. Returns whether something still moves.
    draw({ gl: context, dt, pw, ph, base }) {
      if (done) return false;
      if (gl !== context) prepare(context);
      const now = performance.now();
      let busy = false;
      const ease = (x, target, speed, near0) => { if (calm || Math.abs(target - x) < near0) return target; busy = true; return x + (target - x) * (1 - Math.exp(-dt * speed)); };
      if (!drag) rot = ease(rot, to, rate, 0.0015);
      lean = ease(lean, leanTo, 7, 0.0015);
      entered = ease(entered, closing ? 0 : 1, closing ? (hidden ? 9 : 16) : 3.1, 0.006);
      glass = ease(glass, closing ? 0 : 1, closing ? 12 : 7, 0.006);
      if (closing && entered <= 0.02) { done = true; release(); return false; }
      if (!byKeys && pointer && !closing) look();
      for (const [i, x] of near) { const k = ease(x, i === pointed ? 1 : 0, 11, 0.004); if (k === 0 && i !== pointed) near.delete(i); else near.set(i, k); }

      const order = inView();
      const slots = Math.min(192, (2 * spread(g) + 5) * g.rows);
      if (!covers || covers.slots < slots) { covers?.free(); covers = createCovers(gl, slots, () => wake()); }
      if (!closing && covers.want(order.slice(0, covers.slots).map((i) => albums[i]), now)) busy = true;

      if (data.length < order.length * FLOATS) data = new Float32Array(order.length * FLOATS);
      const any = Math.max(0, ...near.values());
      let n = 0;
      const add = (i) => {
        const a = albums[i];
        if (a.id === hidden) return;
        const p = placeOf(g, i), h = covers.get(a.id), k = near.get(i) ?? 0, c = waitingColour(a);
        const shown = h ? calm ? 1 : Math.min(1, (now - h.at) / 260) : 0;
        if (shown < 1 && h) busy = true;
        data.set([p.column, p.row, h?.layer ?? -1, (a.missing ? 0.34 : 1) * (1 - 0.34 * any * (1 - k)), ...c, shown, k, a.id === playing ? 1 : 0], n++ * FLOATS);
      };
      for (const i of order) if (!near.has(i)) add(i);
      for (const [i] of [...near].sort((a, b) => a[1] - b[1])) if (order.includes(i)) add(i); // the nearest over its neighbours

      gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferData(gl.ARRAY_BUFFER, data.subarray(0, n * FLOATS), gl.DYNAMIC_DRAW);
      const drawTiles = () => {
        if (seen <= 0) return;
        gl.bindVertexArray(vao);
        gl.useProgram(tiles.p);
        gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D_ARRAY, covers.tex);
        gl.uniform1i(tiles.u.t, 0);
        gl.uniform2f(tiles.u.R, g.w, g.h);
        gl.uniform2f(tiles.u.C, g.cx, g.cy);
        gl.uniform4f(tiles.u.G, g.angle, g.half, g.radius, g.persp);
        gl.uniform3f(tiles.u.V, rot, lean, entered);
        gl.uniform1f(tiles.u.D, seen);
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, n);
        gl.disable(gl.BLEND);
      };
      drawTiles();
      if (panes.length && glass > 0) {
        const copy = smallCopy(pw, ph);
        gl.bindFramebuffer(gl.FRAMEBUFFER, copy.fb);
        base(copy.w, copy.h);
        drawTiles();
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.viewport(0, 0, pw, ph);
        gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, copy.tex);
        gl.generateMipmap(gl.TEXTURE_2D);
        gl.bindVertexArray(bare);
        gl.useProgram(pane.p);
        gl.uniform1i(pane.u.s, 0);
        gl.uniform2f(pane.u.R, g.w, g.h);
        gl.uniform1f(pane.u.al, glass);
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
        for (const p of panes) { gl.uniform4f(pane.u.P, p.x, p.y, p.w, p.h); gl.uniform1f(pane.u.r, p.r); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); }
        gl.disable(gl.BLEND);
      }
      onMove({ rot, part: g.last > g.first ? (rot - g.first) / (g.last - g.first) : 0, tile: pointed >= 0 ? wall.tile(pointed) : null });
      return busy || !!drag?.moved;
    },
  };
  return wall;
}
