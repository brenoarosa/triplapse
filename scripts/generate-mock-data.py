#!/usr/bin/env python3
"""
Travel Ticks — Multi-Trip Deterministic Mock Dataset Generator (4 Example Trips)

Generates 4 rich, geographically diverse example trips with real binary EXIF 2.3 headers,
Album ZIPs, Takeout sidecar ZIPs, GPS-stripped sets, Quick Itinerary texts, and
machine-readable ground truth:

  1. japan-autumn       — Autumn in Japan 2025 (Tokyo -> Hakone -> Kyoto -> Osaka, +09:00, trains)
  2. italy-classic      — Summer in Italy 2025 (Venice -> Florence -> Rome -> Positano, +02:00, trains + car)
  3. patagonia-roadtrip — Patagonia & Andes Explorer (Buenos Aires -> Bariloche -> El Chaltén -> Ushuaia, -03:00, flights + car)
  4. rio-weekend        — Rio de Janeiro Weekend (Ipanema -> Christ the Redeemer -> Sugarloaf & Urca, -03:00, urban clustering)
"""

from __future__ import annotations

import json
import shutil
import struct
import subprocess
import zipfile
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parent.parent
MOCK_DIR = ROOT / "mock-data"
SOURCES_DIR = MOCK_DIR / "sources"
TRIPS_DIR = MOCK_DIR / "trips"


@dataclass(frozen=True)
class PhotoSpec:
    filename: str
    source_name: str
    stop_id: str
    stop_name: str
    region: str
    caption: str
    taken_at_iso: str
    lat: float
    lng: float
    altitude_m: float
    width: int
    height: int
    camera_make: str
    camera_model: str
    crop_burst: bool = False


@dataclass(frozen=True)
class TripSpec:
    slug: str
    title: str
    tagline: str
    recommended_theme: str
    default_layouts: tuple[str, ...]
    date_label: str
    quick_itinerary: str
    photos: list[PhotoSpec]


# ---------------------------------------------------------------------------
# 4 Complete Example Trip Definitions (37 Total Scenic Photos)
# ---------------------------------------------------------------------------

JAPAN_PHOTOS: list[PhotoSpec] = [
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
    ),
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

