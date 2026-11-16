# WMT Notetaker meeting bot — one container per meeting.
# Real Google Chrome on an Xvfb display, PulseAudio virtual devices, ffmpeg recorder,
# xdotool for real (trusted) X11 input, x11vnc + noVNC for live view / account login.
FROM node:22-bookworm-slim

ENV DEBIAN_FRONTEND=noninteractive
RUN apt-get update && apt-get install -y --no-install-recommends \
      wget gnupg ca-certificates xvfb fluxbox pulseaudio pulseaudio-utils xdotool xclip \
      ffmpeg x11vnc x11-utils novnc websockify fonts-noto fonts-noto-color-emoji fonts-indic dbus-x11 procps \
  && wget -qO- https://dl.google.com/linux/linux_signing_key.pub | gpg --dearmor > /usr/share/keyrings/google.gpg \
  && echo "deb [arch=amd64 signed-by=/usr/share/keyrings/google.gpg] http://dl.google.com/linux/chrome/deb/ stable main" \
       > /etc/apt/sources.list.d/google-chrome.list \
  && apt-get update && apt-get install -y --no-install-recommends google-chrome-stable \
  && rm -rf /var/lib/apt/lists/*

# Run as uid 1000 so files written to the mounted meeting folder belong to the desktop user.
RUN userdel -r node 2>/dev/null || true; useradd -m -u 1000 -s /bin/bash bot
WORKDIR /app
COPY package.json ./
RUN npm install --omit=dev --no-audit --no-fund && npm cache clean --force
COPY assets ./assets
# Fake camera = WMT logo card; fake mic = silence (the bot never speaks).
RUN ffmpeg -loglevel error -loop 1 -i assets/logo-src.jpeg \
      -vf "scale=-1:300,pad=640:360:(ow-iw)/2:(oh-ih)/2:color=white,format=yuv420p" \
      -frames:v 15 -r 15 assets/logo.y4m \
 && ffmpeg -loglevel error -f lavfi -i anullsrc=r=48000:cl=mono -t 5 assets/silence.wav
COPY src ./src
COPY entrypoint.sh ./
RUN chmod +x entrypoint.sh && chown -R bot:bot /app
USER bot
ENV DISPLAY=:99 NODE_NO_WARNINGS=1
EXPOSE 6080
ENTRYPOINT ["/app/entrypoint.sh"]
