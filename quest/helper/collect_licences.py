#!/usr/bin/env python3
"""
Copies the licence texts of what the packed Quest helper contains into one folder.
Used by the automatic Windows build (.github/workflows/esv-ci.yml) after PyInstaller has run.

    python quest/helper/collect_licences.py <output folder>

Written for E-LAB, 26 Dec 2026. GPL v3 or later.
"""
import importlib.metadata as metadata
import os
import shutil
import sys


def main():
    out = sys.argv[1] if len(sys.argv) > 1 else "licences"
    os.makedirs(out, exist_ok=True)
    here = os.path.dirname(os.path.abspath(__file__))
    found, missing = [], []

    def copy(src, name):
        shutil.copyfile(src, os.path.join(out, name))
        found.append(name)

    # Python itself
    for cand in (os.path.join(sys.base_prefix, "LICENSE.txt"), os.path.join(sys.base_prefix, "LICENSE")):
        if os.path.isfile(cand):
            copy(cand, "Python-LICENSE.txt")
            break
    else:
        missing.append("Python (see https://docs.python.org/3/license.html)")

    # Python packages that end up in the packed program
    for pkg in ("cryptography", "cffi", "pycparser", "pyinstaller"):
        try:
            dist = metadata.distribution(pkg)
        except metadata.PackageNotFoundError:
            if pkg in ("cryptography", "pyinstaller"):
                missing.append(pkg)
            continue
        n = 0
        for f in dist.files or []:
            base = os.path.basename(str(f)).lower()
            if base.startswith(("licen", "copying", "notice")) and ".dist-info" in str(f).replace("\\", "/"):
                src = str(dist.locate_file(f))
                if os.path.isfile(src):
                    copy(src, f"{pkg}-{os.path.basename(str(f))}.txt".replace(".txt.txt", ".txt"))
                    n += 1
        if n == 0:
            missing.append(f"{pkg} {dist.version} (no licence file in its metadata)")

    # three.js, used by the web page
    three = os.path.join(here, "..", "vendor", "three", "LICENSE")
    if os.path.isfile(three):
        copy(three, "three.js-LICENSE.txt")
    else:
        missing.append("three.js")

    with open(os.path.join(out, "README.txt"), "w", encoding="utf-8") as f:
        f.write("Licence texts of the software packed into the ESpheraVision Quest helper.\n"
                "See THIRD-PARTY.txt in the folder above for the list.\n\n")
        for name in found:
            f.write(f"  {name}\n")
        if missing:
            f.write("\nNot found on the build machine when this folder was made:\n")
            for name in missing:
                f.write(f"  {name}\n")
    print(f"{len(found)} licence files copied to {out}")
    for name in missing:
        print(f"  not found: {name}")
    return 1 if any(m.startswith("cryptography") for m in missing) else 0


if __name__ == "__main__":
    sys.exit(main())
