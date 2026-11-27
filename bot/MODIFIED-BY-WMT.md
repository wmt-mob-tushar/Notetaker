# Modifications (Elastic License 2.0 notice)

This copy of Attendee (Copyright (c) 2025 Attendee Labs, LLC, ELv2 — see LICENSE) has been modified
by WebMob Technologies for internal use with WMT Notetaker. Changes are marked with `WMT:` comments:

- bots/google_meet_bot_adapter/google_meet_chromedriver_payload.js — meeting area pinned to the full
  window; the bot's own (mirrored) self-view tile is un-mirrored.
- bots/google_meet_bot_adapter/google_meet_ui_methods.py — `GOOGLE_MEET_SKIP_CAPTIONS=true` skips
  turning on Meet captions (WMT now sets it to `false`, so live captions are on in the recording).
- bots/bot_controller/bot_controller.py — Google Meet is recorded as the whole window (top bar, tiles,
  captions, toolbar) instead of cropping to the video area; `RECORD_FULL_MEET_SCREEN=false` restores the crop.
- bots/bot_controller/bot_controller.py — "blocked by platform" ends the bot with a fatal error
  instead of restarting a Kubernetes pod when not running on Kubernetes.
- lab/ — local docker-compose stack (versitygw S3) and start/stop scripts.
- Removed upstream files WMT does not use: .github/, Makefile, dev.docker-compose.yaml, heroku.yml,
  Procfile, init_env.py, scalar.config.json, CONTRIBUTING.md, .pre-commit-config.yaml.
- deploy/ — server deployment for WMT (production settings, gunicorn, Caddy /api-only proxy, bootstrap of API key + webhook secret).
