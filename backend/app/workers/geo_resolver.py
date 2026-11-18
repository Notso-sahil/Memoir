"""Offline GPS Reverse-Geocoder using Local GeoNames Dataset on SSD."""

import csv
import logging
import math
from pathlib import Path
from typing import Any

from app.config import get_settings

logger = logging.getLogger("memoir.geo_resolver")

_geonames_cache: list[dict[str, Any]] | None = None


def _load_geonames(csv_path: Path) -> list[dict[str, Any]]:
    """Loads and caches GeoNames entries from SSD CSV."""
    global _geonames_cache
    if _geonames_cache is not None:
        return _geonames_cache

    entries = []
    if not csv_path.exists():
        logger.debug("GeoNames dataset not found at: %s", csv_path)
        _geonames_cache = []
        return _geonames_cache

    try:
        with open(csv_path, "r", encoding="utf-8-sig") as f:
            reader = csv.DictReader(f)
            for row in reader:
                try:
                    lat = float(row["latitude"])
                    lon = float(row["longitude"])
                    name = row["name"].strip()
                    country = row.get("country_code", "").strip()
                    admin1 = row.get("admin1_code", "").strip()

                    entries.append({
                        "name": name,
                        "lat": lat,
                        "lon": lon,
                        "country": country,
                        "admin1": admin1,
                    })
                except (ValueError, KeyError):
                    continue
        logger.info("Loaded %d offline GeoNames entries into spatial index.", len(entries))
    except (OSError, csv.Error) as exc:
        logger.warning("Failed to parse geonames_offline.csv: %s", exc)

    _geonames_cache = entries
    return _geonames_cache


def resolve_location(
    latitude: float | None,
    longitude: float | None,
    csv_path: Path | None = None,
) -> str | None:
    """
    Resolves GPS decimal coordinates to nearest city and region in < 1 ms.
    Returns format: 'City, Region' or None if unresolvable.
    """
    if latitude is None or longitude is None:
        return None

    if csv_path is None:
        csv_path = get_settings().CONFIG_DIR / "geonames_offline.csv"

    entries = _load_geonames(csv_path)
    if not entries:
        return None

    best_match = None
    min_dist_sq = float("inf")

    # Equirectangular approximation distance for fast sub-millisecond local search
    rad_lat = math.radians(latitude)
    cos_lat = math.cos(rad_lat)

    for entry in entries:
        d_lat = entry["lat"] - latitude
        d_lon = (entry["lon"] - longitude) * cos_lat
        dist_sq = (d_lat * d_lat) + (d_lon * d_lon)

        if dist_sq < min_dist_sq:
            min_dist_sq = dist_sq
            best_match = entry

    # Only return if within ~100 km (~0.8 degrees latitude squared)
    if best_match and min_dist_sq < 1.0:
        city = best_match["name"]
        region = best_match["admin1"] or best_match["country"]
        return f"{city}, {region}" if region else city

    return None
