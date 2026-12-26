"""Original white-background horse study and coat projection maps.

Run inside Blender (Pillow is shared with the actor-processing pipeline).
The reference is drawn before the mesh: it is not a render of the model.
Coordinates in the drawing use (forward metres, height metres).
"""

from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter


ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "assets_src" / "references" / "horse"
WIDTH, HEIGHT, SCALE = 1600, 1000, 370


def pixel(point):
    return (750 + point[0] * SCALE, 940 - point[1] * SCALE)


def contour(commands):
    points = []
    current = (0, 0)
    for command in commands:
        if command[0] == "M":
            current = command[1:]
            points.append(pixel(current))
        elif command[0] == "L":
            current = command[1:]
            points.append(pixel(current))
        elif command[0] == "C":
            a, b, c = command[1:3], command[3:5], command[5:7]
            start = current
            for step in range(1, 25):
                t = step / 24
                p = tuple((1-t)**3 * start[i] + 3*(1-t)**2*t*a[i]
                          + 3*(1-t)*t*t*b[i] + t**3*c[i] for i in range(2))
                points.append(pixel(p))
            current = c
    return points


def paint(image, commands, light, dark, width=2):
    points = contour(commands)
    mask = Image.new("L", image.size)
    ImageDraw.Draw(mask).polygon(points, fill=255)
    bounds = mask.getbbox()
    if not bounds:
        return
    gradient = Image.new("RGB", image.size)
    brush = ImageDraw.Draw(gradient)
    for y in range(bounds[1], bounds[3]):
        t = (y - bounds[1]) / max(1, bounds[3] - bounds[1])
        color = tuple(int(a * (1-t) + b*t) for a, b in zip(light, dark))
        brush.line((bounds[0], y, bounds[2], y), fill=color)
    image.paste(gradient, mask=mask)
    ImageDraw.Draw(image).line(points + [points[0]], fill=(83, 49, 44), width=width,
                               joint="curve")


def stroke(image, commands, color, width=3):
    ImageDraw.Draw(image).line(contour(commands), fill=color, width=width, joint="curve")


