#!/usr/bin/env python3
"""
Travel Ticks — Deterministic Mock Dataset Generator

Generates a complete, realistic set of test fixtures for validating every v1
ingestion, clustering, timestamp-matching, and video-rendering path:
  1. mock-data/photos-with-exif/      13 JPEGs with real binary EXIF (GPS + DateTimeOriginal + TZ)
  2. mock-data/photos-no-gps/         Same 13 JPEGs with DateTimeOriginal intact & GPS stripped
  3. mock-data/google-photos-album.zip  Album "Download all" ZIP (JPEGs with embedded EXIF GPS)
  4. mock-data/google-takeout-sample.zip Takeout ZIP (no-GPS JPEGs + companion .json sidecars)
  5. mock-data/timelines/timeline-android.json  Android semanticSegments format (Home + 2 trips)
  6. mock-data/timelines/timeline-ios.json      iOS top-level array geo: format (Home + 2 trips)
  7. mock-data/quick-itinerary.txt    Pasteable text itinerary for Quick Stop & Date Builder
  8. mock-data/expected-ground-truth.json  Ground-truth expectations for automated tests

Requirements: Python 3.11+ stdlib + ImageMagick `convert` (already installed on Linux).
"""

from __future__ import annotations

import json
import math
import os
import shutil
import struct
import subprocess
import zipfile
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parent.parent
MOCK_DIR = ROOT / "mock-data"
SOURCES_DIR = MOCK_DIR / "sources"
EXIF_DIR = MOCK_DIR / "photos-with-exif"
NOGPS_DIR = MOCK_DIR / "photos-no-gps"
TIMELINES_DIR = MOCK_DIR / "timelines"

JST = timezone(timedelta(hours=9))
BRT = timezone(timedelta(hours=-3))


@dataclass(frozen=True)
class PhotoSpec:
    filename: str
    source_name: str
    stop_id: str
    stop_name: str
    region: str
    caption: str
    taken_at_iso: str  # Local JST ISO-8601 string with +09:00
    lat: float
    lng: float
    altitude_m: float
    width: int
    height: int
    camera_make: str
    camera_model: str
    crop_burst: bool = False  # Slightly zooms/crops to simulate a burst-shot variant
    match_type_expected: str = "timeline-exact"  # timeline-exact or timeline-interpolated


PHOTO_SPECS: list[PhotoSpec] = [
    # --- Stop 1: Tokyo (Oct 10 - Oct 12, 2025) ---
    PhotoSpec(
        filename="IMG_20251010_181522_tokyo_shibuya.jpg",
        source_name="tokyo_shibuya.jpg",
        stop_id="tokyo",
        stop_name="Tokyo",
        region="Japan",
        caption="Shibuya Crossing at blue hour",
        taken_at_iso="2025-10-10T18:15:22+09:00",
        lat=35.6595,
        lng=139.7004,
        altitude_m=22.0,
        width=1200,
        height=900,
        camera_make="Google",
        camera_model="Pixel 9 Pro",
    ),
    PhotoSpec(
        filename="IMG_20251011_094210_tokyo_sensoji.jpg",
        source_name="tokyo_sensoji.jpg",
        stop_id="tokyo",
        stop_name="Tokyo",
        region="Japan",
        caption="Morning light at Senso-ji Temple",
        taken_at_iso="2025-10-11T09:42:10+09:00",
        lat=35.7148,
        lng=139.7967,
        altitude_m=8.5,
        width=900,
        height=1200,
        camera_make="Google",
        camera_model="Pixel 9 Pro",
    ),
    PhotoSpec(
        filename="IMG_20251012_201105_tokyo_ramen.jpg",
        source_name="tokyo_ramen.jpg",
        stop_id="tokyo",
        stop_name="Tokyo",
        region="Japan",
        caption="Late-night tonkotsu ramen in Shinjuku",
        taken_at_iso="2025-10-12T20:11:05+09:00",
        lat=35.6930,
        lng=139.6996,
        altitude_m=38.0,
        width=1080,
        height=1080,
        camera_make="Google",
        camera_model="Pixel 9 Pro",
    ),
    # --- Stop 2: Hakone / Mt. Fuji (Oct 13 - Oct 14, 2025) ---
    PhotoSpec(
        filename="IMG_20251013_113018_hakone_fuji.jpg",
        source_name="hakone_fuji.jpg",
        stop_id="hakone",
        stop_name="Hakone",
        region="Japan",
        caption="Heiwa no Torii & Mount Fuji across Lake Ashi",
        taken_at_iso="2025-10-13T11:30:18+09:00",
        lat=35.2046,
        lng=139.0254,
        altitude_m=725.0,
        width=1200,
        height=900,
        camera_make="Google",
        camera_model="Pixel 9 Pro",
    ),
    PhotoSpec(
        filename="IMG_20251013_154500_hakone_autumn.jpg",
        source_name="hakone_autumn.jpg",
        stop_id="hakone",
        stop_name="Hakone",
        region="Japan",
        caption="Maple gorge along the Hakone scenic path",
        taken_at_iso="2025-10-13T15:45:00+09:00",
        lat=35.2442,
        lng=139.0488,
        altitude_m=540.0,
        width=900,
        height=1200,
        camera_make="Google",
        camera_model="Pixel 9 Pro",
        # Taken mid-transit along a timelinePath (not inside a visit) to test interpolation!
        match_type_expected="timeline-interpolated",
    ),
    # --- Stop 3: Kyoto (Oct 15 - Oct 17, 2025) ---
    PhotoSpec(
        filename="IMG_20251015_073512_kyoto_fushimi.jpg",
        source_name="kyoto_fushimi.jpg",
        stop_id="kyoto",
        stop_name="Kyoto",
        region="Japan",
        caption="Early morning through Fushimi Inari torii gates",
        taken_at_iso="2025-10-15T07:35:12+09:00",
        lat=34.9671,
        lng=135.7727,
        altitude_m=88.0,
        width=900,
        height=1200,
        camera_make="Google",
        camera_model="Pixel 9 Pro",
    ),
    PhotoSpec(
        filename="IMG_20251015_073520_kyoto_fushimi_burst.jpg",
        source_name="kyoto_fushimi.jpg",
        stop_id="kyoto",
        stop_name="Kyoto",
        region="Japan",
        caption="Fushimi Inari burst shot (+8s duplicate test)",
        taken_at_iso="2025-10-15T07:35:20+09:00",
        lat=34.9672,
        lng=135.7728,
        altitude_m=89.0,
        width=900,
        height=1200,
        camera_make="Google",
        camera_model="Pixel 9 Pro",
        crop_burst=True,
    ),
    PhotoSpec(
        filename="IMG_20251016_101540_kyoto_bamboo.jpg",
        source_name="kyoto_bamboo.jpg",
        stop_id="kyoto",
        stop_name="Kyoto",
        region="Japan",
        caption="Sunbeams in Arashiyama Bamboo Grove",
        taken_at_iso="2025-10-16T10:15:40+09:00",
        lat=35.0170,
        lng=135.6713,
        altitude_m=52.0,
        width=900,
        height=1200,
        camera_make="Google",
        camera_model="Pixel 9 Pro",
    ),
    PhotoSpec(
        filename="IMG_20251016_174822_kyoto_gion.jpg",
        source_name="kyoto_gion.jpg",
        stop_id="kyoto",
        stop_name="Kyoto",
        region="Japan",
        caption="Lanterns glowing along Hanamikoji in Gion",
        taken_at_iso="2025-10-16T17:48:22+09:00",
        lat=35.0037,
        lng=135.7756,
        altitude_m=45.0,
        width=1200,
        height=900,
        camera_make="Google",
        camera_model="Pixel 9 Pro",
    ),
    PhotoSpec(
        filename="IMG_20251017_112000_kyoto_kinkakuji.jpg",
        source_name="kyoto_kinkakuji.jpg",
        stop_id="kyoto",
        stop_name="Kyoto",
        region="Japan",
        caption="Kinkaku-ji Golden Pavilion in autumn",
        taken_at_iso="2025-10-17T11:20:00+09:00",
        lat=35.0394,
        lng=135.7292,
        altitude_m=105.0,
        width=1200,
        height=900,
        camera_make="Google",
        camera_model="Pixel 9 Pro",
    ),
    # --- Stop 4: Osaka (Oct 18 - Oct 19, 2025) ---
    PhotoSpec(
        filename="IMG_20251018_193045_osaka_dotonbori.jpg",
        source_name="osaka_dotonbori.jpg",
        stop_id="osaka",
        stop_name="Osaka",
        region="Japan",
        caption="Dotonbori neon reflections after dark",
        taken_at_iso="2025-10-18T19:30:45+09:00",
        lat=34.6687,
        lng=135.5013,
        altitude_m=6.0,
        width=1200,
        height=900,
        camera_make="Google",
        camera_model="Pixel 9 Pro",
    ),
    PhotoSpec(
        filename="IMG_20251019_104512_osaka_castle.jpg",
        source_name="osaka_castle.jpg",
        stop_id="osaka",
        stop_name="Osaka",
        region="Japan",
        caption="Osaka Castle framed by autumn maples",
        taken_at_iso="2025-10-19T10:45:12+09:00",
        lat=34.6873,
        lng=135.5262,
        altitude_m=32.0,
        width=900,
        height=1200,
        camera_make="Google",
        camera_model="Pixel 9 Pro",
    ),
    PhotoSpec(
        filename="IMG_20251019_131530_osaka_takoyaki.jpg",
        source_name="osaka_takoyaki.jpg",
        stop_id="osaka",
        stop_name="Osaka",
        region="Japan",
        caption="Fresh sizzling takoyaki before heading to KIX",
        taken_at_iso="2025-10-19T13:15:30+09:00",
        lat=34.6659,
        lng=135.5063,
        altitude_m=7.0,
        width=1080,
        height=1080,
        camera_make="Google",
        camera_model="Pixel 9 Pro",
    ),
]


