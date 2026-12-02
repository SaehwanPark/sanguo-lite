#!/usr/bin/env python3
"""Preprocess and normalize CC-BY-4.0 / CC0 audio assets for SanGuo Lite.

Normalizes sample rates (44.1 kHz), trims leading/trailing silence (ensuring 0 ms
onset on UI select cues), applies EBU R128 loudness normalization (-16 LUFS for
SFX, -18 LUFS for BGM), and encodes 128 kbps MP3 targets within bundle budgets.
"""
from __future__ import annotations

import argparse
import json
from pathlib import Path
import subprocess
import sys


TARGET_SAMPLE_RATE = 44_100
SFX_LUFS = -16.0
BGM_LUFS = -18.0
TRUE_PEAK_DB = -1.5
TARGET_LRA = 11.0
BITRATE = "128k"


def run(cmd: list[str]) -> subprocess.CompletedProcess[str]:
    return subprocess.run(cmd, check=True, text=True, capture_output=True)


def measure_loudnorm(input_path: Path, filter_prefix: str, target_lufs: float, channels: int) -> dict[str, str]:
    chain = f"{filter_prefix},loudnorm=I={target_lufs}:TP={TRUE_PEAK_DB}:LRA={TARGET_LRA}:print_format=json"
    result = subprocess.run(
        [
            "ffmpeg",
            "-y",
            "-hide_banner",
            "-i",
            str(input_path),
            "-af",
            chain,
            "-ar",
            str(TARGET_SAMPLE_RATE),
            "-ac",
            str(channels),
            "-f",
            "null",
            "-",
        ],
        check=True,
        text=True,
        capture_output=True,
    )
    stderr = result.stderr
    start = stderr.rfind("{")
    end = stderr.rfind("}")
    if start == -1 or end == -1:
        raise RuntimeError(f"Failed to parse loudnorm stats for {input_path}")
    return json.loads(stderr[start : end + 1])


def is_finite_number(raw: str) -> bool:
    try:
        value = float(raw)
    except ValueError:
        return False
    return value == value and abs(value) != float("inf")


def measure_volumedetect(input_path: Path, filter_prefix: str, channels: int) -> tuple[float, float]:
    chain = f"{filter_prefix},volumedetect" if filter_prefix != "anull" else "volumedetect"
    result = subprocess.run(
        [
            "ffmpeg",
            "-y",
            "-hide_banner",
            "-i",
            str(input_path),
            "-af",
            chain,
            "-ar",
            str(TARGET_SAMPLE_RATE),
            "-ac",
            str(channels),
            "-f",
            "null",
            "-",
        ],
        check=True,
        text=True,
        capture_output=True,
    )
    max_db = -1.5
    mean_db = -18.0
    for line in result.stderr.splitlines():
        if "max_volume:" in line:
            max_db = float(line.split("max_volume:")[1].strip().split()[0])
        elif "mean_volume:" in line:
            mean_db = float(line.split("mean_volume:")[1].strip().split()[0])
    return mean_db, max_db


