// Injected before Meet loads. Gives the bot visibility into (and a fallback for) call audio:
//  - remembers every RTCPeerConnection and every remote audio track it receives
//  - remembers every AudioContext Meet creates, so a context Chrome left "suspended" can be resumed
//  - __wmtPlay(): plays every remote audio track through its own <audio> element → default output
//    (PulseAudio meet_sink, which ffmpeg records). Used only if remote audio arrives but the recording stays silent.
export const AUDIO_HOOK = `(() => {
  if (window.__wmtHooked) return; window.__wmtHooked = true;
  const pcs = window.__wmtPCs = [];
  const tracks = window.__wmtTracks = [];
  const ctxs = window.__wmtCtxs = [];
  const OrigPC = window.RTCPeerConnection;
  if (OrigPC) {
    const Hooked = function (...a) {
      const pc = new OrigPC(...a);
      pcs.push(pc);
      pc.addEventListener("track", (e) => { if (e.track && e.track.kind === "audio") { tracks.push(e.track); window.__wmtAttach && window.__wmtAttach(e.track); } });
      return pc;
    };
    Hooked.prototype = OrigPC.prototype;
    Object.setPrototypeOf(Hooked, OrigPC);
    window.RTCPeerConnection = Hooked;
  }
  for (const name of ["AudioContext", "webkitAudioContext"]) {
    const Orig = window[name];
    if (!Orig) continue;
    const H = function (...a) {
      // Meet can pick its speaker at construction ({sinkId}); the bot must always play to the default
      // output (meet_sink, which ffmpeg records), so drop that option.
      if (a[0] && typeof a[0] === "object" && "sinkId" in a[0]) { window.__wmtSinkOpt = JSON.stringify(a[0].sinkId); a[0] = { ...a[0] }; delete a[0].sinkId; }
      const c = new Orig(...a); ctxs.push(c); return c;
    };
    H.prototype = Orig.prototype;
    Object.setPrototypeOf(H, Orig);
    window[name] = H;
  }
  // Tap whatever Meet sends to a context's speakers: an analyser (for diagnostics) and a stream we
  // can play to the default output ourselves if Meet's own playback never reaches the recorder.
  const origConnect = AudioNode.prototype.connect;
  AudioNode.prototype.connect = function (dst, ...rest) {
    const r = origConnect.call(this, dst, ...rest);
    try {
      if (dst instanceof AudioDestinationNode) {
        const c = this.context;
        if (!c.__wmtTap) {
          c.__wmtTap = c.createAnalyser(); c.__wmtTap.fftSize = 2048;
          c.__wmtOut = c.createMediaStreamDestination();
          c.__wmtTapped = 0;
        }
        origConnect.call(this, c.__wmtTap);
        origConnect.call(this, c.__wmtOut);
        c.__wmtTapped++;
        if (window.__wmtCtxPlay) window.__wmtCtxPlay(c);
      }
    } catch (e) {}
    return r;
  };
  /** Peak (0..1) of what each context is sending to its speakers right now. */
  window.__wmtCtxLevels = () => ctxs.map((c, i) => {
    let peak = 0;
    if (c.__wmtTap) { const b = new Float32Array(c.__wmtTap.fftSize); c.__wmtTap.getFloatTimeDomainData(b); for (const v of b) peak = Math.max(peak, Math.abs(v)); }
    return "ctx" + i + "(" + c.state + " sr=" + c.sampleRate + " sink=" + JSON.stringify(c.sinkId ?? null) + " nodes->dest=" + (c.__wmtTapped || 0) + " peak=" + peak.toFixed(4) + ")";
  }).join(" ") + (window.__wmtSinkOpt ? " ctorSinkOpt=" + window.__wmtSinkOpt : "");
  // Chrome only decodes a remote WebRTC audio track when a media element plays it (feeding it to
  // WebAudio alone yields silence), so the fallback player uses one detached <audio> per track.
  window.__wmtPlay = () => {
    if (window.__wmtPlayer) return "already";
    const els = window.__wmtPlayer = [];
    const seen = new Set();
    window.__wmtAttach = (t) => {
      if (seen.has(t.id) || t.readyState === "ended") return;
      seen.add(t.id);
      const el = new Audio();
      el.autoplay = true;
      el.srcObject = new MediaStream([t]);
      el.play().catch(() => {});
      els.push(el);
    };
    tracks.forEach(window.__wmtAttach);
    // Also play Meet's own audio graph output (it may decode audio itself and render via WebAudio).
    const played = new Set();
    window.__wmtCtxPlay = (c) => {
      if (played.has(c) || !c.__wmtOut) return; played.add(c);
      const el = new Audio(); el.autoplay = true; el.srcObject = c.__wmtOut.stream; el.play().catch(() => {}); els.push(el);
    };
    ctxs.forEach(window.__wmtCtxPlay);
    return "on:" + seen.size + " ctx:" + played.size;
  };
})();`;
