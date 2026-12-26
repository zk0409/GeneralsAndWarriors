"""Offline, newly composed loop music and game audio. Pure Python, no source samples."""
from __future__ import annotations

import math
import random
import struct
import wave
from array import array
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "public/audio"
RATE = 22050

SCORES = {
    "main_menu": {
        "tempo": 78,
        "scale": [0, 2, 3, 7, 9, 10, 12, 14, 15, 19, 21, 22, 24],
        "roots": [38, 45, 41, 36, 43, 38, 34, 38],
        "lead": [None, 7, 9, 12, 10, 9, 7, None, 3, 7, 10, 12, 14, 12, 9, 7,
                 None, 7, 9, 12, 15, 14, 12, 9, 7, 9, 10, 9, 7, 3, 5, None,
                 7, 10, 12, 19, 17, 15, 14, 12, 9, 12, 14, 12, 10, 7, 9, None,
                 7, 9, 12, 10, 9, 7, 3, 5, 7, 5, 3, None, 2, 5, 7, None],
        "lead_division": 2,
        "pad": "harp",
        "title": "原创奇幻主题 · 烽火初临",
    },
    "overworld": {
        "tempo": 86,
        "scale": [0, 2, 5, 7, 9, 12, 14, 17, 19, 21, 24],
        "roots": [43, 38, 41, 36, 43, 47, 45, 43],
        "lead": [None, 5, 7, None, 9, 7, 5, 2, None, 7, 9, 12, 9, 7, None, 5,
                 5, 7, 9, None, 12, 9, 7, 5, 2, 5, 7, 5, None, 2, None, None,
                 5, 7, 9, 12, 14, 12, 9, 7, None, 9, 12, 9, 7, 5, 2, None,
                 7, 5, 2, None, 5, 7, 9, 7, 5, 2, None, 5, 7, 9, 7, None],
        "lead_division": 2,
        "pad": "flute",
        "title": "原创奇幻主题 · 道途与山河",
    },
    "battle": {
        "tempo": 104,
        "scale": [0, 1, 5, 7, 8, 12, 13, 17, 19, 20, 24],
        "roots": [38, 38, 41, 38, 36, 41, 43, 38],
        "lead": [0, None, 7, None, 8, 7, 5, None, 0, 5, 8, 12, 8, 7, 5, None,
                 0, 7, 12, 13, 12, 8, 7, 5, 1, 5, 8, 12, 13, 12, 8, None,
                 0, None, 7, 8, 12, 13, 12, 8, 7, 8, 7, 5, 1, 5, 7, None,
                 0, 5, 8, 7, 5, 1, 0, None, 7, 8, 12, 8, 7, 5, 0, None],
        "lead_division": 2,
        "pad": "horn",
        "title": "原创奇幻主题 · 铁骑交锋",
    },
}


def hz(note: int) -> float:
    return 440 * 2 ** ((note - 69) / 12)