# ---------------------------------------------------------------------------
# Pure-Python EXIF 2.3 APP1 Binary Builder (Big-Endian TIFF "MM")
# ---------------------------------------------------------------------------

def _to_dms_rationals(decimal_deg: float) -> list[tuple[int, int]]:
    abs_val = abs(decimal_deg)
    deg = int(abs_val)
    rem_min = (abs_val - deg) * 60.0
    minute = int(rem_min)
    sec = (rem_min - minute) * 60.0
    sec_num = int(round(sec * 10000))
    return [(deg, 1), (minute, 1), (sec_num, 10000)]


def _pack_ifd(entries: list[tuple[int, int, int, bytes]], base_offset: int) -> bytes:
    """
    Pack a single TIFF IFD at `base_offset` (relative to start of TIFF header).
    Each entry is (tag_id, field_type, count, raw_value_bytes).
    Entries MUST be sorted ascending by tag_id.
    """
    entries = sorted(entries, key=lambda e: e[0])
    num_entries = len(entries)
    # IFD size = 2 (count) + 12 * N (entries) + 4 (next IFD pointer = 0)
    data_cursor = base_offset + 2 + 12 * num_entries + 4
    ifd_parts = [struct.pack(">H", num_entries)]
    extra_data = bytearray()

    for tag_id, field_type, count, raw_bytes in entries:
        if len(raw_bytes) <= 4:
            padded = raw_bytes.ljust(4, b"\x00")
            ifd_parts.append(struct.pack(">HHI", tag_id, field_type, count) + padded)
        else:
            offset = data_cursor + len(extra_data)
            ifd_parts.append(struct.pack(">HHII", tag_id, field_type, count, offset))
            extra_data.extend(raw_bytes)
            if len(extra_data) % 2 == 1:
                extra_data.append(0)  # Keep word alignment

    ifd_parts.append(struct.pack(">I", 0))  # Next IFD offset = 0
    return b"".join(ifd_parts) + bytes(extra_data)


def _ifd_total_size(entries: list[tuple[int, int, int, bytes]]) -> int:
    size = 2 + 12 * len(entries) + 4
    for _, _, _, raw_bytes in entries:
        if len(raw_bytes) > 4:
            size += len(raw_bytes) + (len(raw_bytes) % 2)
    return size


