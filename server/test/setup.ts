// Runs before every test file: isolated data dir + fake Google config. Never touches ~/WMT-Notetaker.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomBytes } from "node:crypto";

process.env.WMT_DATA = fs.mkdtempSync(path.join(os.tmpdir(), "wmt-test-"));
process.env.TOKEN_ENCRYPTION_KEY = randomBytes(32).toString("base64");
process.env.GOOGLE_CLIENT_ID = "test-client.apps.googleusercontent.com";
process.env.GOOGLE_CLIENT_SECRET = "test-client-secret";
process.env.GOOGLE_REDIRECT_URI = "https://notes.test/api/google/callback";
process.env.GOOGLE_WEBHOOK_URL = "https://notes.test/api/google/webhook";
process.env.GOOGLE_WEBHOOK_SECRET = "test-webhook-secret";
delete process.env.ALLOWED_EMAIL_DOMAINS;
