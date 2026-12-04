#!/usr/bin/env python3
"""Render the original SanGuo Lite music and effects to WAV masters and MP3."""
import argparse
from array import array
import math
from pathlib import Path
import random
import subprocess
import wave

RATE = 24_000
TAU = 2 * math.pi

# Four-beat bars. A tuple is (beat position, pentatonic degree, duration).
PHRASES = {
    "title": [
        [(0, 0, 1), (1, 2, 1), (2, 4, 1.65)],
        [(0, 3, 1.2), (1.5, 2, .75), (3, 0, .85)],
        [(0, 1, 1), (1, 3, 1), (2.5, 5, 1.25)],
        [(0, 4, 1), (1.25, 2, 1), (2.8, 0, .95)],
    ],
    "strategy": [
        [(0, 0, 1.5), (2, 3, 1.1)], [(0, 2, 1.9)],
        [(1, 1, .8), (2.3, 2, 1.4)], [(0, 4, .8), (2, 0, 1.35)],
    ],
    "diplomacy": [
        [(0, -1, 2.3), (3, 1, .7)], [(0, 2, 2.8)],
        [(0, 0, 1.6), (2.4, -2, 1.2)], [(0, -1, 1.4), (2, 0, 1.5)],
    ],
    "battle": [
        [(0, 0, .65), (.75, 2, .4), (1.5, 3, .45), (2.5, 4, .8)],
        [(0, 3, .6), (1, 2, .55), (2.4, 1, .4), (3, 2, .65)],
        [(0, 0, .55), (.65, 1, .45), (1.5, 3, .58), (2.8, 5, .9)],
        [(0, 4, .6), (.8, 3, .65), (2, 1, .5), (2.8, 0, .9)],
    ],
}
THEMES = {
    "title": (84, 24, 62, [0, 2, 4, 7, 9]),
    "strategy": (72, 20, 57, [0, 2, 4, 7, 9]),
    "diplomacy": (72, 20, 52, [0, 2, 3, 7, 10]),
    "battle": (108, 28, 55, [0, 2, 3, 7, 10]),
}
LOOP_ORDER = (0, 1, 2, 3, 0, 1, 3, 2, 1, 2, 0, 3, 2, 1, 0, 3, 1, 0, 2, 3, 0, 2, 1, 3, 2, 1, 0, 3)

def midi(note):
    return 440 * (2 ** ((note - 69) / 12))

def pentatonic(root, scale, degree):
    octave, index = divmod(degree, len(scale))
    return root + 12 * octave + scale[index]

class Score:
    def __init__(self, seconds, seed=73):
        self.samples = array("f", [0]) * round(seconds * RATE)
        self.noise = random.Random(seed)

    def play(self, start, duration, note, level, timbre):
        start_index = round(start * RATE)
        length = min(round(duration * RATE), len(self.samples) - start_index)
        omega = TAU * midi(note)
        previous_noise = 0
        for n in range(max(0, length)):
            t = n / RATE
            time_left = (length - n) / RATE
            attack = min(1, t / (.055 if timbre == "flute" else .012))
            release = min(1, time_left / (.21 if timbre == "flute" else .07))
            phase = omega * t
            if timbre == "flute":
                phase += .85 * math.sin(TAU * 4.55 * t) * min(1, t)
                tone = .81 * math.sin(phase) + .17 * math.sin(phase * 2) + .04 * math.sin(phase * 3)
            elif timbre == "drum":
                previous_noise = .75 * previous_noise + .25 * self.noise.uniform(-1, 1)
                tone = (.84 * math.sin(phase + 3 * (1 - math.exp(-13 * t))) + .23 * previous_noise) * math.exp(-8.5 * t)
            elif timbre == "bell":
                tone = (.65 * math.sin(phase) + .24 * math.sin(phase * 2.41) + .1 * math.sin(phase * 3.04)) * math.exp(-4 * t)
            else:
                tone = (.62 * math.sin(phase) + .25 * math.sin(phase * 2) + .14 * math.sin(phase * 3) + .05 * math.sin(phase * 5)) * math.exp(-2.8 * t)
            self.samples[start_index + n] += level * attack * release * tone

    def export(self, name, masters, assets):
        wav = masters / (name + ".wav")
        last = len(self.samples)
        pcm = array("h", (round(32_767 * math.tanh(value) * min(1, n / 600, (last - n) / 1400))
                          for n, value in enumerate(self.samples)))
        with wave.open(str(wav), "wb") as master:
            master.setnchannels(1)
            master.setsampwidth(2)
            master.setframerate(RATE)
            master.writeframes(pcm.tobytes())
        target = assets / (name + ".mp3")
        subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", str(wav),
                        "-c:a", "libmp3lame", "-b:a", "64k", str(target)], check=True)

