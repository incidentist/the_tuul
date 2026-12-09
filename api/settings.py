"""
FastAPI application settings.
"""

import os
import tempfile
import tomllib
from pathlib import Path

# Build paths inside the project like this: BASE_DIR / 'subdir'.
BASE_DIR = Path(__file__).resolve().parent


def _app_version() -> str:
    try:
        with open(BASE_DIR.parent / "pyproject.toml", "rb") as f:
            return tomllib.load(f)["project"]["version"]
    except (OSError, KeyError, tomllib.TOMLDecodeError):
        return "unknown"


APP_VERSION = _app_version()

# SECURITY WARNING: don't run with debug turned on in production!
DEBUG = os.getenv("DEBUG", "True") != "False"

# The name shown in the page title and header.
APP_NAME = os.getenv("APP_NAME", "Le Toul")

# Where the app's source code lives, linked from the menu and given to LRCLIB.
SOURCE_URL = os.getenv("SOURCE_URL", "https://github.com/vctls/le_toul")

# Serve a service worker that removes itself and its caches, in place of the app's.
# This is the way back from a broken worker,
# since browsers keep running one until it's replaced.
SERVICE_WORKER_KILL_SWITCH = os.getenv("SERVICE_WORKER_KILL_SWITCH", "False") == "True"

# Google Cloud Storage bucket for caching separated tracks
SEPARATED_TRACKS_BUCKET = os.getenv("SEPARATED_TRACKS_BUCKET", "")

# YouTube proxy settings
YOUTUBE_PROXY = os.getenv("YOUTUBE_PROXY", "")

# Valid values are 'console' or 'gcp'
LOGGING_FORMAT = os.getenv("LOGGING_FORMAT", "console")

# Static files configuration
STATIC_DIR = BASE_DIR / "assets"


# Templates directory
TEMPLATES_DIR = BASE_DIR / "templates"

# CORS settings
CORS_ALLOW_ALL_ORIGINS = True

# Server settings
HOST = "0.0.0.0"
PORT = int(os.getenv("PORT", "8000"))

# The port separator_server.py listens on when run directly.
SEPARATOR_PORT = int(os.getenv("SEPARATOR_PORT", "8001"))

# Credentials the separator server's /tasks routes require, sent as the
# Modal-Key and Modal-Secret headers. Both empty lets every request through.
SEPARATOR_SERVER_KEY = os.getenv("SEPARATOR_SERVER_KEY", "")
SEPARATOR_SERVER_SECRET = os.getenv("SEPARATOR_SERVER_SECRET", "")

# The host the remote backend sends songs to, which speaks the /tasks protocol,
# and the credentials it sends as the Modal-Key and Modal-Secret headers.
SEPARATION_REMOTE_URL = os.getenv("SEPARATION_REMOTE_URL", "")
SEPARATION_REMOTE_KEY = os.getenv("SEPARATION_REMOTE_KEY", "")
SEPARATION_REMOTE_SECRET = os.getenv("SEPARATION_REMOTE_SECRET", "")

# The largest song /separate_track accepts, in megabytes. The upload is held in
# memory, so this bounds what one request can take.
MAX_UPLOAD_MB = int(os.getenv("MAX_UPLOAD_MB", "200"))
MAX_UPLOAD_BYTES = MAX_UPLOAD_MB * 1_000_000

# How many separations one client can start per hour and per day, 0 for no limit.
# A song already separated or already running does not count.
SEPARATIONS_PER_HOUR = int(os.getenv("SEPARATIONS_PER_HOUR", "10"))
SEPARATIONS_PER_DAY = int(os.getenv("SEPARATIONS_PER_DAY", "30"))

# The same for syncs. They cost a fraction of a separation, and one song can take several
# when stretches are re-synced one at a time.
SYNCS_PER_HOUR = int(os.getenv("SYNCS_PER_HOUR", "30"))
SYNCS_PER_DAY = int(os.getenv("SYNCS_PER_DAY", "100"))