def build_exif_app1_segment(spec: PhotoSpec, include_gps: bool) -> bytes:
    """Build a standards-compliant JPEG APP1 (0xFFE1) EXIF 2.3 segment."""
    dt_local = datetime.fromisoformat(spec.taken_at_iso)
    dt_utc = dt_local.astimezone(timezone.utc)
    dt_exif_str = dt_local.strftime("%Y:%m:%d %H:%M:%S").encode("ascii") + b"\x00"
    offset_str = "+09:00\x00".encode("ascii")
    make_bytes = spec.camera_make.encode("ascii") + b"\x00"
    model_bytes = spec.camera_model.encode("ascii") + b"\x00"

    # Exif Sub-IFD entries
    exif_entries: list[tuple[int, int, int, bytes]] = [
        (0x9000, 7, 4, b"0232"),  # ExifVersion 2.32
        (0x9003, 2, len(dt_exif_str), dt_exif_str),  # DateTimeOriginal
        (0x9004, 2, len(dt_exif_str), dt_exif_str),  # DateTimeDigitized
        (0x9010, 2, len(offset_str), offset_str),  # OffsetTime
        (0x9011, 2, len(offset_str), offset_str),  # OffsetTimeOriginal
        (0x9012, 2, len(offset_str), offset_str),  # OffsetTimeDigitized
        (0x920A, 5, 1, struct.pack(">II", 680, 100)),  # FocalLength = 6.80mm
    ]

    # GPS Sub-IFD entries (optional)
    gps_entries: list[tuple[int, int, int, bytes]] = []
    if include_gps:
        lat_ref = b"N\x00" if spec.lat >= 0 else b"S\x00"
        lng_ref = b"E\x00" if spec.lng >= 0 else b"W\x00"
        lat_dms = b"".join(struct.pack(">II", n, d) for n, d in _to_dms_rationals(spec.lat))
        lng_dms = b"".join(struct.pack(">II", n, d) for n, d in _to_dms_rationals(spec.lng))
        alt_ref = b"\x00" if spec.altitude_m >= 0 else b"\x01"
        alt_val = struct.pack(">II", int(round(abs(spec.altitude_m) * 10)), 10)
        gps_time = struct.pack(">IIIIII", dt_utc.hour, 1, dt_utc.minute, 1, dt_utc.second, 1)
        gps_date = dt_utc.strftime("%Y:%m:%d").encode("ascii") + b"\x00"

        gps_entries = [
            (0x0000, 1, 4, b"\x02\x03\x00\x00"),  # GPSVersionID 2.3.0.0
            (0x0001, 2, 2, lat_ref),  # GPSLatitudeRef
            (0x0002, 5, 3, lat_dms),  # GPSLatitude
            (0x0003, 2, 2, lng_ref),  # GPSLongitudeRef
            (0x0004, 5, 3, lng_dms),  # GPSLongitude
            (0x0005, 1, 1, alt_ref),  # GPSAltitudeRef
            (0x0006, 5, 1, alt_val),  # GPSAltitude
            (0x0007, 5, 3, gps_time),  # GPSTimeStamp (UTC)
            (0x001D, 2, len(gps_date), gps_date),  # GPSDateStamp (UTC)
        ]

    # Calculate deterministic offsets (TIFF header is 8 bytes: MM + 0x002A + 0x00000008)
    ifd0_base = 8
    placeholder_ifd0: list[tuple[int, int, int, bytes]] = [
        (0x010F, 2, len(make_bytes), make_bytes),  # Make
        (0x0110, 2, len(model_bytes), model_bytes),  # Model
        (0x0112, 3, 1, struct.pack(">H", 1)),  # Orientation = 1 (Horizontal)
        (0x0132, 2, len(dt_exif_str), dt_exif_str),  # DateTime
        (0x8769, 4, 1, struct.pack(">I", 0)),  # ExifIFDPointer (filled below)
    ]
    if include_gps:
        placeholder_ifd0.append((0x8825, 4, 1, struct.pack(">I", 0)))  # GPSInfoIFDPointer

    exif_offset = ifd0_base + _ifd_total_size(placeholder_ifd0)
    gps_offset = exif_offset + _ifd_total_size(exif_entries)

    ifd0_entries = [
        (0x010F, 2, len(make_bytes), make_bytes),
        (0x0110, 2, len(model_bytes), model_bytes),
        (0x0112, 3, 1, struct.pack(">H", 1)),
        (0x0132, 2, len(dt_exif_str), dt_exif_str),
        (0x8769, 4, 1, struct.pack(">I", exif_offset)),
    ]
    if include_gps:
        ifd0_entries.append((0x8825, 4, 1, struct.pack(">I", gps_offset)))

    tiff_header = b"MM" + struct.pack(">HI", 42, ifd0_base)
    tiff_payload = (
        tiff_header
        + _pack_ifd(ifd0_entries, ifd0_base)
        + _pack_ifd(exif_entries, exif_offset)
        + (_pack_ifd(gps_entries, gps_offset) if include_gps else b"")
    )

    app1_body = b"Exif\x00\x00" + tiff_payload
    return b"\xff\xe1" + struct.pack(">H", len(app1_body) + 2) + app1_body


def inject_exif_into_jpeg(jpeg_bytes: bytes, app1_segment: bytes) -> bytes:
    """Strip any existing APP1 segments and inject our EXIF APP1 segment cleanly after SOI."""
    if not jpeg_bytes.startswith(b"\xff\xd8"):
        raise ValueError("Invalid JPEG stream (missing SOI)")

    out = bytearray(b"\xff\xd8")
    out.extend(app1_segment)

    pos = 2
    length = len(jpeg_bytes)
    while pos < length:
        if jpeg_bytes[pos] != 0xFF:
            out.extend(jpeg_bytes[pos:])
            break
        marker = jpeg_bytes[pos + 1]
        if marker == 0xDA:  # SOS — rest is entropy-coded scan data
            out.extend(jpeg_bytes[pos:])
            break
        if marker in (0xD8, 0xD9) or (0xD0 <= marker <= 0xD7):
            out.extend(jpeg_bytes[pos : pos + 2])
            pos += 2
            continue
        seg_len = struct.unpack(">H", jpeg_bytes[pos + 2 : pos + 4])[0]
        if marker != 0xE1:  # Keep everything except old APP1
            out.extend(jpeg_bytes[pos : pos + 2 + seg_len])
        pos += 2 + seg_len

    return bytes(out)


def render_clean_jpeg(src_path: Path, width: int, height: int, crop_burst: bool) -> bytes:
    """Convert source PNG to exact target dimensions JPEG using ImageMagick `convert`."""
    cmd = ["convert", str(src_path)]
    if crop_burst:
        # Simulate a slight handheld re-framing (+8s burst shot)
        cmd += ["-gravity", "Center", "-crop", "92%x92%+18-10", "+repage"]
    cmd += [
        "-resize",
        f"{width}x{height}^",
        "-gravity",
        "Center",
        "-extent",
        f"{width}x{height}",
        "-strip",
        "-quality",
        "82",
        "jpeg:-",
    ]
    res = subprocess.run(cmd, check=True, capture_output=True)
    return res.stdout


