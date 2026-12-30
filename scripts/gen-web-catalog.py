#!/usr/bin/env python3
"""host/web/catalog.js: what the web manager's /preset page knows about each module before it is
loaded: name, family, classic equivalent and, where a plain index write loads one, its presets.
Made on the Mac from the module probe in ../docs/modulos (which selected every preset on the real
plugin and read its name back) and committed, because the probe is not part of this repo.
usage: scripts/gen-web-catalog.py"""
import csv, json, pathlib, re
ROOT = pathlib.Path(__file__).resolve().parent.parent
DOCS = ROOT.parent / "docs/modulos"
KEYS = ["preset", "patch", "performance", "kit", "program", "vf_preset"]    # selectors a plain index write drives
SKIP = {"dr32", "impressive-chords"}    # kits load by path (kitLoad); its names repeat, so a load cannot be checked
rows = {r["id"]: r for r in csv.DictReader(open(DOCS / "catalogo.tsv"), delimiter="\t", quoting=csv.QUOTE_NONE)}
groups = json.load(open(DOCS / "presets.json"))
classic = {}
for line in open(DOCS / "MODULOS.md"):
    m = re.match(r"\| \*\*.+?\*\* \(`([^`]+)`\) \| .*? \| (.*?) \|", line)
    if m and not m[2].startswith("—"): classic[m[1]] = m[2]
EN = [("estilo Minimoog)", "Minimoog style)"), ("(homenaje)", "(tribute)"), ("(estilo)", "style"), (", estilo)", " style)"), ("(modelo ", "(model "), ("(emulación)", "(emulation)"), ("(motor ", "(engine "), ("amplis reales vía capturas", "real amps from captures"), ("bajo eléctrico", "electric bass"),
      ("(sobre ", "(on "), ("síntesis concatenativa", "concatenative synthesis"), ("cinta genérica", "generic tape"), ("euclídeo", "Euclidean"), ("macro-oscilador", "macro oscillator"), ("percusivo", "percussion"), ("casete", "cassette"), ("(port de ", "(port of "),
      ("arpegiador de Prophet/Juno (ampliado)", "Prophet/Juno arpeggiator (extended)"), ("biblioteca de ritmos de caja de ritmos", "drum machine pattern library"), ("caja de ritmos analógica", "analog drum machine"), ("cinta lo-fi", "lo-fi tape"),
      ("compresor de bus SSL", "SSL bus compressor"), ("filtro Moog", "Moog filter"), ("kick techno", "techno kick"), ("línea de bajo TB-303 generativa", "generative TB-303 bassline"), ("multiefectos de pedalera", "pedalboard multi-fx"), ("música concreta", "musique concrète"),
      ("noise gate de estudio", "studio noise gate"), ("rack digital años 80 (tipo Midiverb)", "80s digital rack (Midiverb)"), ("sampler de pads", "pad sampler"), ("sidechain tipo Kickstart", "Kickstart sidechain"), ("vocoder de efectos", "fx vocoder"), ("wavetable genérico", "generic wavetable")]
def english(t):
    for a, b in EN: t = t.replace(a, b)
    t = re.sub(r"\(estilo ([^)]*)\)", r"(\1 style)", t)
    m = re.match(r"estilo (.*?)( \(.*\))?$", t)
    return (m[1] + " style" + (m[2] or "")) if m else t
KIND = {"sound_generator": "synth", "audio_fx": "fx", "midi_fx": "midi"}
mods, total = {}, 0
for i, r in sorted(rows.items()):
    kind = KIND.get(r["type"])
    if not kind: continue
    m = {"n": r["name"], "k": kind, "f": r["subcategory"] or "other", "d": r["description"]}
    if i in classic: m["c"] = english(classic[i])
    f = DOCS / "probe/raw" / (i + ".json")
    d = json.load(open(f)) if f.exists() else {}
    levels = [l for l in ((d.get("hierarchy") or {}).get("levels") or {}).values() if isinstance(l, dict)]
    where = {n.strip(): g for g, ns in groups.get(i, {}).get("groups", {}).items() for n in ns}
    lists = []
    for l in d.get("lists") or []:
        k, names = l["list"], [(n or "").strip() for n in l["names"]]
        if i in SKIP or k not in KEYS or len(set(names) - {""}) < 2: continue
        nk = next((x["name_param"] for x in levels if x.get("list_param") == k and x.get("name_param")), k + "_name")
        # [group, first index, names]: neighbours of one group are one run, so an index is a position
        runs = []
        for n, name in enumerate(names):
            g = where.get(name, "Presets")
            if not runs or runs[-1][0] != g: runs.append([g, n, []])
            runs[-1][2].append(name)
        lists.append({"key": k, "name": nk, "runs": runs}); total += sum(1 for n in names if n)
    if lists: m["p"] = lists
    mods[i] = m
# RithmGen's styles: the module's order (web-gen's test list is copied from its C code), the kits page's names.
order = re.search(r"const STYLES = '([^']+)'", (ROOT / "host/dev/dev-ui.mjs").read_text())[1].split()
kits = (ROOT / "host/web/kits.html").read_text()
kits = kits[kits.index("STYLE = {"):]
label = {k: (n, g) for k, n, g in re.findall(r"(\w+): \['((?:[^'\\]|\\.)*)', (\w+)\]", kits[:kits.index("};")])}
STYLES = [[{"MIN": "Minimal", "FLAM": "Flamenco"}.get(label[x][1], label[x][1].title()) if x in label else "Other", i, [label.get(x, (x.replace("_", " ").title(), ""))[0]]] for i, x in enumerate(order)]
mods["rithmgen"] = {"n": "RithmGen", "k": "midi", "f": "generator", "d": "Drum pattern generator with 45 styles", "p": [{"key": "style", "name": "", "runs": STYLES}]}
mods["chordgen"] = {"n": "ChordGen", "k": "midi", "f": "chord", "d": "Chords and keyboard on the pads"}
mods["guitarfx"] = {"n": "Guitar FX", "k": "midi", "f": "guitar", "d": "Guitar tools as a MIDI FX"}
out = ROOT / "host/web/catalog.js"
out.write_text("/* Made by scripts/gen-web-catalog.py. Do not edit. */\nconst CATALOG = " + json.dumps(mods, ensure_ascii=False, separators=(",", ":")) + ";\n")
print(len(mods), "modules,", sum(1 for m in mods.values() if "p" in m), "with presets,", total, "presets,", out.stat().st_size // 1024, "KB")