ITALY_PHOTOS: list[PhotoSpec] = [
    PhotoSpec(
        filename="IMG_20250614_194210_venice_canal.jpg",
        source_name="venice_canal.jpg",
        stop_id="venice",
        stop_name="Venice",
        region="Italy",
        caption="Golden hour gondolas on the Grand Canal",
        taken_at_iso="2025-06-14T19:42:10+02:00",
        lat=45.4380,
        lng=12.3359,
        altitude_m=2.0,
        width=1200,
        height=900,
        camera_make="Apple",
        camera_model="iPhone 16 Pro",
    ),
    PhotoSpec(
        filename="IMG_20250615_111530_venice_burano.jpg",
        source_name="venice_burano.jpg",
        stop_id="venice",
        stop_name="Venice",
        region="Italy",
        caption="Painted canal houses on Burano Island",
        taken_at_iso="2025-06-15T11:15:30+02:00",
        lat=45.4854,
        lng=12.4167,
        altitude_m=2.0,
        width=900,
        height=1200,
        camera_make="Apple",
        camera_model="iPhone 16 Pro",
    ),
    PhotoSpec(
        filename="IMG_20250616_201500_florence_duomo.jpg",
        source_name="florence_duomo.jpg",
        stop_id="florence",
        stop_name="Florence",
        region="Italy",
        caption="Sunset over the Duomo from Piazzale Michelangelo",
        taken_at_iso="2025-06-16T20:15:00+02:00",
        lat=43.7629,
        lng=11.2651,
        altitude_m=104.0,
        width=1200,
        height=900,
        camera_make="Apple",
        camera_model="iPhone 16 Pro",
    ),
    PhotoSpec(
        filename="IMG_20250617_152045_florence_gelato.jpg",
        source_name="florence_gelato.jpg",
        stop_id="florence",
        stop_name="Florence",
        region="Italy",
        caption="Pistachio & stracciatella gelato in Oltrarno",
        taken_at_iso="2025-06-17T15:20:45+02:00",
        lat=43.7687,
        lng=11.2531,
        altitude_m=52.0,
        width=1080,
        height=1080,
        camera_make="Apple",
        camera_model="iPhone 16 Pro",
    ),
    PhotoSpec(
        filename="IMG_20250618_174012_rome_colosseum.jpg",
        source_name="rome_colosseum.jpg",
        stop_id="rome",
        stop_name="Rome",
        region="Italy",
        caption="Warm Roman sunlight across the Colosseum",
        taken_at_iso="2025-06-18T17:40:12+02:00",
        lat=41.8902,
        lng=12.4922,
        altitude_m=24.0,
        width=1200,
        height=900,
        camera_make="Apple",
        camera_model="iPhone 16 Pro",
    ),
    PhotoSpec(
        filename="IMG_20250618_211805_rome_trevi.jpg",
        source_name="rome_trevi.jpg",
        stop_id="rome",
        stop_name="Rome",
        region="Italy",
        caption="Trevi Fountain illuminated at blue hour",
        taken_at_iso="2025-06-18T21:18:05+02:00",
        lat=41.9009,
        lng=12.4833,
        altitude_m=20.0,
        width=900,
        height=1200,
        camera_make="Apple",
        camera_model="iPhone 16 Pro",
    ),
    PhotoSpec(
        filename="IMG_20250619_204530_rome_pasta.jpg",
        source_name="rome_pasta.jpg",
        stop_id="rome",
        stop_name="Rome",
        region="Italy",
        caption="Evening cacio e pepe & wine in Trastevere",
        taken_at_iso="2025-06-19T20:45:30+02:00",
        lat=41.8895,
        lng=12.4694,
        altitude_m=18.0,
        width=1080,
        height=1080,
        camera_make="Apple",
        camera_model="iPhone 16 Pro",
    ),
    PhotoSpec(
        filename="IMG_20250620_102218_amalfi_positano.jpg",
        source_name="amalfi_positano.jpg",
        stop_id="positano",
        stop_name="Positano",
        region="Italy",
        caption="Morning view over Positano cliffside village",
        taken_at_iso="2025-06-20T10:22:18+02:00",
        lat=40.6281,
        lng=14.4850,
        altitude_m=68.0,
        width=900,
        height=1200,
        camera_make="Apple",
        camera_model="iPhone 16 Pro",
    ),
    PhotoSpec(
        filename="IMG_20250621_143500_amalfi_boat.jpg",
        source_name="amalfi_boat.jpg",
        stop_id="positano",
        stop_name="Positano",
        region="Italy",
        caption="Cruising below the Amalfi limestone cliffs",
        taken_at_iso="2025-06-21T14:35:00+02:00",
        lat=40.6195,
        lng=14.5120,
        altitude_m=1.0,
        width=1200,
        height=900,
        camera_make="Apple",
        camera_model="iPhone 16 Pro",
    ),
]

