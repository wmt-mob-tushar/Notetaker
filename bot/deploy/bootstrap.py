# Idempotent bootstrap, run by up.sh inside attendee-app:
#   python manage.py shell -c "exec(open('/wmt/bootstrap.py').read())"
# Ensures the recordings bucket, an internal user/project, an API key and the webhook signing secret.
# Secrets go to deploy/secrets/ (mode 600) and are never printed.
import base64
import hashlib
import os

import boto3

from accounts.models import User
from bots.models import ApiKey, Project, WebhookSecret

OUT = "/run/wmt"
EMAIL = "notetaker@wmt.internal"


def write_secret(name, value):
    fd = os.open(os.path.join(OUT, name), os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w") as f:
        f.write(value)


bucket = os.environ["AWS_RECORDING_STORAGE_BUCKET_NAME"]
try:
    s3 = boto3.client("s3", endpoint_url=os.environ.get("AWS_ENDPOINT_URL"), region_name=os.environ.get("AWS_DEFAULT_REGION"))
    try:
        s3.head_bucket(Bucket=bucket)
        print(f"[bootstrap] bucket '{bucket}' OK")
    except Exception:
        s3.create_bucket(Bucket=bucket)
        print(f"[bootstrap] bucket '{bucket}' created")
except Exception as e:
    print(f"[bootstrap] ! could not check/create bucket '{bucket}': {type(e).__name__}. Create it in the storage dashboard (private).")

user = User.objects.filter(email=EMAIL).first()
if not user:
    user = User(email=EMAIL, is_active=True)
    user.set_unusable_password()
    user.save()
    print("[bootstrap] user created")
project = Project.objects.filter(organization=user.organization).order_by("id").first()
print(f"[bootstrap] project {project.object_id}")

key_path = os.path.join(OUT, "attendee_api_key")
existing = open(key_path).read().strip() if os.path.exists(key_path) else None
if existing and ApiKey.objects.filter(key_hash=hashlib.sha256(existing.encode()).hexdigest(), project=project, disabled_at__isnull=True).exists():
    print("[bootstrap] API key OK -> deploy/secrets/attendee_api_key")
else:
    _, plain = ApiKey.create(project=project, name="wmt-notetaker")
    write_secret("attendee_api_key", plain)
    print("[bootstrap] API key created -> deploy/secrets/attendee_api_key")

ws, _ = WebhookSecret.objects.get_or_create(project=project)
write_secret("webhook_secret", base64.b64encode(ws.get_secret()).decode())
print("[bootstrap] webhook signing secret -> deploy/secrets/webhook_secret (base64)")