# ---------------------------------------------------------------------------
# Realistic Multi-Trip Timeline Dataset (Home + Rio Weekend + Japan 10-Day)
# ---------------------------------------------------------------------------

def _interpolate_points(
    p0: tuple[float, float], p1: tuple[float, float], steps: int
) -> list[tuple[float, float]]:
    pts = []
    for i in range(steps + 1):
        t = i / steps
        # Add tiny realistic curvature so paths aren't razor-straight lines
        bulge = math.sin(t * math.pi) * 0.012
        lat = p0[0] + (p1[0] - p0[0]) * t + bulge
        lng = p0[1] + (p1[1] - p0[1]) * t - bulge * 0.5
        pts.append((round(lat, 5), round(lng, 5)))
    return pts


def _build_canonical_segments() -> list[dict[str, Any]]:
    """
    Build normalized segments covering:
      1. Home base routine in São Paulo, Brazil (Sept 2025 & Nov 2025) → Home estimator test
      2. Weekend trip to Rio de Janeiro (Sept 19–21, 2025) → Multi-trip detection test
      3. Main 10-day Japan trip (Oct 10–19, 2025) → Matches all 13 mock photos
    """
    home_lat, home_lng = -23.5615, -46.6559  # São Paulo, Jardins
    work_lat, work_lng = -23.5874, -46.6821  # São Paulo, Itaim Bibi

    segments: list[dict[str, Any]] = []

    # 1. Home routine (Sept 12 - Sept 18) so home detection has clear overnight dominance
    for day in range(12, 19):
        segments.append(
            {
                "kind": "visit",
                "start": f"2025-09-{day:02d}T22:00:00-03:00",
                "end": f"2025-09-{day + 1:02d}T07:30:00-03:00",
                "lat": home_lat,
                "lng": home_lng,
                "semanticType": "INFERRED_HOME",
                "placeId": "ChIJ_MOCK_HOME_SP",
                "probability": 0.96,
            }
        )
        segments.append(
            {
                "kind": "visit",
                "start": f"2025-09-{day:02d}T09:00:00-03:00",
                "end": f"2025-09-{day:02d}T18:00:00-03:00",
                "lat": work_lat,
                "lng": work_lng,
                "semanticType": "INFERRED_WORK",
                "placeId": "ChIJ_MOCK_WORK_SP",
                "probability": 0.91,
            }
        )

    # 2. Secondary Weekend Trip: Rio de Janeiro (Sept 19 - Sept 21, 2025)
    segments.extend(
        [
            {
                "kind": "activity",
                "start": "2025-09-19T18:30:00-03:00",
                "end": "2025-09-19T19:35:00-03:00",
                "startLat": -23.6261,
                "startLng": -46.6564,  # CGH
                "endLat": -22.9105,
                "endLng": -43.1631,  # SDU
                "activityType": "FLYING",
                "distanceMeters": 366000,
            },
            {
                "kind": "visit",
                "start": "2025-09-19T20:15:00-03:00",
                "end": "2025-09-20T09:00:00-03:00",
                "lat": -22.9847,
                "lng": -43.1986,  # Ipanema
                "semanticType": "UNKNOWN",
                "placeId": "ChIJ_MOCK_RIO_IPANEMA",
                "probability": 0.92,
            },
            {
                "kind": "visit",
                "start": "2025-09-20T10:00:00-03:00",
                "end": "2025-09-20T13:30:00-03:00",
                "lat": -22.9519,
                "lng": -43.2105,  # Christ the Redeemer
                "semanticType": "UNKNOWN",
                "placeId": "ChIJ_MOCK_RIO_CORCOVADO",
                "probability": 0.94,
            },
            {
                "kind": "visit",
                "start": "2025-09-20T16:00:00-03:00",
                "end": "2025-09-21T15:00:00-03:00",
                "lat": -22.9492,
                "lng": -43.1545,  # Sugarloaf / Urca
                "semanticType": "UNKNOWN",
                "placeId": "ChIJ_MOCK_RIO_URCA",
                "probability": 0.90,
            },
            {
                "kind": "activity",
                "start": "2025-09-21T17:00:00-03:00",
                "end": "2025-09-21T18:05:00-03:00",
                "startLat": -22.9105,
                "startLng": -43.1631,
                "endLat": -23.6261,
                "endLng": -46.6564,
                "activityType": "FLYING",
                "distanceMeters": 366000,
            },
        ]
    )

    # Back home routine (Sept 22 - Oct 8)
    for day in [22, 25, 28]:
        segments.append(
            {
                "kind": "visit",
                "start": f"2025-09-{day:02d}T22:00:00-03:00",
                "end": f"2025-09-{day + 1:02d}T07:30:00-03:00",
                "lat": home_lat,
                "lng": home_lng,
                "semanticType": "INFERRED_HOME",
                "placeId": "ChIJ_MOCK_HOME_SP",
                "probability": 0.97,
            }
        )

    # 3. MAIN TRIP: Autumn in Japan (Oct 10 - Oct 19, 2025)
    # Outbound flight GRU -> NRT
    segments.append(
        {
            "kind": "activity",
            "start": "2025-10-09T01:30:00-03:00",
            "end": "2025-10-10T15:00:00+09:00",
            "startLat": -23.4356,
            "startLng": -46.4731,  # GRU
            "endLat": 35.7720,
            "endLng": 140.3929,  # NRT
            "activityType": "FLYING",
            "distanceMeters": 18530000,
        }
    )

    # Narita Express NRT -> Shibuya
    nrt_to_tokyo_pts = _interpolate_points((35.7720, 140.3929), (35.6595, 139.7004), 8)
    segments.append(
        {
            "kind": "activity",
            "start": "2025-10-10T15:45:00+09:00",
            "end": "2025-10-10T17:10:00+09:00",
            "startLat": 35.7720,
            "startLng": 140.3929,
            "endLat": 35.6595,
            "endLng": 139.7004,
            "activityType": "IN_TRAIN",
            "distanceMeters": 68500,
            "path": [
                {
                    "lat": p[0],
                    "lng": p[1],
                    "time": (
                        datetime.fromisoformat("2025-10-10T15:45:00+09:00")
                        + timedelta(minutes=int(85 * idx / (len(nrt_to_tokyo_pts) - 1)))
                    ).isoformat(),
                }
                for idx, p in enumerate(nrt_to_tokyo_pts)
            ],
        }
    )

    # Tokyo visits matching photos #1, #2, #3
    segments.extend(
        [
            {
                "kind": "visit",
                "start": "2025-10-10T17:30:00+09:00",
                "end": "2025-10-10T21:00:00+09:00",
                "lat": 35.6595,
                "lng": 139.7004,  # Shibuya Crossing (matches photo #1 at 18:15:22)
                "semanticType": "UNKNOWN",
                "placeId": "ChIJ_MOCK_TOKYO_SHIBUYA",
                "probability": 0.95,
            },
            {
                "kind": "visit",
                "start": "2025-10-11T08:45:00+09:00",
                "end": "2025-10-11T12:15:00+09:00",
                "lat": 35.7148,
                "lng": 139.7967,  # Senso-ji (matches photo #2 at 09:42:10)
                "semanticType": "UNKNOWN",
                "placeId": "ChIJ_MOCK_TOKYO_SENSOJI",
                "probability": 0.96,
            },
            {
                "kind": "visit",
                "start": "2025-10-12T19:15:00+09:00",
                "end": "2025-10-12T21:30:00+09:00",
                "lat": 35.6930,
                "lng": 139.6996,  # Shinjuku Ramen (matches photo #3 at 20:11:05)
                "semanticType": "UNKNOWN",
                "placeId": "ChIJ_MOCK_TOKYO_SHINJUKU",
                "probability": 0.93,
            },
        ]
    )

    # Leg: Tokyo -> Hakone (Romancecar Train + Mountain Bus)
    tokyo_to_hakone_pts = [
        (35.6909, 139.7003),  # Shinjuku Station
        (35.5308, 139.4426),  # Sagami-Ono
        (35.3315, 139.2770),  # Hadano
        (35.2562, 139.1558),  # Odawara
        (35.2324, 139.1069),  # Hakone-Yumoto
        (35.2046, 139.0254),  # Lake Ashi
    ]
    segments.append(
        {
            "kind": "activity",
            "start": "2025-10-13T08:30:00+09:00",
            "end": "2025-10-13T10:40:00+09:00",
            "startLat": 35.6909,
            "startLng": 139.7003,
            "endLat": 35.2046,
            "endLng": 139.0254,
            "activityType": "IN_TRAIN",
            "distanceMeters": 87400,
            "path": [
                {
                    "lat": p[0],
                    "lng": p[1],
                    "time": (
                        datetime.fromisoformat("2025-10-13T08:30:00+09:00")
                        + timedelta(minutes=int(130 * idx / (len(tokyo_to_hakone_pts) - 1)))
                    ).isoformat(),
                }
                for idx, p in enumerate(tokyo_to_hakone_pts)
            ],
        }
    )

    # Hakone visit #1: Lake Ashi (matches photo #4 at 11:30:18)
    segments.append(
        {
            "kind": "visit",
            "start": "2025-10-13T10:50:00+09:00",
            "end": "2025-10-13T14:30:00+09:00",
            "lat": 35.2046,
            "lng": 139.0254,
            "semanticType": "UNKNOWN",
            "placeId": "ChIJ_MOCK_HAKONE_ASHI",
            "probability": 0.94,
        }
    )

    # Hakone scenic ropeway/train timelinePath (15:20 -> 16:10)
    # Photo #5 (15:45:00 at 35.2442, 139.0488) falls right in the middle of this timelinePath
    # (between 15:35 and 15:55 points) with NO enclosing visit -> tests linear GPS interpolation!
    segments.append(
        {
            "kind": "timelinePath",
            "start": "2025-10-13T15:20:00+09:00",
            "end": "2025-10-13T16:10:00+09:00",
            "path": [
                {"lat": 35.2280, "lng": 139.0290, "time": "2025-10-13T15:20:00+09:00"},
                {"lat": 35.2392, "lng": 139.0428, "time": "2025-10-13T15:35:00+09:00"},
                {"lat": 35.2492, "lng": 139.0548, "time": "2025-10-13T15:55:00+09:00"},
                {"lat": 35.2508, "lng": 139.0642, "time": "2025-10-13T16:10:00+09:00"},
            ],
        }
    )

    # Hakone Ryokan overnight (Oct 13 evening -> Oct 14 morning)
    segments.append(
        {
            "kind": "visit",
            "start": "2025-10-13T17:00:00+09:00",
            "end": "2025-10-14T10:30:00+09:00",
            "lat": 35.2481,
            "lng": 139.0596,  # Gora Ryokan
            "semanticType": "UNKNOWN",
            "placeId": "ChIJ_MOCK_HAKONE_GORA",
            "probability": 0.93,
        }
    )

    # Leg: Hakone (Odawara) -> Kyoto via Tokaido Shinkansen
    hakone_to_kyoto_pts = [
        (35.2562, 139.1558),  # Odawara
        (35.1032, 139.0777),  # Atami
        (35.1264, 138.9107),  # Mishima
        (34.9717, 138.3891),  # Shizuoka
        (34.7038, 137.7347),  # Hamamatsu
        (35.1709, 136.8815),  # Nagoya
        (35.3142, 136.2897),  # Maibara
        (34.9858, 135.7588),  # Kyoto Station
    ]
    segments.append(
        {
            "kind": "activity",
            "start": "2025-10-14T12:00:00+09:00",
            "end": "2025-10-14T14:25:00+09:00",
            "startLat": 35.2562,
            "startLng": 139.1558,
            "endLat": 34.9858,
            "endLng": 135.7588,
            "activityType": "IN_TRAIN",
            "distanceMeters": 368000,
            "path": [
                {
                    "lat": p[0],
                    "lng": p[1],
                    "time": (
                        datetime.fromisoformat("2025-10-14T12:00:00+09:00")
                        + timedelta(minutes=int(145 * idx / (len(hakone_to_kyoto_pts) - 1)))
                    ).isoformat(),
                }
                for idx, p in enumerate(hakone_to_kyoto_pts)
            ],
        }
    )

    # Kyoto visits matching photos #6, #7 (burst), #8, #9, #10
    segments.extend(
        [
            {
                "kind": "visit",
                "start": "2025-10-15T07:00:00+09:00",
                "end": "2025-10-15T10:30:00+09:00",
                "lat": 34.9671,
                "lng": 135.7727,  # Fushimi Inari (photos #6 & #7 at 07:35:12 & 07:35:20)
                "semanticType": "UNKNOWN",
                "placeId": "ChIJ_MOCK_KYOTO_FUSHIMI",
                "probability": 0.97,
            },
            {
                "kind": "visit",
                "start": "2025-10-16T09:30:00+09:00",
                "end": "2025-10-16T12:45:00+09:00",
                "lat": 35.0170,
                "lng": 135.6713,  # Arashiyama Bamboo Grove (photo #8 at 10:15:40)
                "semanticType": "UNKNOWN",
                "placeId": "ChIJ_MOCK_KYOTO_ARASHIYAMA",
                "probability": 0.95,
            },
            {
                "kind": "visit",
                "start": "2025-10-16T16:45:00+09:00",
                "end": "2025-10-16T20:15:00+09:00",
                "lat": 35.0037,
                "lng": 135.7756,  # Gion (photo #9 at 17:48:22)
                "semanticType": "UNKNOWN",
                "placeId": "ChIJ_MOCK_KYOTO_GION",
                "probability": 0.94,
            },
            {
                "kind": "visit",
                "start": "2025-10-17T10:30:00+09:00",
                "end": "2025-10-17T13:00:00+09:00",
                "lat": 35.0394,
                "lng": 135.7292,  # Kinkaku-ji (photo #10 at 11:20:00)
                "semanticType": "UNKNOWN",
                "placeId": "ChIJ_MOCK_KYOTO_KINKAKUJI",
                "probability": 0.96,
            },
        ]
    )

    # Leg: Kyoto -> Osaka (JR Special Rapid Train)
    kyoto_to_osaka_pts = [
        (34.9858, 135.7588),  # Kyoto Station
        (34.9206, 135.6974),  # Nagaokakyo
        (34.8515, 135.6177),  # Takatsuki
        (34.7335, 135.5003),  # Shin-Osaka
        (34.7025, 135.4959),  # Osaka Station
        (34.6687, 135.5013),  # Namba / Dotonbori
    ]
    segments.append(
        {
            "kind": "activity",
            "start": "2025-10-18T14:00:00+09:00",
            "end": "2025-10-18T14:50:00+09:00",
            "startLat": 34.9858,
            "startLng": 135.7588,
            "endLat": 34.6687,
            "endLng": 135.5013,
            "activityType": "IN_TRAIN",
            "distanceMeters": 46500,
            "path": [
                {
                    "lat": p[0],
                    "lng": p[1],
                    "time": (
                        datetime.fromisoformat("2025-10-18T14:00:00+09:00")
                        + timedelta(minutes=int(50 * idx / (len(kyoto_to_osaka_pts) - 1)))
                    ).isoformat(),
                }
                for idx, p in enumerate(kyoto_to_osaka_pts)
            ],
        }
    )

    # Osaka visits matching photos #11, #12, #13
    segments.extend(
        [
            {
                "kind": "visit",
                "start": "2025-10-18T18:00:00+09:00",
                "end": "2025-10-18T22:00:00+09:00",
                "lat": 34.6687,
                "lng": 135.5013,  # Dotonbori (photo #11 at 19:30:45)
                "semanticType": "UNKNOWN",
                "placeId": "ChIJ_MOCK_OSAKA_DOTONBORI",
                "probability": 0.96,
            },
            {
                "kind": "visit",
                "start": "2025-10-19T09:45:00+09:00",
                "end": "2025-10-19T12:15:00+09:00",
                "lat": 34.6873,
                "lng": 135.5262,  # Osaka Castle (photo #12 at 10:45:12)
                "semanticType": "UNKNOWN",
                "placeId": "ChIJ_MOCK_OSAKA_CASTLE",
                "probability": 0.95,
            },
            {
                "kind": "visit",
                "start": "2025-10-19T12:45:00+09:00",
                "end": "2025-10-19T14:15:00+09:00",
                "lat": 34.6659,
                "lng": 135.5063,  # Kuromon Market / Takoyaki (photo #13 at 13:15:30)
                "semanticType": "UNKNOWN",
                "placeId": "ChIJ_MOCK_OSAKA_KUROMON",
                "probability": 0.92,
            },
        ]
    )

    # Return flight KIX -> GRU
    segments.append(
        {
            "kind": "activity",
            "start": "2025-10-19T18:30:00+09:00",
            "end": "2025-10-20T09:15:00-03:00",
            "startLat": 34.4320,
            "startLng": 135.2304,  # KIX
            "endLat": -23.4356,
            "endLng": -46.4731,  # GRU
            "activityType": "FLYING",
            "distanceMeters": 18890000,
        }
    )

    # Back home in São Paulo (Oct 21 - Oct 23)
    for day in range(21, 24):
        segments.append(
            {
                "kind": "visit",
                "start": f"2025-10-{day:02d}T22:00:00-03:00",
                "end": f"2025-10-{day + 1:02d}T07:30:00-03:00",
                "lat": home_lat,
                "lng": home_lng,
                "semanticType": "INFERRED_HOME",
                "placeId": "ChIJ_MOCK_HOME_SP",
                "probability": 0.97,
            }
        )

    return segments