PATAGONIA_PHOTOS: list[PhotoSpec] = [
    PhotoSpec(
        filename="IMG_20250305_154022_ba_caminito.jpg",
        source_name="ba_caminito.jpg",
        stop_id="buenos-aires",
        stop_name="Buenos Aires",
        region="Argentina",
        caption="Colorful tin facades along El Caminito in La Boca",
        taken_at_iso="2025-03-05T15:40:22-03:00",
        lat=-34.6394,
        lng=-58.3627,
        altitude_m=9.0,
        width=1200,
        height=900,
        camera_make="Google",
        camera_model="Pixel 9 Pro",
    ),
    PhotoSpec(
        filename="IMG_20250306_132010_ba_empanadas.jpg",
        source_name="ba_empanadas.jpg",
        stop_id="buenos-aires",
        stop_name="Buenos Aires",
        region="Argentina",
        caption="Empanadas & Malbec in Palermo Viejo",
        taken_at_iso="2025-03-06T13:20:10-03:00",
        lat=-34.5889,
        lng=-58.4305,
        altitude_m=22.0,
        width=1080,
        height=1080,
        camera_make="Google",
        camera_model="Pixel 9 Pro",
    ),
    PhotoSpec(
        filename="IMG_20250307_141545_bariloche_lake.jpg",
        source_name="bariloche_lake.jpg",
        stop_id="bariloche",
        stop_name="Bariloche",
        region="Argentina",
        caption="Lake Nahuel Huapi panorama from Cerro Campanario",
        taken_at_iso="2025-03-07T14:15:45-03:00",
        lat=-41.0725,
        lng=-71.4886,
        altitude_m=1050.0,
        width=1200,
        height=900,
        camera_make="Google",
        camera_model="Pixel 9 Pro",
    ),
    PhotoSpec(
        filename="IMG_20250308_105012_bariloche_trail.jpg",
        source_name="bariloche_trail.jpg",
        stop_id="bariloche",
        stop_name="Bariloche",
        region="Argentina",
        caption="Lenga forest boardwalk overlooking Andean lakes",
        taken_at_iso="2025-03-08T10:50:12-03:00",
        lat=-41.0512,
        lng=-71.5318,
        altitude_m=815.0,
        width=900,
        height=1200,
        camera_make="Google",
        camera_model="Pixel 9 Pro",
    ),
    PhotoSpec(
        filename="IMG_20250310_071230_chalten_fitzroy.jpg",
        source_name="chalten_fitzroy.jpg",
        stop_id="el-chalten",
        stop_name="El Chaltén",
        region="Argentina",
        caption="Fiery alpenglow sunrise on Mount Fitz Roy",
        taken_at_iso="2025-03-10T07:12:30-03:00",
        lat=-49.3270,
        lng=-72.8884,
        altitude_m=420.0,
        width=900,
        height=1200,
        camera_make="Google",
        camera_model="Pixel 9 Pro",
    ),
    PhotoSpec(
        filename="IMG_20250310_134500_chalten_lagoon.jpg",
        source_name="chalten_lagoon.jpg",
        stop_id="el-chalten",
        stop_name="El Chaltén",
        region="Argentina",
        caption="Glacial turquoise waters at Laguna de los Tres",
        taken_at_iso="2025-03-10T13:45:00-03:00",
        lat=-49.2793,
        lng=-72.9888,
        altitude_m=1170.0,
        width=1200,
        height=900,
        camera_make="Google",
        camera_model="Pixel 9 Pro",
    ),
    PhotoSpec(
        filename="IMG_20250312_113018_ushuaia_lighthouse.jpg",
        source_name="ushuaia_lighthouse.jpg",
        stop_id="ushuaia",
        stop_name="Ushuaia",
        region="Argentina",
        caption="Les Éclaireurs Lighthouse in the Beagle Channel",
        taken_at_iso="2025-03-12T11:30:18-03:00",
        lat=-54.8712,
        lng=-68.1217,
        altitude_m=4.0,
        width=1200,
        height=900,
        camera_make="Google",
        camera_model="Pixel 9 Pro",
    ),
    PhotoSpec(
        filename="IMG_20250313_162040_ushuaia_harbor.jpg",
        source_name="ushuaia_harbor.jpg",
        stop_id="ushuaia",
        stop_name="Ushuaia",
        region="Argentina",
        caption="Ushuaia harbor beneath snow-capped Martial Peaks",
        taken_at_iso="2025-03-13T16:20:40-03:00",
        lat=-54.8019,
        lng=-68.3030,
        altitude_m=28.0,
        width=900,
        height=1200,
        camera_make="Google",
        camera_model="Pixel 9 Pro",
    ),
]

