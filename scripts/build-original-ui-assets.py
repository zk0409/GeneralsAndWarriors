"""Project-authored icon artwork. No external artwork is read by this script."""
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "public/art/icons"
OUT.mkdir(parents=True, exist_ok=True)

GOLD = 'url(#gold)'
STEEL = 'url(#steel)'
GEM = 'url(#gem)'

def path(d, fill="none", stroke="#8d744c", width=1.35):
    return f'<path d="{d}" fill="{fill}" stroke="{stroke}" stroke-width="{width}" stroke-linejoin="round" stroke-linecap="round"/>'

def diamond(x=16,y=16,r=3):
    return path(f'M{x} {y-r} {x+r*.72} {y} {x} {y+r} {x-r*.72} {y}Z',GEM,"#b6904f",.8)+path(f'M{x} {y-r}V{y+r}m{-r*.72} {-r}h{r*1.44}',"none","#ecffff",.5)

sword = path('m9 20 15-16 4-1-1 5-16 15Z',STEEL)+path('M12 21 25 6',"none","#fff",.9)+path('m6 18 8 8M4 27l5-5 2 2-5 5Z',GOLD)+diamond(8,22,1.7)
spear = path('m18 12 5-10 5 3-10 9Z',STEEL)+path('M22 6 4 29',"none","#816750",2.2)+path('M19 14 6 29',"none","#ddbc7a",.8)+path('m16 12 5 5',GOLD)
bow = path('M8 3Q31 15 9 29L7 26Q25 15 7 6Z',GOLD)+path('M8 4 11 16 8 28',"none","#759dba",.9)+path('M3 17h25m-5-3 5 3-5 3',"none","#627992",1.4)+path('m4 17 3-3m-3 3 3 3',"none","#c89b50",1)
shield = path('M16 3 27 7v8Q27 24 16 30 5 24 5 15V7Z',GOLD)+path('M16 6 24 9v6Q24 22 16 27 8 22 8 15V9Z',STEEL)+path('M16 8v17M9 15h14',"none","#ba985a",1.2)+diamond(16,15,4)
horse = path('M7 29q-1-10 8-16l-6 3-5-4 6-7-1-3 7 3q12 1 12 20l-8-5 2 9Z',STEEL)+path('M16 5q7 4 6 12',"none","#c4a160",2)+path('M9 10h3m1-6-2 4',"none","#6c778b",1.3)+path('M6 13 9 16',"none","#c8a564",1)+diamond(21,23,2)
helm = path('M7 23V14a9 9 0 0 1 18 0v9l-9 6Z',STEEL)+path('M16 5V1q8 1 9 5l-6 1',GOLD)+path('M6 18h20v6L16 29 6 24Z',GOLD)+path('M11 20v4m5-4v6m5-6v4',"none","#637b91",1.8)+diamond(16,13,2.3)
coin = '<ellipse cx="16" cy="17" rx="11" ry="12" fill="url(#gold)" stroke="#9f7a38" stroke-width="1.3"/><ellipse cx="15" cy="16" rx="8" ry="9" fill="#ffedb8" stroke="#c69e53"/>'+path('m15 9 5 7-5 7-5-7Z',GOLD)+path('M8 8q5-5 11-2',"none","#fffbe4",1.5)
food = path('M7 28 23 5M10 24Q1 18 5 14q7 0 7 7M14 19Q6 12 10 8q7 1 6 7M17 15q-3-9 2-12 6 3 1 9m1 0q4-9 9-7 1 6-8 9m-5 3q9-6 12-1-3 6-14 5m-3 2q9-3 11 2-4 5-13 1',GOLD,"#a88744",1)
morale = path('M10 27 15 7h2l5 20Z',GOLD)+path('m16 2 2 5 6 1-4 4 1 6-5-3-5 3 1-6-4-4 6-1Z',STEEL)+diamond(16,9,2.2)+path('M6 28h20',"none","#a17d3e",1.5)
banner = path('M7 30V3m1 1h19l-4 8 4 8H8',GOLD)+path('M10 6h13l-3 6 3 6H10Z',STEEL)+diamond(16,12,3.7)+path('M4 30h6',"none","#9b7840",2)
crown = path('M4 9 10 14 16 5 22 14 28 9 25 26H7Z',GOLD)+path('M8 23h16M9 26h14',"none","#fff9d9",1)+diamond(16,18,3.4)+''.join(f'<circle cx="{x}" cy="{y}" r="1.7" fill="#d7f8ff" stroke="#a88140" stroke-width=".8"/>' for x,y in [(4,7),(16,3),(28,7)])
troops = path('M7 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8m18 0a4 4 0 1 0 0-8 4 4 0 0 0 0 8M1 27v-4q0-6 6-6h2m22 10v-4q0-6-6-6h-2',GOLD)+path('M16 16a5 5 0 1 0 0-10 5 5 0 0 0 0 10M7 29v-5q0-7 9-7t9 7v5Z',STEEL)+diamond(16,23,2.5)
map_icon = path('m3 7 8-3 10 3 8-3v23l-8 3-10-3-8 3Z',STEEL)+path('M11 4v23m10-20v23',"none","#c6a365",1)+path('m7 23 6-9 5 5 6-8',"none","#7eafae",1.5)+diamond(24,11,2)
fortress = path('M3 28V12h7v4h12v-4h7v16ZM3 11V6h3v3h2V6h3v6m10 0V6h3v3h2V6h3v6M12 28v-7q4-5 8 0v7',STEEL)+path('M2 29h28M10 16h12',"none","#b38e4f",1.5)+path('M15 4v9m1-10 9 2-9 3',GOLD)
village = path('M5 16 16 5 27 16 25 18 24 17v12H8V17l-2 1Z',STEEL)+path('M5 16 16 5 27 16',"none","#c7a05b",2.5)+path('M13 29v-9h6v9m-8-13h2m6 0h2',GOLD)+path('M21 8V3h3v8',GOLD)
camp = path('m3 28 13-24 13 24Z',STEEL)+path('m16 4 2 24m-10 0 8-15 8 15Z',GOLD)+path('M2 29h28M10 3l12 26M21 3 7 29',"none","#a68b5c",1)
trophy = path('M9 4h14v8q0 9-7 10-7-1-7-10ZM9 7H3v5q0 6 8 7m12-12h6v5q0 6-8 7M16 22v5m-7 3v-3h14v3Z',GOLD)+diamond(16,12,3.5)+path('M12 6v6q0 4 2 5',"none","#fffce6",1.2)
crystal = path('m16 2 9 8-2 13-7 7-7-7-2-13Z',GEM)+path('m16 2 3 10-3 18-3-18ZM7 10l9 5 9-5M9 23l7-8 7 8',"none","#e4fcff",1)+path('m4 4-2 1m26 20 2 1',"none","#bd9856",1)
arrow = path('M3 27 27 3m-10 2 10-2-2 10M4 21l1 6 6 1',"none","#a78549",2)+path('m27 3-2 10-3-5-5-3Z',STEEL)
axe = path('M7 29 24 4',"none","#aa8242",3)+path('m15 5 5 3-7 11Q4 15 4 9q7 3 11-4m7 1q5-2 7-1 1 4-1 9l-9-3Z',STEEL)+path('m17 15 3 2',"none","#e0c28b",2)
warning = path('m16 3 14 25H2Z',GOLD)+path('M16 11v8m0 4v1',"none","#796547",2.2)
lock = path('M8 14V9a8 8 0 0 1 16 0v5M6 14h20v16H6Z',GOLD)+path('M11 14V9a5 5 0 0 1 10 0v5',STEEL)+diamond(16,22,3)
anvil = path('M3 9h16V5h6v4h5l-5 7H8L3 12Zm6 7h14l-4 7 6 6H7l6-6Z',STEEL)+path('M6 29h20M9 19h12',"none","#b89250",1.5)
check = path('m5 16 7 8L28 6',"none","#62a9a7",3.5)+path('m5 15 7 8L27 6',"none","#e8ffff",.8)
icons = {
    'sword':sword,'spear':spear,'bow':bow,'shield':shield,'horse':horse,'helm':helm,
    'coin':coin,'food':food,'morale':morale,'banner':banner,'crown':crown,'troops':troops,
    'map':map_icon,'fortress':fortress,'village':village,'camp':camp,'trophy':trophy,
    'crystal':crystal,'arrow':arrow,'axe':axe,'warning':warning,'lock':lock,'anvil':anvil,'check':check,
    'infantry':shield,'archer':bow,'cavalry':horse,'horse-archer':horse+path('M4 6Q14 10 4 19M4 6l2 6-2 7',"none","#b18c48",1.2),
    'all-army':troops,'empty':path('m16 7 9 9-9 9-9-9Z',"none","#b9b6ad",1)
}
defs = '''<defs>
<linearGradient id="gold" x1="0" y1="0" x2=".75" y2="1"><stop stop-color="#fff0b7"/><stop offset=".38" stop-color="#dabb72"/><stop offset=".55" stop-color="#fff1bd"/><stop offset="1" stop-color="#b38b47"/></linearGradient>
<linearGradient id="steel" x1=".2" y1="0" x2=".9" y2="1"><stop stop-color="#fffef8"/><stop offset=".44" stop-color="#e3f3f7"/><stop offset=".48" stop-color="#b6cedc"/><stop offset="1" stop-color="#d6e6ec"/></linearGradient>
<linearGradient id="gem" x1="0" y1="0" x2=".8" y2="1"><stop stop-color="#ecffff"/><stop offset=".4" stop-color="#9de1e3"/><stop offset=".53" stop-color="#58a6bb"/><stop offset="1" stop-color="#aeeced"/></linearGradient>
</defs>'''
for name,body in icons.items():
    (OUT/f'{name}.svg').write_text(f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">{defs}{body}</svg>',encoding='utf-8')

# Hand-drawn acanthus tendrils stay close to the frame edge, leaving dialog text clear.
corner = '''
<g fill="none" stroke="url(#gold)" stroke-linecap="round" stroke-linejoin="round">
<path d="M5 48V19Q5 5 19 5h29" stroke-width="1.1"/>
<path d="M9 38V21Q9 9 21 9h17" stroke-width=".55" opacity=".7"/>
<path d="M6 30q8-3 11-13 3-10 12-10 7 0 8 5-6 3-10-1M30 6q-3 8-13 11-10 3-10 12 0 7 5 8 3-6-1-10" stroke-width=".9"/>
<path d="M15 16q-3-8 2-10 5 4-2 10Zm1-1q8-3 10 2-4 5-10-2ZM9 27q6-4 9-1-1 6-9 1Zm18-18q-4 6-1 9 6-1 1-9Z" fill="#f3ddb0" stroke-width=".55"/>
<path d="m9 9 3-4 3 4-3 4Zm33-4 3-2 3 2-3 2ZM5 42l2 3-2 3-2-3Z" fill="#fff4d3" stroke-width=".65"/>
<path d="M19 5h4M5 19v4" stroke="#fffdf4" stroke-width=".65"/>
</g>'''
for name, transform in {
    'tl': '', 'tr': 'translate(54 0) scale(-1 1)',
    'bl': 'translate(0 54) scale(1 -1)', 'br': 'translate(54 54) scale(-1 -1)',
}.items():
    (OUT/f'frame-corner-{name}.svg').write_text(
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 54 54">{defs}<g transform="{transform}">{corner}</g></svg>',
        encoding='utf-8',
    )
print(f'Wrote {len(icons)} original SVG icons and 4 frame ornaments to {OUT}')