def serialize_android_timeline(canonical: list[dict[str, Any]]) -> dict[str, Any]:
    """Serialize into authentic Android Google Maps `Timeline.json` schema (`semanticSegments`)."""
    semantic_segments: list[dict[str, Any]] = []

    for seg in canonical:
        if seg["kind"] == "visit":
            semantic_segments.append(
                {
                    "startTime": seg["start"],
                    "endTime": seg["end"],
                    "visit": {
                        "hierarchyLevel": 0,
                        "probability": seg["probability"],
                        "topCandidate": {
                            "placeId": seg["placeId"],
                            "semanticType": seg["semanticType"],
                            "probability": seg["probability"],
                            "placeLocation": {
                                "latLng": f"{seg['lat']}°, {seg['lng']}°"
                            },
                        },
                    },
                }
            )
        elif seg["kind"] == "activity":
            semantic_segments.append(
                {
                    "startTime": seg["start"],
                    "endTime": seg["end"],
                    "activity": {
                        "start": {"latLng": f"{seg['startLat']}°, {seg['startLng']}°"},
                        "end": {"latLng": f"{seg['endLat']}°, {seg['endLng']}°"},
                        "distanceMeters": seg["distanceMeters"],
                        "topCandidate": {
                            "type": seg["activityType"],
                            "probability": 0.94,
                        },
                    },
                }
            )
            if "path" in seg:
                semantic_segments.append(
                    {
                        "startTime": seg["start"],
                        "endTime": seg["end"],
                        "timelinePath": [
                            {
                                "point": f"{pt['lat']}°, {pt['lng']}°",
                                "time": pt["time"],
                            }
                            for pt in seg["path"]
                        ],
                    }
                )
        elif seg["kind"] == "timelinePath":
            semantic_segments.append(
                {
                    "startTime": seg["start"],
                    "endTime": seg["end"],
                    "timelinePath": [
                        {
                            "point": f"{pt['lat']}°, {pt['lng']}°",
                            "time": pt["time"],
                        }
                        for pt in seg["path"]
                    ],
                }
            )

    return {
        "semanticSegments": semantic_segments,
        "rawSignals": [],
        "userLocationProfile": {
            "frequentPlaces": [
                {
                    "placeId": "ChIJ_MOCK_HOME_SP",
                    "placeLocation": "-23.5615°, -46.6559°",
                    "label": "HOME",
                },
                {
                    "placeId": "ChIJ_MOCK_WORK_SP",
                    "placeLocation": "-23.5874°, -46.6821°",
                    "label": "WORK",
                },
            ]
        },
    }