RIO_PHOTOS: list[PhotoSpec] = [
    PhotoSpec(
        filename="IMG_20250919_175520_rio_ipanema.jpg",
        source_name="rio_ipanema.jpg",
        stop_id="ipanema",
        stop_name="Ipanema",
        region="Rio de Janeiro",
        caption="Sunset behind Morro Dois Irmãos from Ipanema Beach",
        taken_at_iso="2025-09-19T17:55:20-03:00",
        lat=-22.9866,
        lng=-43.2044,
        altitude_m=4.0,
        width=1200,
        height=900,
        camera_make="Apple",
        camera_model="iPhone 16 Pro",
    ),
    PhotoSpec(
        filename="IMG_20250919_182510_rio_caipirinha.jpg",
        source_name="rio_caipirinha.jpg",
        stop_id="ipanema",
        stop_name="Ipanema",
        region="Rio de Janeiro",
        caption="Fresh coconut water & lime caipirinha by the sand",
        taken_at_iso="2025-09-19T18:25:10-03:00",
        lat=-22.9859,
        lng=-43.2028,
        altitude_m=5.0,
        width=1080,
        height=1080,
        camera_make="Apple",
        camera_model="iPhone 16 Pro",
    ),
    PhotoSpec(
        filename="IMG_20250920_103540_rio_corcovado.jpg",
        source_name="rio_corcovado.jpg",
        stop_id="corcovado",
        stop_name="Christ the Redeemer",
        region="Rio de Janeiro",
        caption="Panoramic Guanabara Bay views from Corcovado peak",
        taken_at_iso="2025-09-20T10:35:40-03:00",
        lat=-22.9519,
        lng=-43.2105,
        altitude_m=710.0,
        width=900,
        height=1200,
        camera_make="Apple",
        camera_model="iPhone 16 Pro",
    ),
    PhotoSpec(
        filename="IMG_20250920_114515_rio_tijuca.jpg",
        source_name="rio_tijuca.jpg",
        stop_id="corcovado",
        stop_name="Christ the Redeemer",
        region="Rio de Janeiro",
        caption="Lush Tijuca rainforest viewpoint above Rio",
        taken_at_iso="2025-09-20T11:45:15-03:00",
        lat=-22.9531,
        lng=-43.2118,
        altitude_m=590.0,
        width=1200,
        height=900,
        camera_make="Apple",
        camera_model="iPhone 16 Pro",
    ),
    PhotoSpec(
        filename="IMG_20250920_173010_rio_sugarloaf.jpg",
        source_name="rio_sugarloaf.jpg",
        stop_id="sugarloaf",
        stop_name="Sugarloaf & Urca",
        region="Rio de Janeiro",
        caption="Sugarloaf cable car gliding into golden sunset",
        taken_at_iso="2025-09-20T17:30:10-03:00",
        lat=-22.9492,
        lng=-43.1545,
        altitude_m=396.0,
        width=1200,
        height=900,
        camera_make="Apple",
        camera_model="iPhone 16 Pro",
    ),
    PhotoSpec(
        filename="IMG_20250921_095000_rio_praia_vermelha.jpg",
        source_name="rio_praia_vermelha.jpg",
        stop_id="sugarloaf",
        stop_name="Sugarloaf & Urca",
        region="Rio de Janeiro",
        caption="Morning turquoise cove at Praia Vermelha",
        taken_at_iso="2025-09-21T09:50:00-03:00",
        lat=-22.9550,
        lng=-43.1645,
        altitude_m=3.0,
        width=900,
        height=1200,
        camera_make="Apple",
        camera_model="iPhone 16 Pro",
    ),
    PhotoSpec(
        filename="IMG_20250921_174025_rio_urca.jpg",
        source_name="rio_urca.jpg",
        stop_id="sugarloaf",
        stop_name="Sugarloaf & Urca",
        region="Rio de Janeiro",
        caption="Twilight boats along Mureta da Urca seawall",
        taken_at_iso="2025-09-21T17:40:25-03:00",
        lat=-22.9481,
        lng=-43.1620,
        altitude_m=4.0,
        width=1200,
        height=900,
        camera_make="Apple",
        camera_model="iPhone 16 Pro",
    ),
]