def add_voice(left: array, right: array, start: float, duration: float, frequency: float,
              amplitude: float, pan: float, voice: str, wobble: float = 0) -> None:
    """Synthesize a newly authored envelope and harmonic profile directly into the stereo mix."""
    begin = max(0, int(start * RATE))
    end = min(len(left), int((start + duration) * RATE))
    if end <= begin:
        return
    length = max(1, end - begin)
    fade_in = min(0.18 if voice == "pad" else 0.014, duration * 0.34)
    fade_out = min(0.36 if voice == "pad" else 0.26 if voice == "plucked" else 0.16, duration * 0.44)
    fade_a = max(1, int(fade_in * RATE))
    fade_b = max(1, int(fade_out * RATE))
    cycle = math.tau * frequency / RATE
    vibrato_rate = math.tau * (4.1 if voice == "pad" else 5.15 if voice == "lead" else 0.0) / RATE
    pan_left = math.sqrt((1 - pan) * 0.5)
    pan_right = math.sqrt((1 + pan) * 0.5)
    for index in range(length):
        if index < fade_a:
            envelope = 0.5 - 0.5 * math.cos(math.pi * index / fade_a)
        elif index >= length - fade_b:
            envelope = 0.5 - 0.5 * math.cos(math.pi * (length - index) / fade_b)
        else:
            envelope = 1.0
        t = index / RATE
        vibrato = 1 + wobble * math.sin(vibrato_rate * index)
        # Phase modulation is bounded; frequency vibrato should never grow with note duration.
        phase = cycle * index + wobble * 12 * math.sin(vibrato_rate * index)
        if voice == "plucked":
            envelope *= math.exp(-4.0 * t / max(.15, duration))
            sample = math.sin(phase) + .22 * math.sin(phase * 2.76) + .08 * math.sin(phase * 5.12)
        elif voice == "pad":
            sample = math.sin(phase) + .34 * math.sin(phase * 2.006) + .12 * math.sin(phase * 3.003)
        elif voice == "horn":
            sample = .72 * math.sin(phase) + .31 * math.sin(phase * 2) + .2 * math.sin(phase * 3) + .1 * math.sin(phase * 4)
        elif voice == "flute":
            sample = math.sin(phase) + .17 * math.sin(phase * 2.01) + .07 * math.sin(phase * 3.04)
        elif voice == "metal":
            envelope *= math.exp(-t * 16)
            sample = (math.sin(phase) + .57 * math.sin(phase * 2.756) + .35 * math.sin(phase * 5.404)
                      + .21 * math.sin(phase * 8.93))
        elif voice == "vowel":
            envelope *= .82 + .18 * math.sin(math.tau * 26 * t)
            phase = cycle * index + 2.2 * math.sin(math.tau * 1.6 * t)
            sample = 0
            for harmonic in range(1, 12):
                hertz = frequency * harmonic
                formant = .09 + math.exp(-((hertz - 710) / 220) ** 2) * .58 + math.exp(-((hertz - 1200) / 310) ** 2) * .22
                sample += math.sin(phase * harmonic) * formant / harmonic ** .55
        else:
            sample = math.sin(phase) + .22 * math.sin(phase * 2.005) + .1 * math.sin(phase * 3.01)
        value = sample * amplitude * envelope
        left[begin + index] += value * pan_left
        right[begin + index] += value * pan_right


def add_noise(left: array, right: array, start: float, duration: float, amplitude: float,
              lowpass: float, highpass: float = 0, decay: float = 5, pan: float = 0,
              seed: int = 1) -> None:
    randomizer = random.Random(seed)
    begin = round(start * RATE)
    size = min(round(duration * RATE), len(left) - begin)
    low = high = 0.0
    alpha_low = 1 - math.exp(-math.tau * lowpass / RATE)
    alpha_high = 1 - math.exp(-math.tau * highpass / RATE) if highpass else 0
    for index in range(max(0, size)):
        white = randomizer.uniform(-1, 1)
        low += alpha_low * (white - low)
        high += alpha_high * (low - high)
        envelope = min(1, index / max(1, RATE * .002)) * math.exp(-decay * index / size)
        fade = min(1, (size - index) / max(1, RATE * .008))
        value = (low - high) * envelope * fade * amplitude
        left[begin + index] += value * math.sqrt((1 - pan) * .5)
        right[begin + index] += value * math.sqrt((1 + pan) * .5)


def circular_room(left: array, right: array, amount: float) -> None:
    # Circular early reflections carry the last bar naturally into the first at every loop.
    dry_left, dry_right = array("f", left), array("f", right)
    reflections = [(.073, .31), (.137, .24), (.211, .19), (.307, .13), (.431, .09), (.619, .055)]
    frames = len(left)
    for seconds, gain in reflections:
        shift = round(seconds * RATE)
        for index in range(frames):
            source = (index - shift) % frames
            left[index] += dry_right[source] * gain * amount
            right[index] += dry_left[source] * gain * amount