def preprocess_track(
    *,
    source: Path,
    output: Path,
    mode: str,
    start_sec: float = 0.0,
    max_duration: float | None = None,
    fade_out_sec: float = 0.0,
    start_threshold_db: float = -48.0,
    end_threshold_db: float = -55.0,
    trim_silence: bool = True,
) -> dict[str, object]:
    """Preprocess one SFX or BGM track with silence trimming and loudness normalization."""
    output.parent.mkdir(parents=True, exist_ok=True)
    channels = 1 if mode == "sfx" else 2
    target_lufs = SFX_LUFS if mode == "sfx" else BGM_LUFS

    filters: list[str] = []
    if start_sec > 0 or max_duration is not None:
        trim_parts = [f"start={start_sec}"]
        if max_duration is not None:
            trim_parts.append(f"duration={max_duration}")
        filters.append(f"atrim={':'.join(trim_parts)},asetpts=PTS-STARTPTS")

    if trim_silence:
        filters.append(
            f"silenceremove=start_periods=1:start_duration=0:start_threshold={start_threshold_db}dB:detection=peak"
        )
        filters.append(
            f"areverse,silenceremove=start_periods=1:start_duration=0:start_threshold={end_threshold_db}dB:detection=peak,areverse"
        )

    if fade_out_sec > 0 and max_duration is not None:
        fade_start = max(0.0, max_duration - fade_out_sec)
        filters.append(f"afade=t=out:st={fade_start:.3f}:d={fade_out_sec:.3f}")

    prefix = ",".join(filters) if filters else "anull"
    stats = measure_loudnorm(source, prefix, target_lufs, channels)

    if is_finite_number(stats["input_i"]) and is_finite_number(stats["target_offset"]):
        loudnorm_pass2 = (
            f"loudnorm=I={target_lufs}:TP={TRUE_PEAK_DB}:LRA={TARGET_LRA}"
            f":measured_I={stats['input_i']}"
            f":measured_LRA={stats['input_lra']}"
            f":measured_TP={stats['input_tp']}"
            f":measured_thresh={stats['input_thresh']}"
            f":offset={stats['target_offset']}"
            f":linear=true"
        )
        full_chain = f"{prefix},{loudnorm_pass2}" if prefix != "anull" else loudnorm_pass2
    else:
        # Short transient SFX (<400ms EBU R128 gating window) use peak-safe RMS gain.
        mean_db, max_db = measure_volumedetect(source, prefix, channels)
        gain_db = min(TRUE_PEAK_DB - max_db, target_lufs - mean_db)
        norm_filter = f"volume={gain_db:.2f}dB,alimiter=limit=0.84:attack=1:release=25"
        full_chain = f"{prefix},{norm_filter}" if prefix != "anull" else norm_filter

    run(
        [
            "ffmpeg",
            "-y",
            "-hide_banner",
            "-loglevel",
            "error",
            "-i",
            str(source),
            "-af",
            full_chain,
            "-ar",
            str(TARGET_SAMPLE_RATE),
            "-ac",
            str(channels),
            "-c:a",
            "libmp3lame",
            "-b:a",
            BITRATE,
            "-map_metadata",
            "-1",
            str(output),
        ]
    )

    probe = run(
        [
            "ffprobe",
            "-v",
            "error",
            "-show_entries",
            "format=duration,size,bit_rate",
            "-of",
            "json",
            str(output),
        ]
    )
    meta = json.loads(probe.stdout)["format"]
    return {
        "output": str(output),
        "duration": round(float(meta["duration"]), 3),
        "sizeBytes": int(meta["size"]),
        "inputLufs": stats["input_i"],
        "targetLufs": target_lufs,
    }


def main() -> int:
    parser = argparse.ArgumentParser(description="Preprocess SFX/BGM audio for SanGuo Lite.")
    subparsers = parser.add_subparsers(dest="command", required=True)

    single = subparsers.add_parser("single", help="Normalize a single audio file.")
    single.add_argument("--input", type=Path, required=True)
    single.add_argument("--output", type=Path, required=True)
    single.add_argument("--mode", choices=("sfx", "bgm"), required=True)
    single.add_argument("--start", type=float, default=0.0)
    single.add_argument("--duration", type=float, default=None)
    single.add_argument("--fade-out", type=float, default=0.0)
    single.add_argument("--start-threshold", type=float, default=-48.0)
    single.add_argument("--no-trim-silence", action="store_true")

    batch = subparsers.add_parser("batch", help="Process a JSON recipe list of tracks.")
    batch.add_argument("--recipe", type=Path, required=True)
    batch.add_argument("--source-root", type=Path, required=True)
    batch.add_argument("--output-root", type=Path, required=True)

    args = parser.parse_args()
    if args.command == "single":
        info = preprocess_track(
            source=args.input,
            output=args.output,
            mode=args.mode,
            start_sec=args.start,
            max_duration=args.duration,
            fade_out_sec=args.fade_out,
            start_threshold_db=args.start_threshold,
            trim_silence=not args.no_trim_silence,
        )
        print(json.dumps(info, ensure_ascii=False, indent=2))
        return 0

    recipe = json.loads(args.recipe.read_text(encoding="utf-8"))
    results = []
    total_bgm_bytes = 0
    for item in recipe:
        info = preprocess_track(
            source=args.source_root / item["source"],
            output=args.output_root / item["output"],
            mode=item["mode"],
            start_sec=float(item.get("start", 0.0)),
            max_duration=item.get("duration"),
            fade_out_sec=float(item.get("fadeOut", 0.0)),
            start_threshold_db=float(item.get("startThreshold", -48.0)),
            trim_silence=bool(item.get("trimSilence", True)),
        )
        if item["mode"] == "bgm":
            total_bgm_bytes += int(info["sizeBytes"])
        results.append(info)
    print(json.dumps({"tracks": results, "totalBgmMB": round(total_bgm_bytes / (1024 * 1024), 2)}, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