TRIPS: list[TripSpec] = [
    TripSpec(
        slug="japan-autumn",
        title="Autumn in Japan 2025",
        tagline="Tokyo → Hakone → Kyoto → Osaka · Shinkansen & temples",
        recommended_theme="clean-light",
        default_layouts=("polaroid-stack", "editorial-grid", "hero-strip", "film-strip"),
        date_label="Oct 10 – Oct 19, 2025",
        quick_itinerary=(
            "Oct 10-12 Tokyo\n"
            "Oct 13-14 Hakone (train)\n"
            "Oct 15-17 Kyoto (train)\n"
            "Oct 18-19 Osaka (train)\n"
        ),
        photos=JAPAN_PHOTOS,
    ),
    TripSpec(
        slug="italy-classic",
        title="Summer in Italy 2025",
        tagline="Venice → Florence → Rome → Positano · Rail & Amalfi coast",
        recommended_theme="warm-vintage",
        default_layouts=("editorial-grid", "polaroid-stack", "hero-strip", "polaroid-stack"),
        date_label="Jun 14 – Jun 21, 2025",
        quick_itinerary=(
            "Jun 14-15 Venice\n"
            "Jun 16-17 Florence (train)\n"
            "Jun 18-19 Rome (train)\n"
            "Jun 20-21 Positano (car)\n"
        ),
        photos=ITALY_PHOTOS,
    ),
    TripSpec(
        slug="patagonia-roadtrip",
        title="Patagonia & Andes Explorer",
        tagline="Buenos Aires → Bariloche → El Chaltén → Ushuaia · Flights & Ruta 40",
        recommended_theme="dark-modern",
        default_layouts=("film-strip", "editorial-grid", "polaroid-stack", "hero-strip"),
        date_label="Mar 5 – Mar 13, 2025",
        quick_itinerary=(
            "Mar 5-6 Buenos Aires\n"
            "Mar 7-8 Bariloche (flight)\n"
            "Mar 9-11 El Chaltén (car)\n"
            "Mar 12-13 Ushuaia (flight)\n"
        ),
        photos=PATAGONIA_PHOTOS,
    ),
    TripSpec(
        slug="rio-weekend",
        title="Rio de Janeiro Weekend",
        tagline="Ipanema → Corcovado → Sugarloaf · Coastal city highlights",
        recommended_theme="clean-light",
        default_layouts=("polaroid-stack", "editorial-grid", "hero-strip"),
        date_label="Sep 19 – Sep 21, 2025",
        quick_itinerary=(
            "Sep 19 Ipanema\n"
            "Sep 20 Christ the Redeemer (car)\n"
            "Sep 20-21 Sugarloaf & Urca (car)\n"
        ),
        photos=RIO_PHOTOS,
    ),
]


# ---------------------------------------------------------------------------
# Pure-Python EXIF 2.3 APP1 Binary Builder (Supports Any Timezone & N/S/E/W)
# ---------------------------------------------------------------------------

def _to_dms_rationals(decimal_deg: float) -> list[tuple[int, int]]:
    abs_val = abs(decimal_deg)
    deg = int(abs_val)
    rem_min = (abs_val - deg) * 60.0
    minute = int(rem_min)
    sec = (rem_min - minute) * 60.0
    sec_num = int(round(sec * 10000))
    return [(deg, 1), (minute, 1), (sec_num, 10000)]


def _format_utc_offset(dt: datetime) -> bytes:
    offset = dt.utcoffset() or timedelta(0)
    total_minutes = int(offset.total_seconds() // 60)
    sign = "+" if total_minutes >= 0 else "-"
    abs_min = abs(total_minutes)
    hh, mm = divmod(abs_min, 60)
    return f"{sign}{hh:02d}:{mm:02d}\x00".encode("ascii")


def _pack_ifd(entries: list[tuple[int, int, int, bytes]], base_offset: int) -> bytes:
    entries = sorted(entries, key=lambda e: e[0])
    num_entries = len(entries)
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
                extra_data.append(0)

    ifd_parts.append(struct.pack(">I", 0))
    return b"".join(ifd_parts) + bytes(extra_data)


def _ifd_total_size(entries: list[tuple[int, int, int, bytes]]) -> int:
    size = 2 + 12 * len(entries) + 4
    for _, _, _, raw_bytes in entries:
        if len(raw_bytes) > 4:
            size += len(raw_bytes) + (len(raw_bytes) % 2)
    return size


def build_exif_app1_segment(spec: PhotoSpec, include_gps: bool) -> bytes:
    dt_local = datetime.fromisoformat(spec.taken_at_iso)
    dt_utc = dt_local.astimezone(timezone.utc)
    dt_exif_str = dt_local.strftime("%Y:%m:%d %H:%M:%S").encode("ascii") + b"\x00"
    offset_str = _format_utc_offset(dt_local)
    make_bytes = spec.camera_make.encode("ascii") + b"\x00"
    model_bytes = spec.camera_model.encode("ascii") + b"\x00"

    exif_entries: list[tuple[int, int, int, bytes]] = [
        (0x9000, 7, 4, b"0232"),
        (0x9003, 2, len(dt_exif_str), dt_exif_str),
        (0x9004, 2, len(dt_exif_str), dt_exif_str),
        (0x9010, 2, len(offset_str), offset_str),
        (0x9011, 2, len(offset_str), offset_str),
        (0x9012, 2, len(offset_str), offset_str),
        (0x920A, 5, 1, struct.pack(">II", 680, 100)),
    ]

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
            (0x0000, 1, 4, b"\x02\x03\x00\x00"),
            (0x0001, 2, 2, lat_ref),
            (0x0002, 5, 3, lat_dms),
            (0x0003, 2, 2, lng_ref),
            (0x0004, 5, 3, lng_dms),
            (0x0005, 1, 1, alt_ref),
            (0x0006, 5, 1, alt_val),
            (0x0007, 5, 3, gps_time),
            (0x001D, 2, len(gps_date), gps_date),
        ]

    ifd0_base = 8
    placeholder_ifd0: list[tuple[int, int, int, bytes]] = [
        (0x010F, 2, len(make_bytes), make_bytes),
        (0x0110, 2, len(model_bytes), model_bytes),
        (0x0112, 3, 1, struct.pack(">H", 1)),
        (0x0132, 2, len(dt_exif_str), dt_exif_str),
        (0x8769, 4, 1, struct.pack(">I", 0)),
    ]
    if include_gps:
        placeholder_ifd0.append((0x8825, 4, 1, struct.pack(">I", 0)))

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
        if marker == 0xDA:
            out.extend(jpeg_bytes[pos:])
            break
        if marker in (0xD8, 0xD9) or (0xD0 <= marker <= 0xD7):
            out.extend(jpeg_bytes[pos : pos + 2])
            pos += 2
            continue
        seg_len = struct.unpack(">H", jpeg_bytes[pos + 2 : pos + 4])[0]
        if marker != 0xE1:
            out.extend(jpeg_bytes[pos : pos + 2 + seg_len])
        pos += 2 + seg_len

    return bytes(out)