def serialize_ios_timeline(canonical: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Serialize into authentic iOS Google Maps `location-history.json` top-level array schema."""
    entries: list[dict[str, Any]] = []

    for seg in canonical:
        if seg["kind"] == "visit":
            entries.append(
                {
                    "startTime": seg["start"],
                    "endTime": seg["end"],
                    "visit": {
                        "hierarchyLevel": "0",
                        "probability": str(seg["probability"]),
                        "topCandidate": {
                            "placeID": seg["placeId"],
                            "semanticType": seg["semanticType"],
                            "probability": str(seg["probability"]),
                            "placeLocation": f"geo:{seg['lat']},{seg['lng']}",
                        },
                    },
                }
            )
        elif seg["kind"] == "activity":
            entries.append(
                {
                    "startTime": seg["start"],
                    "endTime": seg["end"],
                    "activity": {
                        "start": f"geo:{seg['startLat']},{seg['startLng']}",
                        "end": f"geo:{seg['endLat']},{seg['endLng']}",
                        "distanceMeters": str(seg["distanceMeters"]),
                        "topCandidate": {
                            "type": seg["activityType"],
                            "probability": "0.94",
                        },
                    },
                }
            )
            if "path" in seg:
                start_dt = datetime.fromisoformat(seg["start"])
                entries.append(
                    {
                        "startTime": seg["start"],
                        "endTime": seg["end"],
                        "timelinePath": [
                            {
                                "point": f"geo:{pt['lat']},{pt['lng']}",
                                "durationMinutesOffsetFromStartTime": str(
                                    int(
                                        (datetime.fromisoformat(pt["time"]) - start_dt).total_seconds()
                                        // 60
                                    )
                                ),
                            }
                            for pt in seg["path"]
                        ],
                    }
                )
        elif seg["kind"] == "timelinePath":
            start_dt = datetime.fromisoformat(seg["start"])
            entries.append(
                {
                    "startTime": seg["start"],
                    "endTime": seg["end"],
                    "timelinePath": [
                        {
                            "point": f"geo:{pt['lat']},{pt['lng']}",
                            "durationMinutesOffsetFromStartTime": str(
                                int(
                                    (datetime.fromisoformat(pt["time"]) - start_dt).total_seconds()
                                    // 60
                                )
                            ),
                        }
                        for pt in seg["path"]
                    ],
                }
            )

    return entries


def build_takeout_sidecar(spec: PhotoSpec) -> dict[str, Any]:
    """Generate a Google Takeout `.supplemental-metadata.json` sidecar file."""
    dt_utc = datetime.fromisoformat(spec.taken_at_iso).astimezone(timezone.utc)
    ts = int(dt_utc.timestamp())
    return {
        "title": spec.filename,
        "description": spec.caption,
        "imageViews": "1",
        "creationTime": {
            "timestamp": str(ts + 120),
            "formatted": dt_utc.strftime("%b %d, %Y, %I:%M:%S %p UTC"),
        },
        "photoTakenTime": {
            "timestamp": str(ts),
            "formatted": dt_utc.strftime("%b %d, %Y, %I:%M:%S %p UTC"),
        },
        "geoData": {
            "latitude": spec.lat,
            "longitude": spec.lng,
            "altitude": spec.altitude_m,
            "latitudeSpan": 0.0,
            "longitudeSpan": 0.0,
        },
        "geoDataExif": {
            "latitude": spec.lat,
            "longitude": spec.lng,
            "altitude": spec.altitude_m,
            "latitudeSpan": 0.0,
            "longitudeSpan": 0.0,
        },
        "googlePhotosOrigin": {
            "mobileUpload": {
                "deviceType": "ANDROID_PHONE",
            }
        },
    }


def resolve_source_jpeg(spec: PhotoSpec) -> bytes:
    """
    Prefer raw images in mock-data/sources/ if present (resizing + optional burst crop);
    otherwise read canonical JPEGs from mock-data/photos-with-exif/ losslessly
    (no pixel re-encoding) so regeneration works cleanly on a fresh clone.
    """
    raw_path = SOURCES_DIR / spec.source_name
    if raw_path.exists():
        return render_clean_jpeg(raw_path, spec.width, spec.height, spec.crop_burst)
    canonical_path = EXIF_DIR / spec.filename
    if canonical_path.exists():
        return canonical_path.read_bytes()
    raise FileNotFoundError(
        f"Missing source image for {spec.filename}: checked {raw_path} and {canonical_path}"
    )


def main() -> None:
    resolved_sources: dict[str, bytes] = {
        spec.filename: resolve_source_jpeg(spec) for spec in PHOTO_SPECS
    }

    for directory in (EXIF_DIR, NOGPS_DIR, TIMELINES_DIR):
        if directory.exists():
            shutil.rmtree(directory)
        directory.mkdir(parents=True, exist_ok=True)

    # 1. Generate JPEGs (with EXIF GPS + without EXIF GPS)
    for spec in PHOTO_SPECS:
        base_jpeg = resolved_sources[spec.filename]

        exif_jpeg = inject_exif_into_jpeg(base_jpeg, build_exif_app1_segment(spec, include_gps=True))
        (EXIF_DIR / spec.filename).write_bytes(exif_jpeg)

        nogps_jpeg = inject_exif_into_jpeg(base_jpeg, build_exif_app1_segment(spec, include_gps=False))
        (NOGPS_DIR / spec.filename).write_bytes(nogps_jpeg)

    # 2. Package Google Photos Album "Download all" ZIP (JPEGs with full EXIF GPS)
    album_zip_path = MOCK_DIR / "google-photos-album.zip"
    with zipfile.ZipFile(album_zip_path, "w", compression=zipfile.ZIP_STORED) as zf:
        for spec in PHOTO_SPECS:
            zf.write(EXIF_DIR / spec.filename, arcname=f"Autumn in Japan 2025/{spec.filename}")

    # 3. Package Google Takeout ZIP (no-GPS JPEGs + `.json` sidecars containing GPS)
    takeout_zip_path = MOCK_DIR / "google-takeout-sample.zip"
    with zipfile.ZipFile(takeout_zip_path, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        for spec in PHOTO_SPECS:
            base_arc = f"Takeout/Google Photos/Autumn in Japan 2025/{spec.filename}"
            zf.write(NOGPS_DIR / spec.filename, arcname=base_arc)
            sidecar_json = json.dumps(build_takeout_sidecar(spec), indent=2)
            zf.writestr(f"{base_arc}.supplemental-metadata.json", sidecar_json)

    # 4. Generate Android & iOS Google Maps Timeline JSON files
    canonical = _build_canonical_segments()
    android_json = serialize_android_timeline(canonical)
    ios_json = serialize_ios_timeline(canonical)

    (TIMELINES_DIR / "timeline-android.json").write_text(
        json.dumps(android_json, indent=2, ensure_ascii=False) + "\n", encoding="utf-8"
    )
    (TIMELINES_DIR / "timeline-ios.json").write_text(
        json.dumps(ios_json, indent=2, ensure_ascii=False) + "\n", encoding="utf-8"
    )

    # 5. Quick Itinerary pasteable text sample
    quick_text = (
        "Oct 10-12 Tokyo\n"
        "Oct 13-14 Hakone (train)\n"
        "Oct 15-17 Kyoto (train)\n"
        "Oct 18-19 Osaka (train)\n"
    )
    (MOCK_DIR / "quick-itinerary.txt").write_text(quick_text, encoding="utf-8")

    # 6. Ground-truth expectations JSON for automated assertions
    ground_truth = {
        "tripTitle": "Autumn in Japan 2025",
        "dateRange": {
            "start": "2025-10-10T15:00:00+09:00",
            "end": "2025-10-19T18:30:00+09:00",
        },
        "expectedHome": {"lat": -23.5615, "lng": -46.6559, "city": "São Paulo"},
        "expectedDetectedTrips": [
            {
                "id": "rio-weekend",
                "startDate": "2025-09-19",
                "endDate": "2025-09-21",
                "destinationRegion": "Rio de Janeiro",
            },
            {
                "id": "japan-autumn",
                "startDate": "2025-10-10",
                "endDate": "2025-10-19",
                "destinationRegion": "Japan",
            },
        ],
        "expectedStops": [
            {
                "id": "tokyo",
                "name": "Tokyo",
                "region": "Japan",
                "approxCenter": {"lat": 35.6891, "lng": 139.7322},
                "startDate": "2025-10-10",
                "endDate": "2025-10-12",
                "photoCount": 3,
                "expectedFeaturedCount": 3,
            },
            {
                "id": "hakone",
                "name": "Hakone",
                "region": "Japan",
                "approxCenter": {"lat": 35.2244, "lng": 139.0371},
                "startDate": "2025-10-13",
                "endDate": "2025-10-14",
                "photoCount": 2,
                "expectedFeaturedCount": 2,
            },
            {
                "id": "kyoto",
                "name": "Kyoto",
                "region": "Japan",
                "approxCenter": {"lat": 35.0068, "lng": 135.7372},
                "startDate": "2025-10-15",
                "endDate": "2025-10-17",
                "photoCount": 5,
                "expectedUniqueNonBurstCount": 4,
                "expectedFeaturedCount": 3,
            },
            {
                "id": "osaka",
                "name": "Osaka",
                "region": "Japan",
                "approxCenter": {"lat": 34.6740, "lng": 135.5113},
                "startDate": "2025-10-18",
                "endDate": "2025-10-19",
                "photoCount": 3,
                "expectedFeaturedCount": 3,
            },
        ],
        "expectedLegs": [
            {"from": "tokyo", "to": "hakone", "transportMode": "train", "approxKm": 87},
            {"from": "hakone", "to": "kyoto", "transportMode": "train", "approxKm": 368},
            {"from": "kyoto", "to": "osaka", "transportMode": "train", "approxKm": 47},
        ],
        "photos": [
            {
                "filename": s.filename,
                "stopId": s.stop_id,
                "takenAtIso": s.taken_at_iso,
                "lat": s.lat,
                "lng": s.lng,
                "width": s.width,
                "height": s.height,
                "isBurstDuplicate": s.crop_burst,
                "expectedTimelineMatchType": s.match_type_expected,
            }
            for s in PHOTO_SPECS
        ],
    }
    (MOCK_DIR / "expected-ground-truth.json").write_text(
        json.dumps(ground_truth, indent=2, ensure_ascii=False) + "\n", encoding="utf-8"
    )

    print(f"Generated {len(PHOTO_SPECS)} EXIF JPEGs, {len(PHOTO_SPECS)} no-GPS JPEGs,")
    print(f"  Album ZIP:   {album_zip_path.relative_to(ROOT)} ({album_zip_path.stat().st_size // 1024} KB)")
    print(f"  Takeout ZIP: {takeout_zip_path.relative_to(ROOT)} ({takeout_zip_path.stat().st_size // 1024} KB)")
    print("  Timelines:   timeline-android.json & timeline-ios.json")
    print("  Ground truth: expected-ground-truth.json & quick-itinerary.txt")


if __name__ == "__main__":
    main()