def write_track(scene: str, arrangement: dict) -> None:
    tempo = arrangement["tempo"]
    beat = 60 / tempo
    bar = beat * 4
    bars = 16
    seconds = bar * bars
    frames = round(RATE * seconds)
    left = array("f", [0.0]) * frames
    right = array("f", [0.0]) * frames
    roots = arrangement["roots"]
    lead = arrangement["lead"]
    for measure in range(bars):
        time = measure * bar
        root = roots[measure % len(roots)]
        chord_type = measure % 4
        third = root + (3 if chord_type in (0, 3) else 4)
        fifth = root + (7 if chord_type != 2 else 8)
        bass_pan = -.09 if measure % 2 == 0 else .09
        add_voice(left, right, time, bar * 1.09, hz(root - 12), .044, bass_pan,
                  "pad", .001)
        for voice_index, note in enumerate((root, third, fifth, root + 12)):
            add_voice(left, right, time, bar * 1.01, hz(note), .035 if voice_index < 3 else .019,
                      (-.34, .32, -.2, .24)[voice_index], "pad", .0015)
        arp = [root+12, fifth+12, third+12, root+19, root+12, fifth+12, third+12, root+24]
        for step, note in enumerate(arp):
            add_voice(left, right, time + beat * step / 2, beat * 1.4, hz(note),
                      .038 if step % 2 == 0 else .027, -.4 if step % 2 == 0 else .35, "plucked")
        if measure % 2 == 1:
            add_voice(left, right, time + beat * 1.5, beat * .44, hz(root + 19), .021, .41, "plucked")
            add_voice(left, right, time + beat * 3.5, beat * .44, hz(root + 16), .017, -.38, "plucked")
        for subdivision, note_index in enumerate(lead[measure * 4:(measure + 1) * 4]):
            if note_index is None:
                continue
            offset = subdivision
            note = 48 + note_index
            start = time + offset * beat
            duration = beat * (0.82 if scene != "battle" else 0.72)
            voice = "horn" if scene == "battle" else "flute" if arrangement["pad"] == "flute" else "lead"
            add_voice(left, right, start, duration, hz(note), .062 if scene == "battle" else .052,
                      -.14 if subdivision % 2 == 0 else .14, voice, .0018)
            if scene == "main_menu":
                add_voice(left, right, start + beat * .02, duration, hz(note - 12), .017,
                          .19 if subdivision % 2 == 0 else -.19, "pad", .0008)
        # A newly generated, quiet orchestral breath emphasizes the bar line; no samples are used.
        add_voice(left, right, time + beat * 3.73, beat * .19, hz(root + 31), .013,
                  .25 if measure % 2 == 0 else -.25, "plucked")
        if scene == "battle":
            for accent, gain in [(0, .18), (1.5, .085), (2, .145), (3.5, .09)]:
                add_voice(left, right, time + beat * accent, .24, 51 if accent % 1 == 0 else 74, gain, 0, "plucked")
                add_noise(left, right, time + beat * accent, .16, gain * 1.4, 700, 65, 7, -.15, measure * 11 + int(accent * 2))
            for accent in [1, 3]:
                add_noise(left, right, time + beat * accent, .19, .095, 5500, 900, 9, .22, measure * 23 + accent)
            if measure % 4 == 3:
                add_noise(left, right, time + beat * 3.5, .36, .045, 7200, 2700, 2.8, -.2, measure)
        elif scene == "overworld":
            for accent in [0, 2.5]:
                add_voice(left, right, time + beat * accent, .2, 108, .045, .12, "plucked")
                add_noise(left, right, time + beat * accent, .105, .06, 1800, 120, 9, -.1, measure * 7 + int(accent * 2))
        if measure % 4 == 0:
            add_voice(left, right, time, beat * 2.6, hz(root+24), .025, -.12, "metal")
    circular_room(left, right, .42 if scene == "battle" else .66)
    # Smooth just two milliseconds at the PCM seam; all longer reverberation is circular.
    seam = min(round(RATE * .002), frames // 16)
    for index in range(seam):
        blend = index / seam
        for channel in (left, right):
            seam_value = (channel[0] + channel[-1]) / 2
            channel[index] = seam_value * (1 - blend) + channel[index] * blend
            channel[-index-1] = seam_value * (1 - blend) + channel[-index-1] * blend
    samples = array("h")
    for l, r in zip(left, right):
        # Soft limiting preserves a layered peak without a hard digital clip.
        l = math.tanh(l * 2.0) * .9
        r = math.tanh(r * 2.0) * .9
        samples.append(int(max(-1, min(1, l)) * 32760))
        samples.append(int(max(-1, min(1, r)) * 32760))
    target = OUT / f"bgm_{scene}.wav"
    with wave.open(str(target), "wb") as output:
        output.setnchannels(2)
        output.setsampwidth(2)
        output.setframerate(RATE)
        output.writeframes(samples.tobytes())
    print(f"{target.name}: {seconds:.1f}s, {target.stat().st_size / 1024 / 1024:.2f} MB")


def write_effect(name: str, voice: str, notes: list[tuple[float, float, float, float, float, str]]) -> None:
    seconds = max(start + duration for start, duration, *_ in notes) + .06
    frames = round(seconds * RATE)
    left = array("f", [0.0]) * frames
    right = array("f", [0.0]) * frames
    for start, duration, frequency, gain, pan, timbre in notes:
        add_voice(left, right, start, duration, frequency, gain, pan, timbre)
    if name == "sword":
        add_noise(left,right,0,.19,.28,7800,1600,4,-.1,22)
        add_noise(left,right,.04,.1,.12,1200,120,8,.1,5)
    elif name == "hoofbeat":
        for index,start in enumerate([0,.15,.37,.54]):
            add_noise(left,right,start,.105,.4,1700,90,9,(-.22 if index%2 else .22),index+42)
    elif name == "arrow":
        add_noise(left,right,.015,.24,.25,9800,2800,3,-.12,4)
    elif name == "warcry":
        add_noise(left,right,.03,.27,.16,1900,350,3,.1,9)
    output_samples = array("h")
    for l, r in zip(left, right):
        output_samples.append(int(math.tanh(l * 1.2) * 32760))
        output_samples.append(int(math.tanh(r * 1.2) * 32760))
    with wave.open(str(OUT / f"sfx_{name}.wav"), "wb") as output:
        output.setnchannels(2)
        output.setsampwidth(2)
        output.setframerate(RATE)
        output.writeframes(output_samples.tobytes())


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    for scene, score in SCORES.items():
        write_track(scene, score)
    effects = {
        "sword": [(0, .21, 691, .20, -.18, "metal"), (.024, .16, 1220, .085, .18, "metal"),
                  (.04, .1, 168, .10, .05, "horn")],
        "hoofbeat": [(0, .115, 84, .18, -.18, "plucked"), (.15, .095, 67, .15, .14, "horn"),
                     (.37, .11, 88, .17, -.14, "plucked"), (.54, .105, 71, .15, .2, "horn")],
        "arrow": [(0, .23, 1370, .12, -.3, "flute"), (.04, .17, 2050, .05, .3, "lead"),
                  (.17, .08, 670, .075, -.08, "horn")],
        "warcry": [(0, .36, 128, .26, -.12, "vowel"), (.06, .32, 176, .20, .08, "vowel"),
                   (.08, .28, 144, .14, -.24, "vowel"), (.16, .2, 208, .065, .24, "vowel")],
        "crystal": [(0, .26, 1318.5, .115, -.18, "plucked"), (.035, .31, 1977.1, .08, .12, "flute"),
                    (.073, .4, 2637, .052, -.02, "lead"), (.13, .4, 3136, .03, .18, "flute")],
        "click": [(0, .065, 790, .06, 0, "plucked"), (.014, .09, 1185, .035, .12, "flute")],
    }
    for name, notes in effects.items():
        write_effect(name, "lead", notes)


if __name__ == "__main__":
    main()