def render_clean_jpeg(src_path: Path, width: int, height: int, crop_burst: bool) -> bytes:
    cmd = ["convert", str(src_path)]
    if crop_burst:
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



def build_takeout_sidecar(spec: PhotoSpec) -> dict[str, Any]:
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
        "googlePhotosOrigin": {"mobileUpload": {"deviceType": "ANDROID_PHONE"}},
    }


def resolve_source_jpeg(trip_slug: str, spec: PhotoSpec) -> bytes:
    """
    Prefer raw generated images in mock-data/sources/; otherwise read canonical
    committed JPEGs losslessly so regeneration works cleanly on a fresh clone.
    """
    raw_path = SOURCES_DIR / spec.source_name
    if raw_path.exists():
        return render_clean_jpeg(raw_path, spec.width, spec.height, spec.crop_burst)

    trip_exif = TRIPS_DIR / trip_slug / "photos-with-exif" / spec.filename
    if trip_exif.exists():
        return trip_exif.read_bytes()

    legacy_japan = MOCK_DIR / "photos-with-exif" / spec.filename
    if trip_slug == "japan-autumn" and legacy_japan.exists():
        return legacy_japan.read_bytes()

    raise FileNotFoundError(
        f"Missing source image for {trip_slug}/{spec.filename} (checked {raw_path}, {trip_exif})"
    )


