"""Writes the current date and time as the site version shown in the footer.

Usage: python3 -I stamp_version.py   (the deploy workflow runs this on every push to main)
"""
import datetime
import os

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "site", "version.js")


def main():
    version = datetime.datetime.now().strftime("%Y.%m.%d.%H.%M")
    with open(OUT, "w", encoding="utf-8") as f:
        f.write(f'document.getElementById("site-version").textContent = "Version {version}";\n')
    print(f"version.js: {version}")


if __name__ == "__main__":
    main()
