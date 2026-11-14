"""Video Processing Worker: FFmpeg Hardware-Accelerated Frame Extraction & Duration Probing."""

import json
import logging
import subprocess
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from app.workers.media_processor import process_image

logger = logging.getLogger("memoir.video_processor")


def probe_video(video_path: Path) -> dict[str, Any]:
    """Uses ffprobe to extract video duration, dimensions, and creation timestamp."""
    cmd = [
        "ffprobe",
        "-v", "quiet",
        "-print_format", "json",
        "-show_format",
        "-show_streams",
        str(video_path),
    ]

    try:
        result = subprocess.run(cmd, capture_output=True, text=True, check=True, timeout=15)
        data = json.loads(result.stdout)

        duration = 0.0
        width = None
        height = None
        captured_at = None

        # Look for video stream
        for stream in data.get("streams", []):
            if stream.get("codec_type") == "video":
                width = stream.get("width")
                height = stream.get("height")
                dur_str = stream.get("duration")
                if dur_str:
                    try:
                        duration = float(dur_str)
                    except ValueError:
                        pass
                break

        # Fallback to container format duration
        if duration <= 0:
            fmt_dur = data.get("format", {}).get("duration")
            if fmt_dur:
                try:
                    duration = float(fmt_dur)
                except ValueError:
                    pass

        # Check creation time in format tags
        tags = data.get("format", {}).get("tags", {})
        creation_time = tags.get("creation_time") or tags.get("date")
        if creation_time:
            try:
                captured_at = creation_time.strip()
            except (AttributeError, ValueError):
                pass

        if not captured_at:
            captured_at = datetime.now(UTC).isoformat()

        return {
            "duration_seconds": round(duration, 2),
            "width": width,
            "height": height,
            "captured_at": captured_at,
        }
    except (subprocess.SubprocessError, OSError, json.JSONDecodeError, KeyError) as exc:
        logger.warning("ffprobe failed on %s: %s", video_path, exc)
        return {
            "duration_seconds": 0.0,
            "width": None,
            "height": None,
            "captured_at": datetime.now(UTC).isoformat(),
        }


def extract_poster_frame(video_path: Path, output_frame_path: Path, timestamp: float = 1.0) -> bool:
    """Extracts a single poster frame using FFmpeg with D3D11VA hardware acceleration fallback."""
    # Try D3D11VA hardware-accelerated decode first
    hw_cmd = [
        "ffmpeg",
        "-y",
        "-hwaccel", "d3d11va",
        "-ss", str(timestamp),
        "-i", str(video_path),
        "-vframes", "1",
        "-f", "image2",
        str(output_frame_path),
    ]

    try:
        subprocess.run(hw_cmd, capture_output=True, check=True, timeout=15)
        if output_frame_path.exists() and output_frame_path.stat().st_size > 0:
            return True
    except (subprocess.SubprocessError, OSError):
        pass

    # Software decode fallback
    sw_cmd = [
        "ffmpeg",
        "-y",
        "-ss", str(timestamp),
        "-i", str(video_path),
        "-vframes", "1",
        "-f", "image2",
        str(output_frame_path),
    ]

    try:
        subprocess.run(sw_cmd, capture_output=True, check=True, timeout=15)
        return output_frame_path.exists() and output_frame_path.stat().st_size > 0
    except (subprocess.SubprocessError, OSError) as exc:
        logger.error("FFmpeg frame extraction failed for %s: %s", video_path, exc)
        return False


def process_video(
    input_path: Path,
    sha256_hash: str,
    thumbs_root: Path,
    temp_dir: Path,
) -> dict[str, Any]:
    """
    Probes video metadata, extracts a poster frame, and generates a WebP thumbnail & ThumbHash.
    """
    probe_info = probe_video(input_path)
    seek_time = 1.0 if probe_info["duration_seconds"] > 2.0 else 0.0

    temp_frame_path = temp_dir / f"poster_{sha256_hash}.jpg"
    frame_extracted = extract_poster_frame(input_path, temp_frame_path, timestamp=seek_time)

    if frame_extracted:
        try:
            image_result = process_image(temp_frame_path, sha256_hash, thumbs_root)
            return {
                "sha256_hash": sha256_hash,
                "duration_seconds": probe_info["duration_seconds"],
                "width": probe_info["width"] or image_result["width"],
                "height": probe_info["height"] or image_result["height"],
                "thumb_rel_path": image_result["thumb_rel_path"],
                "thumbhash": image_result["thumbhash"],
                "captured_at": probe_info["captured_at"],
                "latitude": None,
                "longitude": None,
                "exif_json": None,
            }
        finally:
            if temp_frame_path.exists():
                temp_frame_path.unlink()

    # Fallback if frame extraction failed
    return {
        "sha256_hash": sha256_hash,
        "duration_seconds": probe_info["duration_seconds"],
        "width": probe_info["width"],
        "height": probe_info["height"],
        "thumb_rel_path": "",
        "thumbhash": "",
        "captured_at": probe_info["captured_at"],
        "latitude": None,
        "longitude": None,
        "exif_json": None,
    }
