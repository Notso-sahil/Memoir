"""Image Processing Worker: EXIF Extraction, WebP Thumbnailing & ThumbHash."""

import base64
import hashlib
import json
import logging
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import pillow_heif
import thumbhash
from PIL import ExifTags, Image, ImageOps

logger = logging.getLogger("memoir.media_processor")

# Enable native HEIC/HEIF decoding via libheif
pillow_heif.register_heif_opener()


def compute_sha256(file_path: Path) -> str:
    """Computes lowercase hex SHA-256 digest of a file in 1 MB chunks."""
    h = hashlib.sha256()
    with open(file_path, "rb") as f:
        while chunk := f.read(1048576):
            h.update(chunk)
    return h.hexdigest().lower()


def _convert_dms_to_decimal(dms: Any, ref: str) -> float | None:
    """Converts degrees/minutes/seconds rational tuples to signed decimal degrees."""
    try:
        deg = float(dms[0])
        minute = float(dms[1])
        sec = float(dms[2])
        decimal = deg + (minute / 60.0) + (sec / 3600.0)
        if ref in ("S", "W"):
            decimal = -decimal
        return round(decimal, 6)
    except (IndexError, TypeError, ValueError, ZeroDivisionError):
        return None


def extract_exif_metadata(image: Image.Image) -> tuple[str, float | None, float | None, str | None]:
    """Extracts captured_at, latitude, longitude, and serializable EXIF JSON."""
    captured_at = None
    latitude = None
    longitude = None
    exif_summary: dict[str, Any] = {}

    raw_exif = image.getexif()
    if raw_exif:
        for tag_id, value in raw_exif.items():
            tag_name = ExifTags.TAGS.get(tag_id, str(tag_id))
            if tag_name in ("Make", "Model", "Software", "DateTime"):
                exif_summary[tag_name] = str(value)

        # Check IFD (DateTimeOriginal)
        try:
            ifd = raw_exif.get_ifd(ExifTags.IFD.Exif)
            if ifd:
                dt_orig = ifd.get(ExifTags.Base.DateTimeOriginal) or ifd.get(ExifTags.Base.DateTimeDigitized)
                if dt_orig:
                    # Format: "YYYY:MM:DD HH:MM:SS"
                    dt_str = str(dt_orig).strip()
                    try:
                        parsed = datetime.strptime(dt_str, "%Y:%m:%d %H:%M:%S")
                        captured_at = parsed.replace(tzinfo=UTC).isoformat()
                    except ValueError:
                        captured_at = None
        except (ValueError, KeyError, TypeError, IndexError) as exc:
            logger.debug("Could not parse Exif IFD: %s", exc)

        # Check GPS IFD
        try:
            gps_ifd = raw_exif.get_ifd(ExifTags.IFD.GPSInfo)
            if gps_ifd:
                lat_dms = gps_ifd.get(ExifTags.GPS.GPSLatitude)
                lat_ref = gps_ifd.get(ExifTags.GPS.GPSLatitudeRef, "N")
                lon_dms = gps_ifd.get(ExifTags.GPS.GPSLongitude)
                lon_ref = gps_ifd.get(ExifTags.GPS.GPSLongitudeRef, "E")

                if lat_dms and lat_ref:
                    latitude = _convert_dms_to_decimal(lat_dms, lat_ref)
                if lon_dms and lon_ref:
                    longitude = _convert_dms_to_decimal(lon_dms, lon_ref)
        except (ValueError, KeyError, TypeError, IndexError) as exc:
            logger.debug("Could not parse GPS IFD: %s", exc)

    if not captured_at:
        captured_at = datetime.now(UTC).isoformat()

    exif_json = json.dumps(exif_summary) if exif_summary else None
    return captured_at, latitude, longitude, exif_json


def generate_thumbhash(image: Image.Image) -> str:
    """Generates a 28-32 byte Base64 ThumbHash placeholder."""
    # ThumbHash recommends downscaled image <= 100x100
    thumb = image.copy()
    thumb.thumbnail((100, 100), Image.Resampling.BILINEAR)
    thumb_rgba = thumb.convert("RGBA")
    w, h = thumb_rgba.size
    rgba_bytes = thumb_rgba.tobytes()

    hash_ints = thumbhash.rgba_to_thumb_hash(w, h, rgba_bytes)
    return base64.b64encode(bytes(hash_ints)).decode("ascii")


def process_image(
    input_path: Path,
    sha256_hash: str,
    thumbs_root: Path,
) -> dict[str, Any]:
    """
    Decodes image (JPEG, PNG, HEIC), transposes orientation, extracts EXIF,
    generates 400px WebP thumbnail, and computes 28-byte ThumbHash.
    """
    with Image.open(input_path) as img:
        # 1. Auto-orient based on EXIF
        oriented = ImageOps.exif_transpose(img)
        if oriented is None:
            oriented = img

        width, height = oriented.size

        # 2. Extract EXIF metadata
        captured_at, latitude, longitude, exif_json = extract_exif_metadata(img)

        # 3. Generate ThumbHash placeholder
        th_b64 = generate_thumbhash(oriented)

        # 4. Generate 400px WebP Thumbnail
        thumb_image = oriented.copy()
        thumb_image.thumbnail((400, 400), Image.Resampling.LANCZOS)
        if thumb_image.mode in ("RGBA", "P"):
            thumb_image = thumb_image.convert("RGBA")
        else:
            thumb_image = thumb_image.convert("RGB")

        # Sharded directory: cache/thumbs_webp/ab/cd/abcdef...webp
        shard1 = sha256_hash[:2]
        shard2 = sha256_hash[2:4]
        rel_dir = Path("cache") / "thumbs_webp" / shard1 / shard2
        full_dir = thumbs_root / shard1 / shard2
        full_dir.mkdir(parents=True, exist_ok=True)

        full_thumb_path = full_dir / f"{sha256_hash}.webp"
        thumb_image.save(full_thumb_path, format="WEBP", quality=85, method=4)
        thumb_rel_path = (rel_dir / f"{sha256_hash}.webp").as_posix()

        return {
            "sha256_hash": sha256_hash,
            "width": width,
            "height": height,
            "thumb_rel_path": thumb_rel_path,
            "thumbhash": th_b64,
            "captured_at": captured_at,
            "latitude": latitude,
            "longitude": longitude,
            "exif_json": exif_json,
        }
