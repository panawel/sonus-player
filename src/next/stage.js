// The new design's one picture: the song's cover, sharp in its place and melting into moving light
// around it. WebGL2; everything else (words, buttons, the list) is ordinary page on top of it.
//
// When it draws, and when it doesn't (the speed rules, docs/ARCHITECTURE.md "The new design"):
//   - a song change or a layout change: up to 60 frames a second, until it settles (about a second)
//   - a song playing: 30 a second, for the slow flow of the light and its answer to the music
//   - paused: the flow slows to a stop, then nothing at all is drawn
//   - window hidden, or a small player showing: nothing at all, and its full-size picture is let go
// The timer, not requestAnimationFrame, sets the pace between frames: asking for an animation frame
// keeps the whole page drawing at the display's rate (120 a second on a MacBook Pro).
const AMBIENT_MS = 1000 / 30;
const MOVING_MS = 1000 / 60;
// Above this many pixels the picture is drawn smaller and scaled up: almost all of it is soft light.
const MAX_PIXELS = 3.6e6;
// Behind a page of text there is only soft light: once it has settled there, half the width and height
// look the same and take a quarter of the memory (a full-size picture is 14 MB, and the Mac keeps several).
const SOFT = 0.5;

const VERT = `#version 300 es
void main(){vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2);gl_Position=vec4(p*2.-1.,0,1);}`;

