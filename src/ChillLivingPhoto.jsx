import { useEffect, useRef } from 'react';
import { decodeImage } from './chillPreload.js';

// The shared engine that makes a scene's photo gently alive: a WebGL canvas draws the
// photo through a scene-specific fragment shader that nudges the texture lookup — but
// only where that scene's masks say so. What is generic lives here; what is specific to
// a scene is its `fx`:
//   fx.frag            the fragment shader (uPhoto is the photo; vUv the flipped uv)
//   fx.masks           [{ uniform, url }] extra textures — masks carry DATA, not colour
//   fx.create()        optional: per-mount state object handed back to update()
//   fx.update(t, set, state, live)   sets this frame's uniforms (set.f / set.v2 by name)
//                      and returns whatever values the scene's DOM overlays need
// `live` is `liveState` (e.g. { isPlaying }), read afresh every frame. `onFrame(values)`
// receives update()'s return value each frame — how a DOM overlay (the phone's screen,
// the laptop's) stays glued to what the shader moves.
//
// The plain <img> is ALWAYS rendered underneath, so, if WebGL is unavailable or its
// context is lost, the scene is simply the still photo (data-gl="fallback"). The
// canvas takes over from it at once when the first frame is drawn (data-live="true");
// data-frames counts drawn frames (every 10).
//
// `onReady` fires once the scene can be SHOWN without anything popping in: the first
// frame is drawn, or - with no WebGL - the still photo is decoded. ChillScene keeps
// the scene hidden until then and fades it in; that is also why there is no fade-in
// of the canvas over the photo here any more (it would show as "photo, then the
// animation starts").
//
// It moves while the music plays (`liveState.isPlaying`). Paused, it slows to a stop over
// about three seconds and then draws nothing (data-state="still"): one drawing of a full
// photo costs the same however little of it moves, about a quarter of an M3 Pro's GPU at 30
// a second. Something new to show (the window's size, another song's lyrics) is drawn once.
//
// Cost control: 30fps, a drawing buffer no bigger than the photo's own pixels or the window's
// device pixels (whichever is smaller, never below 0.45x), the low-power GPU where there
// is a choice, and no drawing at all while the page is hidden.
const FPS = 30;
const MIN_BUFFER_SCALE = 0.45;
const STOP_TAU_S = 0.6; // how it slows down and gets going again

const VERT = `
attribute vec2 aPos;
varying vec2 vUv;
void main() { vUv = aPos * 0.5 + 0.5; gl_Position = vec4(aPos, 0.0, 1.0); }`;

function compile(gl, type, src) {
  const sh = gl.createShader(type);
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh) || 'shader compile failed');
  return sh;
}