# The lyrics provider that fills empty lyrics: lrclib, or empty to turn the lookup off.
LYRICS_PROVIDER = os.getenv("LYRICS_PROVIDER", "").strip()

# How many lyrics lookups one client can make per hour, 0 for no limit.
LYRICS_LOOKUPS_PER_HOUR = int(os.getenv("LYRICS_LOOKUPS_PER_HOUR", "60"))

# LRCLIB's API base, which a self-hosted mirror can replace.
LRCLIB_URL = os.getenv("LRCLIB_URL", "https://lrclib.net/api")

# The request header that holds the client's address, set by a proxy in front of
# the app, such as X-Real-IP on Railway. Empty uses the connection's address.
# Only a proxy that overwrites the header makes it trustworthy.
CLIENT_IP_HEADER = os.getenv("CLIENT_IP_HEADER", "")

# The model preselected for a visitor who has not picked one. One of AVAILABLE_MODELS
# in karaoke/music_separation.py.
DEFAULT_SEPARATION_MODEL = (
    os.getenv("DEFAULT_SEPARATION_MODEL", "").strip()
    or "mel_band_roformer_karaoke_becruily.ckpt"
)

# Where separation runs. One of the names in karaoke/separation_backends.py.
SEPARATION_BACKEND = os.getenv("SEPARATION_BACKEND", "in_process")

# How many separations run at once in each worker process. The rest wait in
# line. Each one sizes its thread pools to the whole machine, so running more
# than one mostly slows them all down.
SEPARATION_CONCURRENCY = int(os.getenv("SEPARATION_CONCURRENCY", "1"))

# Where syncing runs. One of the names in karaoke/alignment_backends.py, or `none` to
# turn it off. Unset, it runs where separation does: on the remote host, or in this
# container when the aligner's dependencies are installed. It is off otherwise.
ALIGNMENT_BACKEND = os.getenv("ALIGNMENT_BACKEND", "").strip()

# How many remote syncs run at once in each worker process. The rest wait in line.
# A sync in this container waits in the separations' line instead, since both share
# its CPU and memory.
ALIGNMENT_CONCURRENCY = int(os.getenv("ALIGNMENT_CONCURRENCY", "1"))

# The aligner that syncs. One of the names in karaoke/aligners/__init__.py.
ALIGNMENT_MODEL = os.getenv("ALIGNMENT_MODEL", "").strip() or "mms_fa"

# Where separation and alignment models are downloaded to and loaded from.
MODELS_DIR = Path(os.getenv("MODELS_DIR") or BASE_DIR / "pretrained_models")

# Container the separated stems are written in, as an audio-separator output
# format. FLAC is lossless and roughly half the size of WAV, which is worth the
# encode wherever a result crosses a network. The frontend reads whatever it is
# handed, so this is the only place it is decided.
SEPARATION_OUTPUT_FORMAT = os.getenv("SEPARATION_OUTPUT_FORMAT", "wav").lower()

# Local separation job store, used when SEPARATED_TRACKS_BUCKET is unset. Jobs
# run in the background and the client polls for the result, so no request is
# held open for the length of a separation.
LOCAL_JOB_DIR = Path(
    os.getenv("LOCAL_JOB_DIR", Path(tempfile.gettempdir()) / "tuul_jobs")
)

# How long finished results are kept before being pruned. Each is about
# the size of two uncompressed WAVs. Set to 0 to keep them indefinitely.
LOCAL_JOB_RESULT_TTL_SECONDS = int(
    os.getenv("LOCAL_JOB_RESULT_TTL_SECONDS", str(7 * 24 * 60 * 60))
)

# A job still marked as processing after this long is assumed dead, its worker having been killed.
# Matches the default gunicorn timeout.
LOCAL_JOB_STALE_AFTER_SECONDS = int(os.getenv("LOCAL_JOB_STALE_AFTER_SECONDS", "7200"))
