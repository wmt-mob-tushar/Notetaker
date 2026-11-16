#!/bin/bash
# Boot the virtual desktop + audio, then hand over to the bot (join) or plain Chrome (login).
set -e
W=${SCREEN_W:-1920}; H=${SCREEN_H:-1080}
rm -f /tmp/.X99-lock
Xvfb :99 -screen 0 ${W}x${H}x24 -ac -nolisten tcp +extension RANDR &
for i in $(seq 1 50); do xdpyinfo -display :99 >/dev/null 2>&1 && break; sleep 0.1; done
fluxbox >/dev/null 2>&1 &

# PulseAudio: Chrome plays meeting audio into meet_sink (we record its monitor);
# the default microphone is the monitor of a silent sink.
pulseaudio -D --exit-idle-time=-1 --log-level=error
for i in $(seq 1 30); do pactl info >/dev/null 2>&1 && break; sleep 0.2; done
pactl load-module module-null-sink sink_name=meet_sink sink_properties=device.description=MeetAudio >/dev/null
pactl load-module module-null-sink sink_name=mic_sink sink_properties=device.description=SilentMic >/dev/null
pactl set-default-sink meet_sink
# Chrome hides ".monitor" sources from the mic list, so Meet said "Microphone not found". Give it a real
# (silent) source built on the monitor.
pactl load-module module-remap-source master=mic_sink.monitor source_name=virtual_mic source_properties=device.description=WMT_Notetaker_Mic >/dev/null
pactl set-default-source virtual_mic

# Live view (noVNC on :6080) — used for bot-account login and the dashboard's live thumbnail.
x11vnc -display :99 -forever -shared -nopw -quiet -localhost -rfbport 5900 >/dev/null 2>&1 &
websockify --web /usr/share/novnc 6080 localhost:5900 >/dev/null 2>&1 &

# Chrome refuses to start if a lock from another container hostname is left in the profile.
rm -f /profile/SingletonLock /profile/SingletonSocket /profile/SingletonCookie 2>/dev/null || true

MODE=$(node -e 'try{console.log(JSON.parse(process.env.BOT_CONFIG||"{}").mode||"join")}catch{console.log("join")}')
if [ "$MODE" = "login" ]; then
  # Plain Chrome without automation flags, so Google allows signing in.
  exec google-chrome --user-data-dir=/profile --no-first-run --no-default-browser-check \
       --window-position=0,0 --window-size=${W},${H} --start-maximized --no-sandbox \
       https://accounts.google.com/ServiceLogin?continue=https://meet.google.com/
fi
if [ "$MODE" = "speaker" ]; then exec node --experimental-strip-types src/speaker.ts; fi
exec node --experimental-strip-types src/index.ts
