"""Minimal .xlsx reader (stdlib only): yields rows of the first sheet as lists of strings."""
import re
import sys
import zipfile
import xml.etree.ElementTree as ET

NS = {"m": "http://schemas.openxmlformats.org/spreadsheetml/2006/main"}


def col_index(ref):
    letters = re.match(r"[A-Z]+", ref).group(0)
    n = 0
    for ch in letters:
        n = n * 26 + ord(ch) - 64
    return n - 1


def rows(path, sheet="xl/worksheets/sheet1.xml"):
    z = zipfile.ZipFile(path)
    shared = []
    if "xl/sharedStrings.xml" in z.namelist():
        root = ET.fromstring(z.read("xl/sharedStrings.xml"))
        for si in root.findall("m:si", NS):
            shared.append("".join(t.text or "" for t in si.iter("{%s}t" % NS["m"])))
    root = ET.fromstring(z.read(sheet))
    for row in root.iter("{%s}row" % NS["m"]):
        out = []
        for c in row.findall("m:c", NS):
            i = col_index(c.get("r"))
            while len(out) <= i:
                out.append("")
            v = c.find("m:v", NS)
            if c.get("t") == "s" and v is not None:
                out[i] = shared[int(v.text)]
            elif c.get("t") == "inlineStr":
                out[i] = "".join(t.text or "" for t in c.iter("{%s}t" % NS["m"]))
            elif v is not None:
                out[i] = v.text
        yield out


if __name__ == "__main__":
    for i, r in enumerate(rows(sys.argv[1])):
        if i < 6:
            print(r)
    print("rows:", i + 1)
