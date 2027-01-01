// How loud the low notes are right now (0 to about 1), for the light to answer. It listens to a COPY
// of the sound (captureStream), so nothing it does can change or stop what is heard. When a copy
// isn't to be had the light simply flows without the beat.
export function createLevels(audio) {
  let ctx = null, analyser = null, source = null, bins = null, failed = false;
  const unwire = () => { try { source?.disconnect(); } catch { /* already gone */ } source?.mediaStream?.getTracks().forEach((t) => t.stop()); source = null; };
  const wire = () => {
    if (failed || audio.paused || document.hidden) return;
    try {
      if (!ctx) {
        ctx = new AudioContext({ latencyHint: 'playback' });
        analyser = ctx.createAnalyser();
        analyser.fftSize = 512;
        bins = new Uint8Array(analyser.frequencyBinCount);
      }
      // Another song is another set of tracks in the copy: take a new one each time.
      unwire();
      const stream = audio.captureStream();
      if (!stream.getAudioTracks().length) return;
      source = ctx.createMediaStreamSource(stream);
      source.connect(analyser);
      ctx.resume().catch(() => {});
    } catch { failed = true; }
  };
  const rest = () => { ctx?.suspend().catch(() => {}); };
  const onVisible = () => { if (document.hidden) rest(); else if (!audio.paused) wire(); };
  audio.addEventListener('playing', wire);
  audio.addEventListener('pause', rest);
  document.addEventListener('visibilitychange', onVisible);
  if (!audio.paused) wire();
  return {
    read() {
      if (!source || ctx.state !== 'running') return 0;
      analyser.getByteFrequencyData(bins);
      let sum = 0;
      for (let i = 1; i < 12; i++) sum += bins[i];
      return Math.pow(sum / 11 / 255, 1.6) * 1.5;
    },
    close() {
      audio.removeEventListener('playing', wire);
      audio.removeEventListener('pause', rest);
      document.removeEventListener('visibilitychange', onVisible);
      unwire();
      ctx?.close().catch(() => {});
    },
  };
}
