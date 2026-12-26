#!/usr/bin/env python3
"""Create four seamless 1024px hand-painted base-colour tiles without dependencies."""

from __future__ import annotations

import hashlib
import math
import random
import struct
import zlib
from pathlib import Path

SIZE = 1024
OUT = Path(__file__).resolve().parents[2] / "public/textures/handpainted"


class Painter:
    def __init__(self, colour: tuple[int, int, int], salt: int) -> None:
        self.rng = random.Random(salt)
        self.pixels = bytearray(SIZE * SIZE * 3)
        for y in range(SIZE):
            for x in range(SIZE):
                phase_a = math.sin(math.tau * (x / SIZE + 0.7 * y / SIZE))
                phase_b = math.cos(math.tau * (2 * x / SIZE - y / SIZE))
                glaze = phase_a * 3.0 + phase_b * 2.0
                index = (y * SIZE + x) * 3
                self.pixels[index:index + 3] = bytes(
                    max(0, min(255, round(channel + glaze))) for channel in colour
                )

    def dab(self, x: float, y: float, radius: float, colour: tuple[int, int, int], alpha: float) -> None:
        radius = max(0.65, radius)
        extent = math.ceil(radius + 1)
        inverse = 1 / max(radius, 0.001)
        for oy in range(-extent, extent + 1):
            for ox in range(-extent, extent + 1):
                distance = math.sqrt((ox * ox + oy * oy)) * inverse
                if distance >= 1.18:
                    continue
                # A soft, slightly broken paint edge rather than a pixel-noise overlay.
                edge = max(0.0, min(1.0, (1.12 - distance) / 0.32))
                coverage = alpha * edge * edge * (3 - 2 * edge)
                px = (round(x) + ox) % SIZE
                py = (round(y) + oy) % SIZE
                index = (py * SIZE + px) * 3
                for channel in range(3):
                    self.pixels[index + channel] = round(
                        self.pixels[index + channel] * (1 - coverage) + colour[channel] * coverage
                    )

    def stroke(
        self,
        points: list[tuple[float, float]],
        width: float,
        colour: tuple[int, int, int],
        alpha: float = 0.7,
        grain: float = 0.12,
    ) -> None:
        if len(points) < 2:
            return
        for segment, (start, end) in enumerate(zip(points, points[1:])):
            dx, dy = end[0] - start[0], end[1] - start[1]
            length = math.hypot(dx, dy)
            steps = max(1, math.ceil(length / max(1.2, width * 0.48)))
            for step in range(steps + 1):
                t = step / steps
                pressure = 0.83 + 0.17 * math.sin(math.pi * t)
                radius = width * pressure * (1 + grain * math.sin(segment * 17.3 + t * 31))
                self.dab(start[0] + dx * t, start[1] + dy * t, radius, colour, alpha)

    def polygon(self, points: list[tuple[int, int]], colour: tuple[int, int, int], alpha: float) -> None:
        minimum_y = max(min(point[1] for point in points), -SIZE)
        maximum_y = min(max(point[1] for point in points), SIZE * 2)
        for y in range(minimum_y, maximum_y):
            crossings: list[float] = []
            for index, (x1, y1) in enumerate(points):
                x2, y2 = points[(index + 1) % len(points)]
                if (y1 <= y < y2) or (y2 <= y < y1):
                    crossings.append(x1 + (y - y1) * (x2 - x1) / (y2 - y1))
            crossings.sort()
            for pair in range(0, len(crossings) - 1, 2):
                left, right = crossings[pair], crossings[pair + 1]
                for x in range(max(-SIZE, math.floor(left)), min(SIZE * 2, math.ceil(right))):
                    index = ((y % SIZE) * SIZE + (x % SIZE)) * 3
                    for channel in range(3):
                        self.pixels[index + channel] = round(
                            self.pixels[index + channel] * (1 - alpha) + colour[channel] * alpha
                        )

    def seal_edges(self, depth: int = 24) -> None:
        """Blend matching periodic border pairs so the tile joins without a hard seam."""
        for y in range(SIZE):
            for offset in range(depth):
                strength = 1.0 - offset / depth
                left = (y * SIZE + offset) * 3
                right = (y * SIZE + SIZE - 1 - offset) * 3
                for channel in range(3):
                    average = (self.pixels[left + channel] + self.pixels[right + channel]) / 2
                    self.pixels[left + channel] = round(self.pixels[left + channel] * (1 - strength) + average * strength)
                    self.pixels[right + channel] = round(self.pixels[right + channel] * (1 - strength) + average * strength)
        for x in range(SIZE):
            for offset in range(depth):
                strength = 1.0 - offset / depth
                top = (offset * SIZE + x) * 3
                bottom = ((SIZE - 1 - offset) * SIZE + x) * 3
                for channel in range(3):
                    average = (self.pixels[top + channel] + self.pixels[bottom + channel]) / 2
                    self.pixels[top + channel] = round(self.pixels[top + channel] * (1 - strength) + average * strength)
                    self.pixels[bottom + channel] = round(self.pixels[bottom + channel] * (1 - strength) + average * strength)

    def save(self, filename: str) -> None:
        self.seal_edges()
        raw = b"".join(b"\0" + self.pixels[y * SIZE * 3:(y + 1) * SIZE * 3] for y in range(SIZE))

        def chunk(kind: bytes, payload: bytes) -> bytes:
            checksum = zlib.crc32(kind + payload) & 0xFFFFFFFF
            return struct.pack(">I", len(payload)) + kind + payload + struct.pack(">I", checksum)

        image = (
            b"\x89PNG\r\n\x1a\n"
            + chunk(b"IHDR", struct.pack(">IIBBBBB", SIZE, SIZE, 8, 2, 0, 0, 0))
            + chunk(b"IDAT", zlib.compress(raw, 8))
            + chunk(b"IEND", b"")
        )
        path = OUT / filename
        path.write_bytes(image)
        print(f"{path.name}: {SIZE}x{SIZE}, {len(image):,} bytes, sha256 {hashlib.sha256(image).hexdigest()[:16]}")