def draw_reference():
    image = Image.new("RGB", (WIDTH, HEIGHT), "white")
    # Far limbs have distinct outlines and a cooler coat, never hidden duplicates.
    paint(image, [
        ("M", -.71, 1.39), ("C", -.94, 1.17, -.99, .90, -1.11, .65),
        ("C", -1.23, .42, -1.29, .24, -1.37, .13),
        ("L", -1.38, .03), ("L", -1.16, .03), ("L", -1.17, .11),
        ("C", -1.15, .29, -.99, .49, -.94, .64),
        ("C", -.76, .86, -.55, 1.03, -.51, 1.31),
    ], (151, 94, 68), (92, 63, 56))
    paint(image, [
        ("M", .41, 1.40), ("C", .61, 1.27, .73, 1.07, .89, .91),
        ("C", 1.04, .86, 1.02, .72, .94, .61),
        ("L", .92, .47), ("L", .74, .44), ("L", .72, .53),
        ("C", .80, .63, .80, .72, .78, .76),
        ("C", .55, .91, .39, 1.06, .30, 1.30),
    ], (166, 100, 72), (103, 65, 53))
    paint(image, [
        ("M", -.88, 1.44), ("C", -1.08, 1.49, -1.09, 1.19, -1.20, 1.06),
        ("C", -1.36, .86, -1.60, .98, -1.70, .81),
        ("C", -1.47, .83, -1.35, .63, -1.15, .80),
        ("C", -.92, .97, -.91, 1.18, -.82, 1.34),
    ], (78, 46, 48), (35, 29, 42))
    paint(image, [
        ("M", -.98, 1.32), ("C", -.98, 1.61, -.72, 1.66, -.43, 1.57),
        ("C", -.20, 1.52, .05, 1.50, .28, 1.60),
        ("C", .46, 1.68, .47, 1.96, .70, 2.10),
        ("C", .82, 2.17, .97, 2.13, 1.04, 2.04),
        ("C", 1.05, 1.92, .89, 1.84, .85, 1.66),
        ("C", .79, 1.43, .69, 1.20, .46, 1.10),
        ("C", .21, .98, -.05, .95, -.38, .99),
        ("C", -.63, 1.01, -.87, .99, -.98, 1.32),
    ], (210, 146, 98), (149, 83, 62))
    # The planted foreground legs show a forward stifle and a rearward hock.
    paint(image, [
        ("M", -.77, 1.43), ("C", -.49, 1.36, -.31, 1.19, -.36, 1.00),
        ("C", -.39, .87, -.57, .78, -.60, .65),
        ("C", -.58, .48, -.51, .28, -.49, .15),
        ("L", -.45, .05), ("L", -.65, .05), ("L", -.68, .15),
        ("C", -.72, .35, -.78, .50, -.76, .68),
        ("C", -.76, .84, -.83, 1.01, -.86, 1.18),
    ], (209, 137, 88), (127, 74, 58))
    paint(image, [
        ("M", .28, 1.43), ("C", .51, 1.39, .58, 1.13, .57, .95),
        ("C", .57, .71, .62, .39, .66, .18),
        ("L", .73, .05), ("L", .53, .05), ("L", .50, .17),
        ("C", .45, .42, .42, .66, .40, .88),
        ("C", .24, 1.06, .20, 1.22, .28, 1.43),
    ], (216, 148, 97), (142, 80, 57))
    for y, z, direction in ((.63, 0, 1), (-.55, 0, 1), (-1.28, 0, 1),
                             (.82, .42, -1)):
        paint(image, [
            ("M", y-.07, z+.27), ("L", y+.06, z+.27),
            ("L", y+.07, z+.13), ("L", y+.12, z+.04),
            ("L", y-.10, z+.04), ("L", y-.10, z+.13),
        ], (248, 231, 197), (221, 193, 159), width=0)
        paint(image, [
            ("M", y-.10, z+.13), ("L", y+.07, z+.13),
            ("L", y+.14, z+.025), ("L", y-.12, z+.025),
        ], (79, 61, 60), (45, 37, 45))
    paint(image, [
        ("M", .86, 2.11), ("C", .98, 2.24, 1.18, 2.15, 1.25, 2.04),
        ("C", 1.37, 1.93, 1.53, 1.88, 1.57, 1.80),
        ("C", 1.63, 1.68, 1.46, 1.70, 1.38, 1.77),
        ("C", 1.28, 1.86, 1.15, 1.86, 1.10, 1.86),
        ("C", .97, 1.78, .81, 1.91, .86, 2.11),
    ], (222, 155, 102), (161, 91, 67))
    for offset in (-.11, 0):
        paint(image, [
            ("M", .94+offset, 2.12), ("C", .89+offset, 2.22, .89+offset, 2.36, .94+offset, 2.40),
            ("C", 1.00+offset, 2.29, 1.05+offset, 2.18, 1.00+offset, 2.12),
        ], (200, 126, 87), (118, 71, 58))
        stroke(image, [("M", .95+offset, 2.17), ("L", .94+offset, 2.32)],
               (101, 57, 55), width=6)
    paint(image, [
        ("M", .94, 2.14), ("C", .73, 2.22, .59, 2.02, .51, 1.88),
        ("C", .39, 1.74, .24, 1.66, .13, 1.62),
        ("L", .34, 1.62), ("L", .38, 1.68), ("L", .44, 1.63),
        ("C", .60, 1.72, .70, 1.85, .75, 1.98),
        ("C", .83, 2.04, .88, 2.08, .94, 2.14),
    ], (88, 53, 52), (43, 32, 45))
    paint(image, [
        ("M", .91, 2.17), ("C", 1.01, 2.19, 1.14, 2.12, 1.18, 2.02),
        ("C", 1.11, 2.04, 1.04, 2.03, 1.01, 2.00),
        ("C", .99, 2.07, .94, 2.10, .91, 2.17),
    ], (83, 48, 47), (39, 31, 43))
    # Face marking and clean eye/nostril details; no saddle hides the anatomy.
    paint(image, [
        ("M", 1.10, 2.09), ("L", 1.14, 2.07), ("L", 1.37, 1.86),
        ("L", 1.46, 1.78), ("L", 1.40, 1.79), ("L", 1.27, 1.92),
    ], (255, 238, 204), (228, 198, 161), width=0)
    draw = ImageDraw.Draw(image)
    for center, radii, color in (((1.12, 2.035), (.028, .023), (45, 31, 39)),
                                  ((1.497, 1.806), (.027, .018), (75, 43, 43)),
                                  ((1.126, 2.045), (.008, .007), (255, 248, 219))):
        x, y = pixel(center)
        a, b = [v*SCALE for v in radii]
        draw.ellipse((x-a, y-b, x+a, y+b), fill=color)
    stroke(image, [("M", 1.40, 1.743), ("C", 1.46, 1.73, 1.52, 1.74, 1.56, 1.75)],
           (108, 61, 55), 2)
    for path in (
        [("M", .42, 1.46), ("C", .30, 1.33, .29, 1.18, .40, 1.09)],
        [("M", -.78, 1.44), ("C", -.56, 1.47, -.40, 1.29, -.41, 1.12)],
        [("M", .55, 1.82), ("C", .62, 1.91, .70, 2.05, .83, 2.08)],
        [("M", -1.03, 1.25), ("C", -1.14, .92, -1.39, .80, -1.57, .82)],
    ):
        stroke(image, path, (181, 116, 83), 3)
    image.save(OUT / "horse-side-reference.png", optimize=True)


def coat_maps():
    # Paint side and dorsal projections independently. The Blender mesh samples
    # both in world metres and blends them by the surface's upward normal.
    for name in ("side", "back"):
        size = 1024
        image = Image.new("RGB", (size, size))
        pixels = image.load()
        for iy in range(size):
            v = iy / (size-1)
            for ix in range(size):
                u = ix / (size-1)
                if name == "side":
                    # side axes: forward -1.7..1.8m; height 2.45..0m
                    z = (1-v)*2.45
                    dorsal = max(0, min(1, (z-.8)/1.5))
                    base = tuple(a*(1-dorsal)+b*dorsal
                                 for a, b in zip((160, 91, 62), (221, 158, 103)))
                else:
                    # back axes: forward -1.7..1.8m; across -0.55..0.55m
                    center = abs(v-.5)*2
                    base = tuple(a*(1-center)+b*center
                                 for a, b in zip((178, 107, 73), (211, 144, 94)))
                # Broad hand-painted coat variation, no photographic noise.
                wave = 2.5 * __import__("math").sin(u*18 + v*9)
                pixels[ix, iy] = tuple(max(0, min(255, int(c+wave))) for c in base)
        image = image.filter(ImageFilter.GaussianBlur(2))
        image.save(OUT / f"horse-coat-{name}.png", optimize=True)


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    draw_reference()
    coat_maps()
    print(f"Original side study and two 1024px projection maps: {OUT}")


if __name__ == "__main__":
    main()
