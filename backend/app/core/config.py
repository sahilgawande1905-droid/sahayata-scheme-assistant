import os
from pathlib import Path

from dotenv import load_dotenv

BACKEND_DIR = Path(__file__).resolve().parents[2]
ENV_PATH = BACKEND_DIR / ".env"
load_dotenv(dotenv_path=ENV_PATH)

PROJECT_ROOT = Path(__file__).resolve().parents[3]
DEFAULT_DB_PATH = PROJECT_ROOT / "data" / "gw2.db"
DB_PATH = Path(os.getenv("GW2_DB_PATH", str(DEFAULT_DB_PATH)))
GEMINI_MODEL = os.getenv("GEMINI_MODEL", "google:gemini-3.5-flash-lite")

MANDATORY_DISCLAIMER = "Guidance only - not a guarantee of official approval."
