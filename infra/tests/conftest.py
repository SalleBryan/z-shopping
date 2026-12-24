import os
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
# Lambda puts the functions/ folder on the import path; do the same here.
sys.path.insert(0, str(ROOT / "functions"))
sys.path.insert(0, str(ROOT))
# The layers that carry the site's rules on Lambda.
DATA = ROOT.parent / "web" / "src" / "data"
os.environ["ADDRESS_FORMATS"] = str(DATA / "address" / "formats.json")
os.environ["ADDRESS_REGIONS"] = str(DATA / "address" / "subdivisions.json")
os.environ["SHARED_RULES"] = str(DATA)
os.environ["SHOP_RULES"] = str(DATA.parent / "shops" / "z-shopping")
# boto3 wants a region even for a client that is never used.
os.environ.setdefault("AWS_DEFAULT_REGION", "eu-west-3")
