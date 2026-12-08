import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
# Lambda puts the functions/ folder on the import path; do the same here.
sys.path.insert(0, str(ROOT / "functions"))
sys.path.insert(0, str(ROOT))
