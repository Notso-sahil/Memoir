"""Tests for Media Processor, Video Processor, and Geo Resolver Workers."""

import csv
import hashlib
import tempfile
from pathlib import Path

from PIL import Image

from app.workers.geo_resolver import resolve_location
from app.workers.media_processor import compute_sha256, process_image


def test_media_processor_image_workflow():
    with tempfile.TemporaryDirectory() as tmpdir:
        tmppath = Path(tmpdir)
        test_img = tmppath / "sample.jpg"
        thumbs_dir = tmppath / "cache" / "thumbs_webp"

        # Create a test image
        img = Image.new("RGB", (800, 600), color=(100, 150, 200))
        img.save(test_img, "JPEG")

        # 1. SHA-256 test
        computed_hash = compute_sha256(test_img)
        assert len(computed_hash) == 64
        expected_hash = hashlib.sha256(test_img.read_bytes()).hexdigest().lower()
        assert computed_hash == expected_hash

        # 2. Process Image test
        result = process_image(test_img, computed_hash, thumbs_dir)

        assert result["sha256_hash"] == computed_hash
        assert result["width"] == 800
        assert result["height"] == 600
        assert len(result["thumbhash"]) > 20
        assert result["thumb_rel_path"].endswith(f"{computed_hash}.webp")

        # Verify thumbnail file actually exists on disk
        shard1 = computed_hash[:2]
        shard2 = computed_hash[2:4]
        full_thumb = thumbs_dir / shard1 / shard2 / f"{computed_hash}.webp"
        assert full_thumb.exists()
        assert full_thumb.stat().st_size > 0


def test_geo_resolver_offline():
    with tempfile.TemporaryDirectory() as tmpdir:
        csv_file = Path(tmpdir) / "test_geonames.csv"

        # Write test geonames dataset
        with open(csv_file, "w", encoding="utf-8", newline="") as f:
            writer = csv.writer(f)
            writer.writerow(["geonameid", "name", "asciiname", "latitude", "longitude", "feature_class", "feature_code", "country_code", "admin1_code"])
            writer.writerow(["1275339", "Mumbai", "Mumbai", "19.0760", "72.8777", "P", "PPLA", "IN", "Maharashtra"])
            writer.writerow(["5128581", "New York City", "New York City", "40.71427", "-74.00597", "P", "PPL", "US", "NY"])

        # Test Mumbai coordinates
        loc1 = resolve_location(19.0760, 72.8777, csv_path=csv_file)
        assert loc1 == "Mumbai, Maharashtra"

        # Test NYC coordinates
        loc2 = resolve_location(40.7140, -74.0060, csv_path=csv_file)
        assert loc2 == "New York City, NY"

        # Test None coordinates
        assert resolve_location(None, None, csv_path=csv_file) is None
