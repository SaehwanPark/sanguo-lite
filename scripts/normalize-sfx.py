#!/usr/bin/env python3
"""Bring short effects to a common RMS level and verify decoded MP3 loudness and peak."""
import argparse
import json
import re
from pathlib import Path
import subprocess

TARGET_RMS_DB = -19.0
RMS_TOLERANCE_DB = 3.0
TRUE_PEAK_LIMIT_DB = -1.0
COMPRESSOR = "acompressor=threshold=0.12:ratio=3:attack=1:release=25"


def ffmpeg(path, filters, *output):
    return subprocess.run(
        ["ffmpeg", "-nostdin", "-hide_banner", "-y", "-i", str(path), "-af", filters, *output],
        check=True, text=True, capture_output=True,
    ).stderr


def rms(path, prefix="anull"):
    summary = ffmpeg(path, f"{prefix},volumedetect", "-f", "null", "-")
    return float(re.search(r"mean_volume:\s+(-?\d+(?:\.\d+)?) dB", summary).group(1))


def true_peak(path):
    summary = ffmpeg(path, "loudnorm=I=-19:TP=-1:LRA=11:print_format=json", "-f", "null", "-")
    start = summary.rfind("{")
    end = summary.rfind("}")
    if start < 0 or end < start:
        raise RuntimeError(f"No true-peak measurement for {path}.")
    return float(json.loads(summary[start:end + 1])["input_tp"])


def normalize(source, target):
    gain = TARGET_RMS_DB - rms(source, COMPRESSOR)
    filters = f"{COMPRESSOR},volume={gain:.2f}dB,alimiter=limit=0.71:attack=1:release=30:level=0:latency=1"
    ffmpeg(source, filters, "-ar", "44100", "-ac", "1", "-b:a", "128k", str(target))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--directory", type=Path, default=Path("packages/web/public/audio/sfx"))
    parser.add_argument("--source", type=Path, help="Optional source directory with same-name MP3 or WAV masters.")
    args = parser.parse_args()
    if args.source is not None:
        args.directory.mkdir(parents=True, exist_ok=True)
        inputs = sorted({source.stem: source for source in sorted(args.source.iterdir()) if source.suffix in (".mp3", ".wav")}.values())
        for source in inputs:
            target = args.directory / f"{source.stem}.mp3"
            if source.resolve() == target.resolve():
                parser.error("Source and output files must be distinct.")
            normalize(source, target)
    assets = sorted(args.directory.glob("*.mp3"))
    if not assets:
        parser.error("No effects found.")
    failed = []
    for path in assets:
        level, peak = rms(path), true_peak(path)
        print(f"{path.name:<23} {level:>5.1f} dBFS RMS  {peak:>5.1f} dBTP")
        if abs(level - TARGET_RMS_DB) > RMS_TOLERANCE_DB or peak > TRUE_PEAK_LIMIT_DB:
            failed.append(path.name)
    if failed:
        parser.error("Effects outside the loudness or peak limits: " + ", ".join(failed))


if __name__ == "__main__":
    main()
