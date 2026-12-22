import os
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
# Lambda puts the functions/ folder on the import path; do the same here.
sys.path.insert(0, str(ROOT / "functions"))
sys.path.insert(0, str(ROOT))
# The layer that carries the address rules on Lambda.
os.environ["ADDRESS_FORMATS"] = str(ROOT.parent / "web" / "src" / "data" / "address" / "formats.json")