export default function ChillLivingPhoto({ photoUrl, fx, sceneW, sceneH, scale, liveState, onFrame, onReady }) {
  const canvasRef = useRef(null);
  const scaleRef = useRef(scale);
  scaleRef.current = scale;
  const liveRef = useRef(liveState);
  liveRef.current = liveState;
  const onFrameRef = useRef(onFrame);
  onFrameRef.current = onFrame;
  const onReadyRef = useRef(onReady);
  onReadyRef.current = onReady;
  const wakeRef = useRef(null);
  useEffect(() => { wakeRef.current?.(); }, [liveState?.isPlaying, liveState?.lyrics, scale]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;
    let cancelled = false;
    let rafId = 0;
    let timer = 0;
    let gl = null;
    // Without WebGL the scene IS the still photo: ready once that is decoded.
    const fail = () => {
      canvas.dataset.gl = 'fallback';
      canvas.dataset.live = 'false';
      decodeImage(photoUrl).then(() => { if (!cancelled) onReadyRef.current?.(); });
    };

    (async () => {
      try {
        const [photo, ...maskImages] = await Promise.all([decodeImage(photoUrl), ...fx.masks.map((m) => decodeImage(m.url))]);
        if (cancelled) return;
        gl = canvas.getContext('webgl', { alpha: false, antialias: false, powerPreference: 'low-power', preserveDrawingBuffer: false });
        if (!gl) { fail(); return; }
        if (gl.getParameter(gl.MAX_TEXTURE_SIZE) < Math.max(photo.naturalWidth, photo.naturalHeight)) { fail(); return; }

        const prog = gl.createProgram();
        gl.attachShader(prog, compile(gl, gl.VERTEX_SHADER, VERT));
        gl.attachShader(prog, compile(gl, gl.FRAGMENT_SHADER, fx.frag));
        gl.linkProgram(prog);
        if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog) || 'link failed');
        gl.useProgram(prog);

        const buf = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, buf);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
        const loc = gl.getAttribLocation(prog, 'aPos');
        gl.enableVertexAttribArray(loc);
        gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);

        const makeTexture = (unit, image, exactColors) => {
          const tex = gl.createTexture();
          gl.activeTexture(gl.TEXTURE0 + unit);
          gl.bindTexture(gl.TEXTURE_2D, tex);
          gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
          // Masks carry DATA, not colour: no colour-space conversion on them.
          gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, exactColors ? gl.NONE : gl.BROWSER_DEFAULT_WEBGL);
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        };
        makeTexture(0, photo, false);
        gl.uniform1i(gl.getUniformLocation(prog, 'uPhoto'), 0);
        maskImages.forEach((img, i) => {
          makeTexture(i + 1, img, true);
          gl.uniform1i(gl.getUniformLocation(prog, fx.masks[i].uniform), i + 1);
        });

        // Uniforms by name, looked up once.
        const locs = new Map();
        const uloc = (name) => { if (!locs.has(name)) locs.set(name, gl.getUniformLocation(prog, name)); return locs.get(name); };
        const set = { f: (name, v) => gl.uniform1f(uloc(name), v), v2: (name, x, y) => gl.uniform2f(uloc(name), x, y), v3: (name, x, y, z) => gl.uniform3f(uloc(name), x, y, z) };
        const uTime = uloc('uTime');
        const state = fx.create ? fx.create() : {};

        canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); cancelAnimationFrame(rafId); clearTimeout(timer); fail(); });

        let last = 0;
        let t = 0; // the scene's own time: it stands still while the scene does
        let speed = liveRef.current?.isPlaying ? 1 : 0;
        let frames = 0;
        const frame = (now) => {
          rafId = 0;
          if (document.hidden) { last = 0; return; } // (`wake` starts it again)
          const since = now - last;
          if (since < 1000 / FPS - 2) { rafId = requestAnimationFrame(frame); return; }
          // A timer sets the pace: asking for every display frame keeps the whole window drawing at the
          // display's rate, 120 a second on a MacBook Pro, for a picture that changes 30 times.
          const live = liveRef.current || {};
          const dt = last ? Math.min(0.25, since / 1000) : 0;
          last = now;
          const goal = live.isPlaying ? 1 : 0;
          speed += (goal - speed) * (1 - Math.exp(-dt / STOP_TAU_S));
          if (Math.abs(goal - speed) < 0.01) speed = goal;
          t = (t + dt * speed) % 3600;
          // (the overlays hear of it from the second drawing on)
          const still = speed === 0 && goal === 0 && frames > 1;
          if (still) last = 0;
          else timer = setTimeout(() => { timer = 0; rafId = requestAnimationFrame(frame); }, 1000 / FPS - 6);
          // The drawing buffer follows the window: no more than the photo's own
          // pixels (more is pure waste) or the window's device pixels.
          const s = Math.min(1, Math.max(MIN_BUFFER_SCALE, scaleRef.current));
          const bw = Math.round(sceneW * s);
          const bh = Math.round(sceneH * s);
          if (canvas.width !== bw || canvas.height !== bh) { canvas.width = bw; canvas.height = bh; gl.viewport(0, 0, bw, bh); }
          gl.uniform1f(uTime, t);
          const values = fx.update(t, set, state, { ...live, speed }, dt);
          // DOM overlays follow what the shader moves (they are not in the shader).
          if (frames > 0) onFrameRef.current?.(values);
          gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
          frames += 1;
          if (frames === 1) { canvas.dataset.gl = 'ok'; canvas.dataset.live = 'true'; onReadyRef.current?.(); }
          if (still || frames % 10 === 0) canvas.dataset.frames = String(frames);
          canvas.dataset.state = still ? 'still' : 'moving';
        };
        const wake = () => { if (!document.hidden && !rafId && !timer && canvas.dataset.gl !== 'fallback') rafId = requestAnimationFrame(frame); };
        wakeRef.current = wake;
        document.addEventListener('visibilitychange', wake);
        rafId = requestAnimationFrame(frame);
      } catch {
        fail();
      }
    })();

    return () => {
      cancelled = true;
      cancelAnimationFrame(rafId);
      clearTimeout(timer);
      if (wakeRef.current) document.removeEventListener('visibilitychange', wakeRef.current);
      wakeRef.current = null;
      gl?.getExtension('WEBGL_lose_context')?.loseContext();
    };
  }, [photoUrl, fx, sceneW, sceneH]);

  return (
    <>
      <img className="chill-photo" src={photoUrl} alt="" draggable={false} />
      <canvas ref={canvasRef} className="chill-living" data-gl="pending" data-live="false" style={{ width: sceneW, height: sceneH }} />
    </>
  );
}