def ground() -> None:
    painter = Painter((151, 170, 125), 61027)
    washes = [(177, 168, 126), (117, 150, 107), (191, 180, 136), (132, 158, 117)]
    for index in range(135):
        x = painter.rng.uniform(0, SIZE)
        y = painter.rng.uniform(0, SIZE)
        length = painter.rng.uniform(28, 125)
        angle = painter.rng.uniform(-0.42, 0.42)
        painter.stroke(
            [(x - length * 0.48, y - length * angle * 0.5),
             (x, y + length * angle * 0.5),
             (x + length * 0.48, y + length * angle)],
            painter.rng.uniform(5, 18), washes[index % len(washes)],
            painter.rng.uniform(0.10, 0.22), 0.17,
        )
    grass = [(86, 119, 83), (104, 135, 92), (190, 169, 111), (205, 190, 143)]
    for index in range(230):
        x, y = painter.rng.randrange(SIZE), painter.rng.randrange(SIZE)
        length = painter.rng.uniform(5, 18)
        lean = painter.rng.uniform(-0.65, 0.65)
        painter.stroke(
            [(x - lean, y + length * 0.50), (x, y), (x + lean * 2, y - length * 0.52)],
            painter.rng.uniform(0.8, 2.3), grass[index % len(grass)],
            painter.rng.uniform(0.28, 0.56), 0.06,
        )
    painter.save("T_Ground_BaseColor.png")


def stone() -> None:
    painter = Painter((183, 174, 153), 61028)
    mortar = (123, 126, 118)
    for row in range(8):
        top = row * 128
        # Four broad ashlar courses tile exactly; alternating half-block joints break the grid.
        offset = 128 if row % 2 else 0
        for column in range(-2, 7):
            left = column * 256 - offset
            right = left + 256
            n = ((row % 8) * 2 + (column % 4) * 7) % 9
            stone_colour = (191 + n * 2, 181 + n, 158 + n)
            inset = 5 + n % 3
            corners = [
                (left + inset, top + 5 + n % 4),
                (left + 95 + n, top + 2),
                (right - 8, top + 8 + n % 5),
                (right - 4 - n % 5, top + 65 + n),
                (right - 12, top + 124),
                (left + 77, top + 121 - n % 4),
                (left + 4, top + 126),
                (left + 1, top + 49 + n),
            ]
            painter.polygon(corners, mortar, 0.66)
            painter.polygon([(x + 2, y + 1) for x, y in corners], stone_colour, 0.93)
            painter.stroke(
                [(left + 13, top + 15), (left + 71, top + 11 + n % 5), (left + 130, top + 15)],
                3.1, (225, 213, 185), 0.48, 0.06,
            )
            painter.stroke(
                [(left + 24, top + 31), (left + 49, top + 28), (left + 69, top + 34)],
                2.0, (158, 149, 131), 0.27, 0.04,
            )
            if n % 3 == 0:
                painter.stroke(
                    [(left + 183, top + 86), (left + 191, top + 91), (left + 199, top + 88)],
                    2.4, (220, 205, 177), 0.34, 0.08,
                )
    painter.save("T_StoneWall_BaseColor.png")