def theme(name):
    tempo, bars, root, scale = THEMES[name]
    beat = 60 / tempo
    score = Score(bars * 4 * beat)
    for bar in range(bars):
        start = bar * 4 * beat
        phrase = LOOP_ORDER[bar]
        intensity = 1.12 if 8 <= bar < 14 else .92
        for offset, degree, length in PHRASES[name][phrase]:
            note = pentatonic(root, scale, degree)
            score.play(start + offset * beat, length * beat, note, .18 * intensity, "flute" if name != "battle" else "pluck")
            if name in ("title", "strategy"):
                score.play(start + offset * beat + .17, length * beat * .7, note - 12, .062, "pluck")
        harmony = (0, -1, -2, -1)[phrase]
        score.play(start, 2.7 * beat, pentatonic(root - 12, scale, harmony), .107, "pluck")
        if name != "diplomacy":
            score.play(start + 2 * beat, 1.7 * beat, pentatonic(root - 12, scale, harmony + 2), .069, "pluck")
        if name == "battle":
            for offset, accent in ((0, 1.0), (1.25, .55), (2, .8), (3.1, .5)):
                score.play(start + offset * beat, .48, 36 if offset % 2 == 0 else 43, .24 * accent, "drum")
        elif name == "diplomacy" and bar % 2 == 1:
            score.play(start + 2.55 * beat, .7, root + 19, .067, "bell")
    return score

def ending(victory):
    score = Score(8)
    melody = (62, 66, 69, 74, 76, 74) if victory else (64, 62, 59, 55, 52, 50)
    for index, note in enumerate(melody):
        score.play(index * .86 + .2, 1.45 if index < 5 else 3.2, note, .22, "flute")
        score.play(index * .86 + .16, 1.35, note - 12, .11, "pluck")
    score.play(.08, 1.8, 36, .28 if victory else .12, "drum")
    score.play(4.45, 2.8, melody[-1] + 12, .125, "bell")
    return score

EFFECTS = {
    "select":[(0, .1, 82, .25, "pluck")],
    "confirm":[(0, .16, 69, .22, "bell"),(.055, .19, 76, .19, "bell")],
    "reject":[(0, .22, 50, .23, "pluck"),(.08, .18, 46, .22, "pluck")],
    "event":[(0, .43, 74, .23, "bell"),(.14,.45,81,.18,"bell")],
    "move":[(0,.16,42,.24,"drum"),(.07,.17,45,.17,"drum")],
    "attack":[(0,.26,37,.33,"drum"),(.018,.16,74,.14,"bell")],
    "enemy-start":[(0,.28,40,.25,"drum"),(.18,.28,50,.15,"pluck")],
    "enemy-march":[(0,.22,43,.25,"drum"),(.12,.25,40,.26,"drum"),(.25,.25,46,.16,"pluck")],
    "enemy-response":[(0,.20,47,.23,"drum"),(.06,.24,55,.18,"pluck")],
    "enemy-end":[(0,.29,57,.17,"bell"),(.07,.34,62,.18,"bell")],
}

SEMANTIC_EFFECTS = {
    "result-positive": [(0, .30, 67, .27, "pluck"), (.13, .30, 74, .25, "bell")],
    "result-negative": [(0, .24, 55, .26, "pluck"), (.15, .31, 49, .24, "pluck")],
    "decision-request": [(0, .27, 69, .25, "bell"), (.17, .34, 69, .23, "bell"), (.33, .39, 76, .22, "bell")],
    "battle-victory": [(0, .23, 55, .27, "drum"), (.07, .34, 67, .27, "pluck"), (.22, .37, 71, .25, "pluck"), (.36, .44, 74, .25, "bell")],
    "battle-defeat": [(0, .31, 48, .27, "drum"), (.12, .38, 65, .24, "pluck"), (.31, .47, 53, .23, "bell")],
    "city-captured": [(0, .30, 60, .25, "bell"), (.42, .54, 72, .29, "bell"), (.45, .49, 76, .17, "pluck")],
    "city-lost": [(0, .34, 60, .29, "bell"), (.44, .47, 48, .28, "bell"), (.5, .44, 55, .17, "pluck")],
}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--assets", type=Path, required=True)
    parser.add_argument("--masters", type=Path, required=True)
    parser.add_argument("--semantic-effects-only", action="store_true")
    paths = parser.parse_args()
    for directory in (paths.assets, paths.masters):
        directory.mkdir(parents=True, exist_ok=True)
    if not paths.semantic_effects_only:
        for name in THEMES:
            theme(name).export(name, paths.masters, paths.assets)
        for name in ("victory", "defeat"):
            ending(name == "victory").export(name, paths.masters, paths.assets)
    effects = SEMANTIC_EFFECTS if paths.semantic_effects_only else {**EFFECTS, **SEMANTIC_EFFECTS}
    for name, notes in effects.items():
        score = Score(max(offset + length for offset, length, *_ in notes) + .08)
        for note in notes:
            score.play(*note)
        score.export(name, paths.masters, paths.assets)

if __name__ == "__main__":
    main()
