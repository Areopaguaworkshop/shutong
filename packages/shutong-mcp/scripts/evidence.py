"""Render a local, independently verified CiteIndex passage. Requires PyMuPDF for PDFs."""
import argparse
import base64
import hashlib
import html
import json
from pathlib import Path


def digest(data):
    return hashlib.sha256(json.dumps(data, ensure_ascii=False, separators=(",", ":"), sort_keys=True,
                                     allow_nan=False).encode()).hexdigest()


def render(manifest, source, trusted_root, occurrence):
    data = json.loads(manifest.read_text(encoding="utf-8"))
    header = data["header"]
    raw = source.read_bytes()
    if header["version"] != 1 or hashlib.sha256(raw).hexdigest() != header["source_sha256"]:
        raise ValueError("Wrong source version or unsupported schema")
    entry = next((e for e in data["entries"] if e["payload"]["id"] == occurrence), None)
    if not entry:
        raise ValueError("Unknown occurrence")
    p = entry["payload"]
    h = digest(["leaf", p])
    for side, other in entry["proof"]:
        if side not in ("left", "right"):
            raise ValueError("Invalid proof")
        h = digest(["node", h, other] if side == "right" else ["node", other, h])
    if digest(["evidence-v1", header, h]) != trusted_root:
        raise ValueError("Evidence does not match pinned root")
    text = html.escape(p["text"])
    occurrence = html.escape(occurrence, quote=True)
    if header["kind"] == "url_article":
        from html.parser import HTMLParser

        class Visible(HTMLParser):
            def handle_data(self, value):
                chunks.append(value)

        chunks = []
        Visible().feed(raw.decode("utf-8", "replace"))
        body = html.escape(" ".join(chunks))
        label = "Snapshot · unique text" if body.count(text) == 1 else "Snapshot · no unique match"
        view = "<article>" + (body.replace(text, "<mark>"+text+"</mark>") if body.count(text)==1 else body) + "</article>"
    else:
        import pymupdf as fitz
        index = p["locator"]["physical_page_index"]
        with fitz.open(stream=raw, filetype="pdf") as doc:
            if not 0 <= index < len(doc):
                raise ValueError("Page outside PDF")
            page = doc[index]
            scale = min(2, 1800 / max(page.rect.width, page.rect.height))
            pix = page.get_pixmap(matrix=fitz.Matrix(scale, scale), alpha=False)
            image = base64.b64encode(pix.tobytes("png")).decode()
            view = f'<svg viewBox="0 0 {pix.width} {pix.height}"><image width="100%" height="100%" href="data:image/png;base64,{image}"/>'
            label = f'PDF page {index+1} · {p["precision"]} · printed label ' + html.escape(str(p["locator"].get("printed_page_label", "unknown")))
            for span in p["spans"]:
                if not span["region"]:
                    continue
                unrotated = header["frame"] == "unrotated"
                frame = page.cropbox if unrotated else page.rect
                rect = fitz.Rect(*[n * dim / 1000000 for n, dim in zip(span["region"], [frame.width, frame.height]*2)])
                if unrotated:
                    rect = rect * page.rotation_matrix
                rect = rect * fitz.Matrix(scale, scale)
                view += f'<rect x="{rect.x0}" y="{rect.y0}" width="{rect.width}" height="{rect.height}" fill="#ffbf0044" stroke="#b46e00"/>'
            view += "</svg>"
    return f"""<!doctype html><meta charset="utf-8"><title>Shutong · Source evidence</title>
    <style>body{{background:#f6f3eb;color:#193837;font:18px/1.6 Georgia;margin:4vw}}
    main{{display:grid;grid-template-columns:3fr 2fr;gap:3vw}}svg,article{{width:100%;background:white}}
    aside,article{{overflow-wrap:anywhere;white-space:pre-wrap}}small{{font:13px monospace}}
    @media(max-width:760px){{main{{display:block}}}}</style>
    <h2>{label}</h2><main>{view}<aside id="{occurrence}">{text}<hr><small>Verified against pinned root
    {html.escape(trusted_root)}</small><p><a href="#{occurrence}">Link to this passage</a></p></aside></main>"""


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("manifest", type=Path)
    parser.add_argument("source", type=Path)
    parser.add_argument("root")
    parser.add_argument("occurrence")
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    page_html = render(args.manifest, args.source, args.root, args.occurrence)
    with args.output.open("x", encoding="utf-8") as stream:
        stream.write(page_html)
