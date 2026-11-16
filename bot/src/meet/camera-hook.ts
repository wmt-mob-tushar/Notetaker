// The bot's "camera": the WMT logo drawn on a canvas, served through getUserMedia.
// We deliberately do NOT launch Chrome with --use-fake-device-for-media-stream: that flag also
// replaces every audio OUTPUT with "Fake Audio Output" devices, Meet routes call audio to one of
// them, and Chrome then never decodes remote audio (inbound-rtp samples=0) — a silent recording.
// Without the flag Chrome sees the container's real PulseAudio devices; only the camera is ours.
export function cameraHook(logoDataUrl: string) {
  return `((logo) => {
  if (window.__wmtCam) return; window.__wmtCam = true;
  // Observe-only: remember peer connections and remote audio tracks so the health log can read
  // WebRTC stats (packets vs decoded samples). Nothing about the call is changed.
  // Like Attendee: every remote audio track is consumed by our own AudioContext the moment it arrives.
  // Chrome only decodes a remote WebRTC track that has a sink; in the bot Meet never attached one, so
  // packets arrived but samples stayed 0. We connect each track to the context's speakers (= PulseAudio
  // meet_sink, which ffmpeg records), so the call audio is decoded and recorded whether or not Meet plays it.
  let wmtCtx = null;
  const playTrack = (track) => {
    try {
      if (!wmtCtx) {
        wmtCtx = window.__wmtPlayCtx = new AudioContext({ latencyHint: "playback" });
        setInterval(() => { if (wmtCtx.state !== "running") wmtCtx.resume().catch(() => {}); }, 1000);
      }
      const src = wmtCtx.createMediaStreamSource(new MediaStream([track]));
      src.connect(wmtCtx.destination);
      wmtCtx.resume().catch(() => {});
      track.addEventListener("ended", () => { try { src.disconnect(); } catch {} });
      window.__wmtPlayed = (window.__wmtPlayed || 0) + 1;
    } catch (err) { window.__wmtPlayErr = String(err); }
  };
  if (!window.__wmtPCs && window.RTCPeerConnection) {
    const pcs = window.__wmtPCs = [], tracks = window.__wmtTracks = [];
    const OrigPC = window.RTCPeerConnection;
    const Tracked = function (...a) {
      const pc = new OrigPC(...a); pcs.push(pc);
      pc.addEventListener("track", (e) => { if (e.track && e.track.kind === "audio") { tracks.push(e.track); playTrack(e.track); } });
      return pc;
    };
    Tracked.prototype = OrigPC.prototype; Object.setPrototypeOf(Tracked, OrigPC);
    window.RTCPeerConnection = Tracked;
  }
  const md = navigator.mediaDevices;
  if (!md || !md.getUserMedia) return;
  const origGUM = md.getUserMedia.bind(md);
  const origEnum = md.enumerateDevices.bind(md);
  let base = null;
  function camTracks() {
    if (!base || base.getVideoTracks()[0].readyState !== "live") {
      const c = document.createElement("canvas"); c.width = 1280; c.height = 720;
      const g = c.getContext("2d");
      const img = new Image(); img.src = logo;
      const draw = () => {
        g.fillStyle = "#ffffff"; g.fillRect(0, 0, c.width, c.height);
        if (img.complete && img.naturalWidth) {
          const s = Math.min(760 / img.naturalWidth, 460 / img.naturalHeight);
          const w = img.naturalWidth * s, h = img.naturalHeight * s;
          g.drawImage(img, (c.width - w) / 2, (c.height - h) / 2, w, h);
        }
      };
      draw(); img.onload = draw;
      setInterval(draw, 250);   // keep frames flowing so Meet doesn't treat the camera as frozen
      base = c.captureStream(15);
    }
    return base.clone().getVideoTracks();
  }
  md.getUserMedia = async (cons = {}) => {
    const out = new MediaStream();
    if (cons.audio) {
      try { (await origGUM({ audio: cons.audio })).getAudioTracks().forEach((t) => out.addTrack(t)); }
      catch (e) { if (!cons.video) throw e; }
    }
    if (cons.video) camTracks().forEach((t) => out.addTrack(t));
    return out;
  };
  // Every audio output goes to the default sink (meet_sink, which ffmpeg records). A speaker choice saved
  // in the signed-in profile, or Meet picking another null sink, would otherwise send call audio elsewhere.
  for (const proto of [HTMLMediaElement.prototype, (window.AudioContext || {}).prototype].filter(Boolean)) {
    const orig = proto.setSinkId;
    if (orig) proto.setSinkId = function () { return orig.call(this, ""); };
  }
  md.enumerateDevices = async () => {
    const list = (await origEnum()).filter((d) => d.kind !== "audiooutput" || d.deviceId === "default");
    if (!list.some((d) => d.kind === "videoinput"))
      list.push({ deviceId: "wmt-notetaker-cam", groupId: "wmt-notetaker", kind: "videoinput", label: "WMT Notetaker",
        toJSON() { return { deviceId: this.deviceId, groupId: this.groupId, kind: this.kind, label: this.label }; } });
    return list;
  };
})(${JSON.stringify(logoDataUrl)});`;
}