def main() -> None:
    # Pre-read all source JPEGs into memory before writing output folders
    loaded_by_trip: dict[str, dict[str, bytes]] = {}
    for trip in TRIPS:
        loaded_by_trip[trip.slug] = {
            spec.filename: resolve_source_jpeg(trip.slug, spec) for spec in trip.photos
        }

    TRIPS_DIR.mkdir(parents=True, exist_ok=True)

    # 1. Build per-trip artifacts under mock-data/trips/<slug>/
    catalog_manifest: list[dict[str, Any]] = []
    for trip in TRIPS:
        tdir = TRIPS_DIR / trip.slug
        exif_dir = tdir / "photos-with-exif"
        nogps_dir = tdir / "photos-no-gps"

        for d in (exif_dir, nogps_dir):
            if d.exists():
                shutil.rmtree(d)
            d.mkdir(parents=True, exist_ok=True)

        for spec in trip.photos:
            base_jpeg = loaded_by_trip[trip.slug][spec.filename]
            (exif_dir / spec.filename).write_bytes(
                inject_exif_into_jpeg(base_jpeg, build_exif_app1_segment(spec, include_gps=True))
            )
            (nogps_dir / spec.filename).write_bytes(
                inject_exif_into_jpeg(base_jpeg, build_exif_app1_segment(spec, include_gps=False))
            )

        # Album ZIP (full EXIF GPS inside JPEGs)
        album_zip = tdir / "album.zip"
        with zipfile.ZipFile(album_zip, "w", compression=zipfile.ZIP_STORED) as zf:
            for spec in trip.photos:
                zf.write(exif_dir / spec.filename, arcname=f"{trip.title}/{spec.filename}")

        # Takeout ZIP (no-GPS JPEGs + `.supplemental-metadata.json` sidecars)
        takeout_zip = tdir / "takeout.zip"
        with zipfile.ZipFile(takeout_zip, "w", compression=zipfile.ZIP_DEFLATED) as zf:
            for spec in trip.photos:
                arc = f"Takeout/Google Photos/{trip.title}/{spec.filename}"
                zf.write(nogps_dir / spec.filename, arcname=arc)
                zf.writestr(
                    f"{arc}.supplemental-metadata.json",
                    json.dumps(build_takeout_sidecar(spec), indent=2),
                )

        # Per-trip quick itinerary
        (tdir / "quick-itinerary.txt").write_text(trip.quick_itinerary, encoding="utf-8")

        # Preserve legacy top-level Japan paths for backwards compatibility
        if trip.slug == "japan-autumn":
            shutil.copy2(album_zip, MOCK_DIR / "google-photos-album.zip")
            shutil.copy2(takeout_zip, MOCK_DIR / "google-takeout-sample.zip")
            (MOCK_DIR / "quick-itinerary.txt").write_text(trip.quick_itinerary, encoding="utf-8")
            legacy_nogps = MOCK_DIR / "photos-no-gps"
            if legacy_nogps.exists():
                shutil.rmtree(legacy_nogps)
            shutil.copytree(nogps_dir, legacy_nogps)
            legacy_exif = MOCK_DIR / "photos-with-exif"
            if legacy_exif.exists():
                shutil.rmtree(legacy_exif)
            shutil.copytree(exif_dir, legacy_exif)

        unique_stops = []
        seen_stops = set()
        for p_spec in trip.photos:
            if p_spec.stop_id not in seen_stops:
                seen_stops.add(p_spec.stop_id)
                unique_stops.append(p_spec.stop_name)

        trip_meta = {
            "slug": trip.slug,
            "title": trip.title,
            "tagline": trip.tagline,
            "dateLabel": trip.date_label,
            "recommendedTheme": trip.recommended_theme,
            "defaultLayouts": list(trip.default_layouts),
            "stopNames": unique_stops,
            "photoCount": len(trip.photos),
            "coverFilename": trip.photos[0].filename,
            "filenames": [p_spec.filename for p_spec in trip.photos],
        }
        (tdir / "metadata.json").write_text(
            json.dumps(trip_meta, indent=2, ensure_ascii=False) + "\n", encoding="utf-8"
        )
        catalog_manifest.append(trip_meta)
        print(
            f"  ✓ {trip.slug:20s} | {len(trip.photos):2d} photos | "
            f"album.zip {album_zip.stat().st_size // 1024} KB | "
            f"stops: {' → '.join(unique_stops)}"
        )

    # 2. Write combined catalog + ground-truth expectations JSON
    ground_truth = {
        "tripTitle": "Autumn in Japan 2025",
        "trips": catalog_manifest,
        # Preserve top-level Japan photo specs for backward compatibility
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
            }
            for s in JAPAN_PHOTOS
        ],
        "allPhotosByTrip": {
            trip.slug: [
                {
                    "filename": s.filename,
                    "stopId": s.stop_id,
                    "stopName": s.stop_name,
                    "takenAtIso": s.taken_at_iso,
                    "lat": s.lat,
                    "lng": s.lng,
                    "width": s.width,
                    "height": s.height,
                    "isBurstDuplicate": s.crop_burst,
                }
                for s in trip.photos
            ]
            for trip in TRIPS
        },
    }
    (MOCK_DIR / "expected-ground-truth.json").write_text(
        json.dumps(ground_truth, indent=2, ensure_ascii=False) + "\n", encoding="utf-8"
    )
    print(f"Generated 4 mock trips ({sum(len(t.photos) for t in TRIPS)} photos) cleanly.")


if __name__ == "__main__":
    main()