// W    window size (css px)          A      cover: centre x, y, half its side (css px)
// T    the flow's own time           mixv   0 = cover a, 1 = cover b
// focus 1 = the cover is an object   bell   0..1..0 through a song change: the cover lets go
// quiet: from y, to y (0..1 of the height), amount; w = where the calm side starts (0..1 of the width)
// obj: the cover as an object (a framed one, or the label of a record): centre x, y, half its side, how
//      much of it shows; disc: 0 = framed, 1 = a record, and how far that has turned
// deep: how much of the picture is the cover's one colour instead, and how light that colour is
// la, lb: how many mip levels each cover has above or below a 1024px one
const FRAG = `#version 300 es
precision highp float;out vec4 O;
uniform vec2 R,W;uniform float T,D,mixv,focus,en,bell,la,lb;uniform vec3 A,key;uniform vec4 quiet,obj;uniform vec2 disc,deep;uniform sampler2D a,b;
float h1(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
float ns(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h1(i),h1(i+vec2(1,0)),f.x),mix(h1(i+vec2(0,1)),h1(i+1.),f.x),f.y);}
vec4 cub(float v){vec4 n=vec4(1,2,3,4)-v,s=n*n*n;float x=s.x,y=s.y-4.*s.x,z=s.z-4.*s.y+6.*s.x;return vec4(x,y,z,6.-x-y-z)/6.;}
vec3 bic(sampler2D t,vec2 uv,float L){vec2 z=vec2(textureSize(t,int(L)));vec2 p=uv*z-.5,f=fract(p);p-=f;vec4 x=cub(f.x),y=cub(f.y),c=p.xxyy+vec2(-.5,1.5).xyxy,s=vec4(x.xz+x.yw,y.xz+y.yw),o=(c+vec4(x.yw,y.yw)/s)/z.xxyy;float k=s.x/(s.x+s.y),l=s.z/(s.z+s.w);
return mix(mix(textureLod(t,o.yw,L).rgb,textureLod(t,o.xw,L).rgb,k),mix(textureLod(t,o.yz,L).rgb,textureLod(t,o.xz,L).rgb,k),l);}
vec3 soft(sampler2D t,vec2 uv,float l){float k=floor(l);return mix(bic(t,uv,k),bic(t,uv,k+1.),l-k);}
float lum(vec3 c){return dot(c,vec3(.2126,.7152,.0722));}
vec3 sat(vec3 c,float s){return max(mix(vec3(lum(c)),c,s),0.);}
vec3 melt(sampler2D t,vec2 q,float sd,vec2 fl,float lv){
 float w=smoothstep(-.30,1.15,sd)*focus+(1.-focus);
 vec2 uv=(q+fl*(w*w*.95+bell*.55))*.5+.5;
 float l=max(mix(6.3,smoothstep(-.16,.55,sd)*6.1,focus),bell*6.);float k=clamp(l/.6,0.,1.);l=max(l+lv,0.);
 if(k<=0.)return texture(t,uv,-.4).rgb;
 vec3 s=soft(t,uv,l);return k<1.?mix(texture(t,uv,-.4).rgb,s,k):s;}
float box(vec2 p,float h,float r){vec2 q=abs(p)-h+r;return length(max(q,0.))+min(max(q.x,q.y),0.)-r;}
vec3 art(vec2 uv,float l){vec3 x=textureLod(a,uv,max(l+la,0.)).rgb;return mixv<=0.?x:mix(x,textureLod(b,uv,max(l+lb,0.)).rgb,smoothstep(0.,1.,mixv));}
vec3 thing(vec3 c,vec2 q,vec3 kv){float h=obj.z,e=.35+.5/D,al=obj.w*disc.x;
 if(al>.002){float rd=length(q);c*=1.-.5*al*exp(-max(length(q-vec2(0,h*.10))-h,0.)/(h*.13+6.))*step(h,rd);float m=smoothstep(e,-e,rd-h);
  if(m>0.){float an=atan(q.y,q.x),gv=.5+.5*sin(rd*min(2.1,D)),tr=smoothstep(.4,.6,ns(vec2(rd*16./h,3.)));vec3 v=vec3(.018+.020*gv*tr);
   float sp=pow(abs(cos(an-.9)),26.)+.6*pow(abs(cos(an+1.1)),40.);v+=sp*(.20+.14*gv)*mix(vec3(1),key*1.8+.25,.6);
   float lr=h*.6,cs=cos(disc.y),sn=sin(disc.y);vec3 k=art(mat2(cs,-sn,sn,cs)*q/lr*.5+.5,9.6-log2(2.*lr*D));
   v=mix(v,k*(.92+.14*sp),smoothstep(e,-e,rd-lr));v=mix(v,vec3(.015),smoothstep(e,-e,rd-h*.035));v+=.25*smoothstep(1.6,.3,abs(rd-h+1.));c=mix(c,v,m*al);}}
 al=obj.w*(1.-disc.x);
 if(al>.002){float r=max(8.,min(h*.11,22.)),d=box(q,h,r);c*=1.-.55*al*exp(-max(box(q-vec2(0,h*.07),h,r),0.)/(h*.13+6.))*step(0.,d);float m=smoothstep(e,-e,d);
  if(m>0.){vec3 k=art(q/h*.5+.5,9.6-log2(2.*h*D));k+=smoothstep(-1.5,-.4,d)*(.10+.30*max(-q.y/h,0.));c=mix(c,k,m*al);}}
 return c;}
void main(){vec2 p=vec2(gl_FragCoord.x,R.y-gl_FragCoord.y)/D;
 vec2 q=(p-A.xy)/A.z;vec2 o=abs(q)-1.;float sd=length(max(o,0.))+min(max(o.x,o.y),0.);
 vec2 s=q*.62;float t=T*.10;vec2 f1=vec2(ns(s*1.5+vec2(t,3.)),ns(s*1.5+vec2(7.,-t)))-.5;vec2 f=vec2(ns(s*1.9+f1*2.4+t*.7),ns(s*1.9+f1*2.4+vec2(5.2,1.3)-t*.6))-.5;f*=1.5+.35*en;
 vec3 c;if(mixv<=0.)c=melt(a,q,sd,f,la);else if(mixv>=1.)c=melt(b,q,sd,f,lb);
 else{float n=ns(q*2.3+f*2.)*.55+.45*(1.-length(q)*.5);c=mix(melt(a,q,sd,f,la),melt(b,q,sd,f,lb),smoothstep(0.,1.,clamp(mixv*1.9-.9*(1.-n),0.,1.)));}
 float far=mix(1.,smoothstep(-.05,1.1,sd),focus);
 vec3 dp=c*pow(lum(c)+.02,.42)*(1.12+.16*en);vec3 kv=max(mix(vec3(lum(key)),key,1.75),.004);dp=mix(sat(dp,1.14),min(kv/max(lum(kv),.02),vec3(5.))*lum(dp),.24*far);c=mix(c,dp,far);
 c*=mix(1.,exp(-.52*max(sd,0.)),focus);
 float yy=p.y/W.y;c*=mix(1.,.62+.25*(1.-yy),1.-focus);
 // Words stay readable: under them the picture dims its own light to a ceiling, whatever the cover.
 // (White on .40 is 5.8:1, and darker still towards the buttons.)
 float qz=smoothstep(quiet.x,quiet.y,yy)*quiet.z;float L=lum(c);float lim=mix(.40,.20,smoothstep(quiet.y,1.,yy));float k=mix(1.,lim*(1.-exp(-L/lim))/(L+.001),qz);
 c*=k;c=mix(c,min(kv/max(lum(kv),.02),vec3(4.))*lum(c),.45*(1.-k)); // (a dimmed white takes the cover's colour, not mud)
 float side=smoothstep(quiet.w,quiet.w+.22,p.x/W.x);L=lum(c);c*=mix(1.,.16*(1.-exp(-L/.16))/(L+.001),side);c=mix(c,sat(c,1.3),side);
 if(deep.x>0.)c=mix(c,min(kv/max(lum(kv),.02),vec3(5.))*deep.y*(.82+.5*(1.-yy)*(1.-.4*p.x/W.x))+c*.10,deep.x);
 if(obj.w>.002)c=thing(c,p-obj.xy,kv);
 O=vec4(c+(h1(gl_FragCoord.xy+fract(T)*61.)-.5)*.009,1);}`;

