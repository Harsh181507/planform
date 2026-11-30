"""Turn untrusted files into pixels. Runs only inside the task child process."""

import warnings
from dataclasses import dataclass, field

import numpy as np
from PIL import Image, ImageOps, UnidentifiedImageError

from ..contract import TaskError

MAX_PIXELS = 80_000_000
PDF_LONG_SIDE = 3000
DXF_LONG_SIDE = 2400
MAX_PRIMITIVES = 200_000

Image.MAX_IMAGE_PIXELS = MAX_PIXELS
# $INSUNITS codes that occur in building drawings.
UNIT_SYMBOLS = {1: "in", 2: "ft", 4: "mm", 5: "cm", 6: "m"}
PIL_FORMATS = {"image/png": "PNG", "image/jpeg": "JPEG", "image/webp": "WEBP"}

DAMAGED = "The file is damaged or incomplete. Export it again and upload the new copy."


@dataclass
class Decoded:
    kind: str
    rgb: np.ndarray | None
    width_px: int | None = None
    height_px: int | None = None
    page_count: int | None = None
    dxf: dict | None = None
    warnings: list[dict] = field(default_factory=list)

    def warn(self, code: str, message: str) -> None:
        self.warnings.append({"code": code, "message": message})


def decode(path: str, mime: str) -> Decoded:
    if mime in PIL_FORMATS:
        return decode_raster(path, PIL_FORMATS[mime])
    if mime == "application/pdf":
        return decode_pdf(path)
    if mime == "image/vnd.dxf":
        return decode_dxf(path)
    raise TaskError("UNSUPPORTED", "This file type cannot be read.")


def _flatten(img: Image.Image) -> Image.Image:
    """Transparent areas become white, which is what they look like on paper."""
    if img.mode in ("RGBA", "LA", "PA") or "transparency" in img.info:
        rgba = img.convert("RGBA")
        base = Image.new("RGBA", rgba.size, "white")
        return Image.alpha_composite(base, rgba).convert("RGB")
    if img.mode.startswith("I"):  # 16-bit greyscale; a plain convert() would clip it to white
        a = np.asarray(img, dtype=np.float32)
        return Image.fromarray(np.clip(a / 257.0, 0, 255).astype(np.uint8)).convert("RGB")
    return img.convert("RGB")


def decode_raster(path: str, fmt: str) -> Decoded:
    with warnings.catch_warnings():
        # Pillow only warns between one and two times the limit.
        warnings.simplefilter("error", Image.DecompressionBombWarning)
        try:
            with Image.open(path, formats=[fmt]) as img:
                img.load()
                img = _flatten(ImageOps.exif_transpose(img))
        except (Image.DecompressionBombError, Image.DecompressionBombWarning) as e:
            raise TaskError("TOO_MANY_PIXELS", f"The image is larger than {MAX_PIXELS // 1_000_000} megapixels. Scale it down.") from e
        except (UnidentifiedImageError, OSError, ValueError, SyntaxError) as e:
            raise TaskError("UNREADABLE", DAMAGED) from e
    w, h = img.size
    return Decoded("raster", np.asarray(img), w, h)


def decode_pdf(path: str) -> Decoded:
    import pypdfium2 as pdfium

    try:
        doc = pdfium.PdfDocument(path)
    except pdfium.PdfiumError as e:
        if "password" in str(e).lower():
            raise TaskError("PDF_LOCKED", "The PDF is password protected. Upload an unlocked copy.") from e
        raise TaskError("UNREADABLE", DAMAGED) from e
    try:
        pages = len(doc)
        if pages == 0:
            raise TaskError("UNREADABLE", "The PDF has no pages.")
        page = doc[0]
        w, h = page.get_size()
        if not (0 < w and 0 < h and max(w, h) / min(w, h) < 100):
            raise TaskError("UNREADABLE", "The first page of the PDF has no usable size.")
        rgb = page.render(scale=PDF_LONG_SIDE / max(w, h), fill_color=(255, 255, 255, 255)).to_pil().convert("RGB")
    except pdfium.PdfiumError as e:
        raise TaskError("UNREADABLE", DAMAGED) from e
    finally:
        doc.close()
    out = Decoded("pdf", np.asarray(rgb), rgb.width, rgb.height, pages)
    if pages > 1:
        out.warn("MULTI_PAGE", f"The PDF has {pages} pages. Only the first is used.")
    return out


def read_dxf_lines(path: str):
    """Model-space linework as (points, layer) pairs, with blocks resolved. Returns (document, lines, truncated)."""
    import ezdxf
    from ezdxf import disassemble, recover

    try:
        doc, _audit = recover.readfile(path)
    except (OSError, ezdxf.DXFError) as e:
        raise TaskError("UNREADABLE", DAMAGED) from e
    lines: list[tuple[np.ndarray, str]] = []
    truncated = False
    try:
        for i, prim in enumerate(disassemble.to_primitives(disassemble.recursive_decompose(doc.modelspace()))):
            if i >= MAX_PRIMITIVES:
                truncated = True
                break
            # Text and hatch fills say nothing that the linework does not.
            if prim.entity.dxftype() in ("TEXT", "MTEXT", "ATTRIB", "ATTDEF", "HATCH", "MPOLYGON"):
                continue
            pts = np.array([(v.x, v.y) for v in prim.vertices()], dtype=np.float64)
            if len(pts) >= 2 and np.isfinite(pts).all():
                lines.append((pts, prim.entity.dxf.get("layer", "0")))
    except (ezdxf.DXFError, ValueError, ArithmeticError) as e:
        raise TaskError("UNREADABLE", DAMAGED) from e
    if not lines:
        raise TaskError("EMPTY_DRAWING", "The DXF has no linework in model space.")
    if float(np.ptp(np.concatenate([p for p, _ in lines]), axis=0).max()) <= 0:
        raise TaskError("EMPTY_DRAWING", "The DXF linework has no extent.")
    return doc, lines, truncated


def decode_dxf(path: str) -> Decoded:
    import cv2
    from ezdxf import units

    doc, layered, skipped = read_dxf_lines(path)
    counts: dict[str, int] = {}
    for e in doc.modelspace():
        counts[e.dxftype()] = counts.get(e.dxftype(), 0) + 1
    lines = [p for p, _ in layered]
    allpts = np.concatenate(lines)
    lo, hi = allpts.min(axis=0), allpts.max(axis=0)
    span = hi - lo
    size = float(span.max())
    pad = 40
    scale = (DXF_LONG_SIDE - 2 * pad) / size
    wh = np.ceil(span * scale).astype(int) + 2 * pad
    canvas = np.full((int(wh[1]), int(wh[0]), 3), 255, np.uint8)
    for pts in lines:
        px = (pts - lo) * scale + pad
        px[:, 1] = canvas.shape[0] - px[:, 1]  # DXF Y points up
        cv2.polylines(canvas, [np.round(px * 8).astype(np.int32)], False, (20, 20, 20), 5, cv2.LINE_AA, 3)

    unit = None if doc.units == 0 else UNIT_SYMBOLS.get(doc.units) or units.unit_name(doc.units).lower()
    out = Decoded("dxf", canvas, dxf={
        "units": unit, "entityCounts": dict(sorted(counts.items(), key=lambda kv: -kv[1])[:40]),
        "layerCount": len(doc.layers), "extents": {"width": float(span[0]), "height": float(span[1])},
    })
    if unit is None:
        out.warn("UNITLESS", "The drawing does not declare its units. You will need to give one known measurement.")
    if skipped:
        out.warn("TRUNCATED", "The drawing is very large. The preview and extents cover only part of it.")
    return out