def water() -> None:
    painter = Painter((99, 162, 178), 61029)
    deep = (61, 129, 153)
    light = (190, 219, 209)
    foam = (226, 230, 207)
    for index in range(112):
        x = painter.rng.randrange(SIZE)
        y = painter.rng.randrange(SIZE)
        length = painter.rng.uniform(45, 178)
        phase = painter.rng.uniform(0, math.tau)
        points = [
            (x - length * 0.5 + length * step / 6,
             y + math.sin(phase + step * math.pi / 3) * painter.rng.uniform(1.4, 3.5))
            for step in range(7)
        ]
        painter.stroke(points, painter.rng.uniform(7, 21), deep if index % 3 else light,
                       painter.rng.uniform(0.09, 0.19), 0.12)
    for index in range(284):
        x, y = painter.rng.randrange(SIZE), painter.rng.randrange(SIZE)
        length = painter.rng.uniform(16, 82)
        phase = painter.rng.uniform(0, math.tau)
        painter.stroke(
            [(x - length * 0.5, y),
             (x - length * 0.14, y + math.sin(phase) * 2.2),
             (x + length * 0.18, y + math.sin(phase + 0.8) * 3.0),
             (x + length * 0.5, y + math.sin(phase + 1.3) * 2.0)],
            painter.rng.uniform(1.5, 3.3), foam if index % 5 == 0 else light,
            painter.rng.uniform(0.26, 0.43), 0.11,
        )
    painter.save("T_Water_BaseColor.png")


def wood() -> None:
    painter = Painter((165, 119, 77), 61030)
    for board in range(8):
        left = board * 128
        tone = board % 4
        painter.polygon(
            [(left + 3, 0), (left + 125, 0), (left + 125, 1024), (left + 3, 1024)],
            (171 + tone * 5, 125 + tone * 4, 80 + tone * 3), 0.92,
        )
        painter.stroke([(left + 3, 0), (left + 3, 1024)], 2.8, (104, 78, 58), 0.58, 0.02)
        painter.stroke([(left + 8, 0), (left + 8, 1024)], 1.4, (225, 184, 122), 0.46, 0.03)
        for grain in range(12):
            center = left + 13 + grain * 9
            points = [(center + math.sin(step * 0.62 + grain * 0.8) * (1.8 + grain % 3),
                       step * 64) for step in range(17)]
            painter.stroke(points, 0.9 + grain % 3 * 0.65,
                           (109, 75, 47) if grain % 3 else (226, 185, 126),
                           0.24 if grain % 3 else 0.28, 0.1)
        for end in range(2):
            y = 192 + end * 512 + (board % 3) * 33
            for radius in (7, 12, 19):
                points = [(left + 62 + math.cos(step * math.tau / 24) * radius * 0.46,
                           y + math.sin(step * math.tau / 24) * radius * 1.7)
                          for step in range(25)]
                painter.stroke(points, 1.1, (111, 75, 47), 0.33, 0.04)
            painter.stroke([(left + 62, y - 8), (left + 59, y), (left + 62, y + 11)],
                           2.0, (97, 66, 44), 0.48, 0.02)
        for y in (40, 504, 984):
            for x in (left + 24, left + 101):
                painter.dab(x, y, 4.6, (78, 73, 66), 0.84)
                painter.dab(x - 1.2, y - 1.3, 1.5, (207, 189, 150), 0.72)
    painter.save("T_Wood_BaseColor.png")


if __name__ == "__main__":
    OUT.mkdir(parents=True, exist_ok=True)
    ground()
    stone()
    water()
    wood()