const LAYOUT_KEYS = ['ax', 'ay', 'as', 'focus', 'q0', 'q1', 'q2', 'q3', 'ox', 'oy', 'os', 'oa', 'disc', 'deep', 'tone'];
const IN_PX = new Set(['ax', 'ay', 'as', 'ox', 'oy', 'os']);
// (the looks' own: a layout names only what it uses)
const NO_LOOK = { oa: 0, disc: 0, deep: 0, tone: 0.1 };
const TURN = 3.49; // a record's 33 1/3 turns a minute, in radians a second

export function createStage(canvas, { level = () => 0, calm = false } = {}) {
  let gl, prog, loc, lost = false;
  const covers = { a: null, b: null }; // { tex, key, offset, color }
  const springs = {};
  let layout = null;
  let mix = 1, shown = null; // shown: { key, again } of the cover on screen
  let playing = false, active = true, destroyed = false;
  let turned = 0, time = 20, flow = 0, energy = 0, key = [0.16, 0.17, 0.2], keyTo = key;
  let last = 0, timer = 0, raf = 0;
  let pw = 0, ph = 0, scale = 1, resting = 0, soft = false;
  let pass = null, vao = null; // pass: one more drawing on top (the wall), on this same clock

  const init = () => {
    gl = canvas.getContext('webgl2', { antialias: false, alpha: false, depth: false, stencil: false });
    if (!gl) return false;
    prog = gl.createProgram();
    for (const [type, src] of [[gl.VERTEX_SHADER, VERT], [gl.FRAGMENT_SHADER, FRAG]]) {
      const s = gl.createShader(type);
      gl.shaderSource(s, src); gl.compileShader(s);
      gl.attachShader(prog, s);
    }
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      if (!gl.isContextLost()) console.error('Sonus: the light could not be built:', gl.getProgramInfoLog(prog));
      return false;
    }
    loc = {};
    for (const n of ['R', 'W', 'T', 'D', 'mixv', 'focus', 'en', 'bell', 'la', 'lb', 'A', 'key', 'quiet', 'obj', 'disc', 'deep', 'a', 'b']) loc[n] = gl.getUniformLocation(prog, n);
    vao = gl.createVertexArray();
    return true;
  };

  const texture = (source, size) => {
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.MIRRORED_REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.MIRRORED_REPEAT);
    return { tex, offset: Math.log2(size / 1024) };
  };
  const drop = (c) => { if (c?.tex && gl) gl.deleteTexture(c.tex); };

  const spring = (k, to, dt, speed) => {
    const s = springs[k];
    if (!s || calm || !dt) { springs[k] = { x: to, v: 0 }; return true; }
    s.v += (speed * speed * (to - s.x) - 2 * speed * 0.92 * s.v) * dt;
    s.x += s.v * dt;
    const unit = IN_PX.has(k) ? 0.2 : 0.001;
    if (Math.abs(to - s.x) < unit && Math.abs(s.v) < unit * 4) { s.x = to; s.v = 0; return true; }
    return false;
  };

  // Draws one frame `dt` seconds after the last; returns whether anything is still on its way.
  const draw = (dt) => {
    if (!layout || lost || !gl || !pw) return false;
    let settled = true;
    for (const k of LAYOUT_KEYS) if (!spring(k, layout[k] ?? NO_LOOK[k] ?? springs[k]?.x ?? 0, dt, IN_PX.has(k) ? 9 : 7)) settled = false;
    if (mix < 1) {
      mix = Math.min(1, mix + dt / (calm ? 0.35 : 1.15));
      if (mix >= 1) { drop(covers.a); covers.a = null; } else settled = false;
    }
    const want = playing && !calm ? 1 : 0;
    flow += (want - flow) * (1 - Math.exp(-dt * 3));
    if (!want && flow < 0.02) flow = 0;
    time += dt * flow;
    if (layout.disc) turned = (turned + dt * flow * TURN) % (2 * Math.PI);
    const heard = want ? level() : 0;
    energy += (heard - energy) * (1 - Math.exp(-dt * 9));
    if (!want && energy < 0.01) energy = 0;
    key = key.map((x, i) => { const d = keyTo[i] - x; return Math.abs(d) < 0.003 ? keyTo[i] : x + d * (1 - Math.exp(-dt * 4)); });
    if (key.some((x, i) => x !== keyTo[i])) settled = false;

    const s = (k) => springs[k].x;
    // (at any size: the wall's glass is made from a small copy)
    const base = (w, h) => {
      gl.viewport(0, 0, w, h);
      gl.bindVertexArray(vao);
      gl.useProgram(prog);
      gl.uniform2f(loc.R, w, h);
      gl.uniform2f(loc.W, pw / scale, ph / scale);
      gl.uniform1f(loc.D, scale * w / pw);
      gl.uniform1f(loc.T, time);
      gl.uniform1f(loc.mixv, covers.a && covers.b ? mix : covers.b ? 1 : 0);
      gl.uniform1f(loc.focus, s('focus'));
      gl.uniform1f(loc.en, energy);
      gl.uniform1f(loc.bell, calm || !covers.a ? 0 : s('focus') * Math.sin(Math.PI * mix) * 0.8);
      gl.uniform3f(loc.A, s('ax'), s('ay'), s('as') * (1 + 0.006 * energy));
      gl.uniform4f(loc.quiet, s('q0'), s('q1'), s('q2'), s('q3'));
      gl.uniform3f(loc.key, ...key);
      gl.uniform4f(loc.obj, s('ox'), s('oy'), s('os'), s('oa'));
      gl.uniform2f(loc.disc, s('disc'), turned);
      gl.uniform2f(loc.deep, s('deep'), s('tone'));
      gl.uniform1f(loc.la, (covers.a ?? covers.b)?.offset ?? 0);
      gl.uniform1f(loc.lb, covers.b?.offset ?? 0);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, (covers.a ?? covers.b)?.tex ?? null);
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, covers.b?.tex ?? null);
      gl.uniform1i(loc.a, 0); gl.uniform1i(loc.b, 1);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    };
    base(canvas.width, canvas.height);
    if (pass) {
      if (pass.draw({ gl, dt, pw, ph, base })) settled = false;
      canvas.dataset.covers = String(pass.held);
      if (pass.done) { pass = null; delete canvas.dataset.covers; }
    }
    canvas.dataset.frames = String(Number(canvas.dataset.frames || 0) + 1);
    canvas.dataset.energy = energy.toFixed(2);
    canvas.dataset.turned = turned.toFixed(2);
    return !settled;
  };

  const awake = () => active && !destroyed && !lost && !document.hidden;
  let moving = true, drawing = false, asked = false;
  const frame = () => {
    const now = performance.now(); // (not the frame's own stamp: on some machines its clock runs ahead)
    raf = 0;
    if (!awake()) { last = 0; return; }
    // (a timer can come back a little early: wait for the display frame that is really due)
    if (!moving && last && now - last < AMBIENT_MS - 2) { raf = requestAnimationFrame(frame); return; }
    const dt = last ? Math.min(0.05, (now - last) / 1000) : 1 / 60;
    last = now;
    drawing = true; asked = false;
    try { moving = draw(dt) || asked; } finally { drawing = false; }
    if (!moving && !soft && onlyLight()) { soft = true; fit(); }
    canvas.dataset.state = moving ? 'moving' : playing && !calm ? 'flowing' : flow > 0 || energy > 0 ? 'settling' : 'still';
    if (canvas.dataset.state === 'still') { last = 0; return; }
    const gap = (moving ? MOVING_MS : AMBIENT_MS) - 4; // (the rest is the wait for the next display frame)
    timer = setTimeout(() => { timer = 0; raf = requestAnimationFrame(frame); }, Math.max(0, gap - (performance.now() - now)));
  };
  // Something changed: draw again at once (or carry on, if it is already drawing).
  // Asked for from inside a drawing (the wall moves, so another cover is under the pointer), it only keeps
  // this loop going: a frame of its own there would be a second loop beside it, then a third, and so on.
  const wake = () => {
    if (drawing) { asked = true; return; }
    if (!awake() || raf) return;
    clearTimeout(timer); timer = 0;
    raf = requestAnimationFrame(frame);
  };

  const onlyLight = () => layout?.focus === 0 && !layout.oa && !pass;
  const fit = (dt = 0) => {
    const k = soft ? SOFT : 1;
    const w = active ? Math.ceil(pw * k) : 1, h = active ? Math.ceil(ph * k) : 1;
    if (canvas.width === w && canvas.height === h) return;
    canvas.width = w; canvas.height = h;
    if (awake()) draw(dt); // in the same frame: a resized canvas is empty until it is drawn
  };

  // (a cover or the wall is about to show again: all of its pixels, in the same frame)
  const sharpen = () => { if (soft && !onlyLight()) { soft = false; fit(1e-6); } }; // (no time at all would end every move on its way)

  const onVisible = () => { last = 0; wake(); };
  const onLost = (e) => { e.preventDefault(); lost = true; pass?.lost(); };
  const onRestored = () => {
    lost = !init();
    covers.a = null; covers.b = null; mix = 1;
    const now = shown;
    if (!lost && now) {
      now.again().then(({ source, size }) => {
        if (!destroyed && !lost && shown === now) { covers.b = { ...texture(source, size), key: now.key }; wake(); }
        source.close?.();
      }).catch(() => {});
    }
  };
  document.addEventListener('visibilitychange', onVisible);
  canvas.addEventListener('webglcontextlost', onLost);
  canvas.addEventListener('webglcontextrestored', onRestored);

  const ok = init();
  return {
    ok,
    // `source`: a square ImageBitmap or canvas. The same key again (the sharp cover after the
    // thumbnail) is swapped in place; another key melts from the one to the other.
    // `again` makes the picture once more, should the graphics card lose it: the picture itself is let
    // go as soon as the card has it (10 MB each).
    setCover({ key: id, source, size, color, again }) {
      shown = { key: id, again };
      if (color) keyTo = color;
      if (!gl || lost) { source.close?.(); return; }
      const next = { ...texture(source, size), key: id };
      source.close?.();
      if (covers.b?.key === id) { drop(covers.b); covers.b = next; }
      else if (covers.b) { drop(covers.a); covers.a = covers.b; covers.b = next; mix = 0; }
      else { covers.b = next; key = keyTo; }
      wake();
    },
    // (a layout of another `id` is another window shape: everything stands in its new place at once)
    setLayout(next) {
      if (layout && layout.id !== next.id) for (const k of LAYOUT_KEYS) delete springs[k];
      layout = next; sharpen(); wake();
    },
    resize(w, h, dpr) {
      scale = Math.min(dpr || 1, Math.sqrt(MAX_PIXELS / Math.max(1, w * h)));
      pw = Math.max(1, Math.round(w * scale)); ph = Math.max(1, Math.round(h * scale));
      fit();
      wake();
    },
    /** One more drawing after the picture (wall.js), or null. It says when it is done, and lets go by itself. */
    setPass(next) { if (pass && pass !== next) pass.destroy(); pass = next; next?.attach(wake); sharpen(); wake(); },
    /** The next picture starts as a square here (its middle and half its side) and grows into its place;
     *  `thing`: into the framed cover or the record of its look. */
    growFrom({ x, y, s: half }, thing = false) {
      if (calm) return;
      for (const [k, v] of thing ? [['ox', x], ['oy', y], ['os', half], ['oa', 1], ['disc', 0]] : [['ax', x], ['ay', y], ['as', half], ['focus', 1]]) springs[k] = { x: v, v: 0 };
      if (covers.a) { drop(covers.a); covers.a = null; }
      mix = 1;
      wake();
    },
    get cover() { return covers.b?.key ?? null; },
    setPlaying(on) { if (playing !== on) { playing = on; wake(); } },
    // Another window is the player now. A moment later (this one is off the screen by then) its
    // picture's memory is given back; it is drawn again in the same frame it is asked for.
    setActive(on) {
      if (active === on) return;
      active = on; last = 0;
      clearTimeout(resting);
      if (on) fit(); else resting = setTimeout(fit, 2000);
      wake();
    },
    destroy() {
      destroyed = true;
      clearTimeout(timer); clearTimeout(resting); cancelAnimationFrame(raf);
      document.removeEventListener('visibilitychange', onVisible);
      canvas.removeEventListener('webglcontextlost', onLost);
      canvas.removeEventListener('webglcontextrestored', onRestored);
      pass?.destroy(); pass = null;
      drop(covers.a); drop(covers.b);
    },
  };
}
