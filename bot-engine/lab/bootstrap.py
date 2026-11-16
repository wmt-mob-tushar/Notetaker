# One-time, idempotent lab bootstrap. Run inside the app container:
#   python manage.py shell -c "exec(open('lab/bootstrap.py').read())"
# Creates the MinIO bucket, a lab user/org/project and an API key.
# The plain API key is written to lab/.api_key (mode 600) and never printed.
import hashlib
import os

import boto3
from botocore.exceptions import ClientError

from accounts.models import User
from bots.models import ApiKey, Project

KEY_FILE = "/attendee/lab/.api_key"
EMAIL = "lab@attendee.local"

# 1. bucket
bucket = os.environ["AWS_RECORDING_STORAGE_BUCKET_NAME"]
s3 = boto3.client("s3", endpoint_url=os.environ.get("AWS_ENDPOINT_URL"), region_name=os.environ.get("AWS_DEFAULT_REGION", "us-east-1"))
try:
    s3.head_bucket(Bucket=bucket)
    print(f"[bootstrap] bucket {bucket} exists")
except ClientError:
    s3.create_bucket(Bucket=bucket)
    print(f"[bootstrap] bucket {bucket} created")

# 2. user / org / project
user = User.objects.filter(email=EMAIL).first()
if not user:
    user = User(email=EMAIL, is_active=True)
    user.set_unusable_password()
    user.save()
    print("[bootstrap] lab user created")
project = Project.objects.filter(organization=user.organization).order_by("id").first()
print(f"[bootstrap] project {project.object_id}")

# 3. api key (reuse if the stored key still matches an enabled key)
existing = None
if os.path.exists(KEY_FILE):
    existing = open(KEY_FILE).read().strip()
valid = bool(existing) and ApiKey.objects.filter(key_hash=hashlib.sha256(existing.encode()).hexdigest(), project=project, disabled_at__isnull=True).exists()
if valid:
    print("[bootstrap] api key OK (lab/.api_key)")
else:
    _, plain = ApiKey.create(project=project, name="bot-engine")
    fd = os.open(KEY_FILE, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w") as f:
        f.write(plain)
    print("[bootstrap] api key created -> lab/.api_key")
