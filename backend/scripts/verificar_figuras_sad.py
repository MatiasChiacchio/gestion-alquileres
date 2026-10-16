# -*- coding: utf-8 -*-
"""Verifica que los PNG embebidos en RentaSimple_SAD.docx coincidan con los de disco.

Recorre documentacion/diagramas/*.png, calcula su MD5 y lo compara con los medios
word/media/image*.png extraidos del .docx. Sale con codigo 1 si falta algun hash.
"""
from __future__ import annotations

import hashlib
import sys
import zipfile
from pathlib import Path

RAIZ = Path(__file__).resolve().parents[2]
DIR = RAIZ / "documentacion" / "diagramas"
DOCX = RAIZ / "documentacion" / "RentaSimple_SAD.docx"


def md5(data: bytes) -> str:
    return hashlib.md5(data).hexdigest()


def main() -> int:
    pngs = {p.name: md5(p.read_bytes()) for p in sorted(DIR.glob("*.png"))}
    with zipfile.ZipFile(DOCX) as z:
        medios = {
            n: md5(z.read(n))
            for n in z.namelist()
            if n.startswith("word/media/") and n.lower().endswith(".png")
        }
    embebidos = set(medios.values())

    print(f"PNG en disco: {len(pngs)}")
    print(f"PNG embebidos en el .docx: {len(medios)}")
    print("-" * 72)
    faltan = []
    for nombre, h in pngs.items():
        presente = h in embebidos
        print(f"{'OK ' if presente else 'NO '} {nombre:<34} md5={h}")
        if not presente:
            faltan.append(nombre)
    print("-" * 72)
    if faltan:
        print("FALTAN en el .docx: " + ", ".join(faltan))
        return 1
    print("Todos los PNG de disco estan embebidos en el SAD.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
