"""Testes do compose_retro com dados sintéticos (sem chat real)."""
import json
import tempfile
import unittest
from pathlib import Path

import compose_retro as cr

RETRO = """# Retrospectiva 2026

O ano foi bom. Ana ganhou tudo.

## Momentos marcantes

### Cafezinho épico (03/02)

Ana derrubou o café. Beto riu.

## Bordões

- **tlg?**: Abreviação usada por Ana. _Aparece em 10 mensagens, em 5 dias diferentes._

## Frases memoráveis

> “Chega de café”
> — Ana, 03/02

Contexto da frase.

> “Esta frase é longa demais para virar título de slide porque passa de cem caracteres, vejam só que absurdo isso aqui”
> — Beto, 04/02

Outro contexto.

## Awards

### Rei do Café

- **Ana**: Derrubou o café em 2026-02-03
- **beto**: Pediu mais café em 2026-02-04

### Categoria com um só

- **Ana**: Sozinha
"""


def person(name, **kw):
    base = dict(name=name, messages=100, share=10.0, avgChars=20.0, medianResponseSec=30, starts=5, enders=5,
                questionRate=5.0, nightMessages=0, audio=0, stickers=0, photos=0, laughPercent=5.0, signatureEmoji="😀")
    base.update(kw)
    return base


STATS = {"totalMessages": 1000, "people": [
    person("Ana", messages=600, share=60.0, nightMessages=9),
    person("Beto", messages=300, share=30.0, avgChars=80.0),
    person("Caio", messages=50, share=5.0, laughPercent=40.0)],
    "topics": {"byPerson": [{"name": "Ana", "categories": [{"name": "Esporte", "messages": 5}, {"name": "Outro", "messages": 4}]}]}}

BASE = {"slug": "2026", "pageTitle": "T", "isActive": False, "slides": [
    {"position": 1, "type": "intro", "title": "Retro", "description": "x"},
    {"position": 2, "type": "highlight", "title": "1.000 mensagens", "description": "d"},
    {"position": 3, "type": "custom_ranking", "title": "R", "items": [{"rank": 1, "label": "Ana"}]},
    {"position": 4, "type": "auto_user_stats", "metricKey": "summary"},
    {"position": 5, "type": "highlight", "title": "Evento de IA antigo", "description": "d"},
    {"position": 6, "type": "quote", "title": "frase antiga", "description": "d"}]}


class ParseTest(unittest.TestCase):
    def test_parse(self):
        r = cr.parse_retro(RETRO)
        self.assertIn("Ana ganhou tudo", r["summary"])
        self.assertEqual(r["moments"][0], {"title": "Cafezinho épico", "date": "03/02", "text": "Ana derrubou o café. Beto riu."})
        self.assertEqual(r["catchphrases"][0]["phrase"], "tlg?")
        self.assertEqual([q["author"] for q in r["quotes"]], ["Ana", "Beto"])
        self.assertEqual(r["quotes"][0]["context"], "Contexto da frase.")
        self.assertEqual(len(r["awards"]), 2)
        self.assertEqual(r["awards"][0]["nominees"][1]["name"], "beto")


class ProfileTest(unittest.TestCase):
    def setUp(self):
        self.retro = cr.parse_retro(RETRO)
        self.profiles = cr.build_profiles(STATS, self.retro, awards=True)

    def test_titles_unique_and_numbers_real(self):
        titles = [p["title"] for p in self.profiles]
        self.assertEqual(len(titles), len(set(titles)))
        ana = self.profiles[0]
        self.assertEqual(ana["name"], "Ana")
        self.assertIn("600 mensagens", ana["description"])

    def test_award_match_ignores_case_and_bordao(self):
        beto = next(p for p in self.profiles if p["name"] == "Beto")
        self.assertEqual(beto["awards"], ["Rei do Café"])
        ana = self.profiles[0]
        self.assertEqual(ana["catchphrases"], ["tlg?"])
        self.assertIn("indicado em 2 categorias", ana["description"])

    def test_humorista_needs_volume(self):
        caio = next(p for p in self.profiles if p["name"] == "Caio")
        self.assertNotEqual(caio["title"], "O Humorista")

    def test_topic_ignores_outro(self):
        self.assertEqual(self.profiles[0]["topics"], ["Esporte"])  # sem categoria dominante nos dados sintéticos


class ComposeTest(unittest.TestCase):
    def test_compose_replaces_ai_slides(self):
        retro = cr.parse_retro(RETRO)
        ed, notes = cr.compose(BASE, retro, cr.build_profiles(STATS, retro, awards=True), awards=True)
        titles = [s.get("title", "") for s in ed["slides"]]
        self.assertNotIn("Evento de IA antigo", titles)
        self.assertNotIn("frase antiga", titles)
        self.assertIn("Cafezinho épico", titles)
        self.assertIn("Chega de café", titles)
        self.assertIn("Awards: Rei do Café", titles)
        self.assertNotIn("Awards: Categoria com um só", titles)
        self.assertEqual(len(notes), 1)  # a frase longa
        self.assertEqual([s["position"] for s in ed["slides"]], list(range(1, len(ed["slides"]) + 1)))
        for s in ed["slides"]:
            self.assertLessEqual(len(s.get("title", "")), 100)
            self.assertLessEqual(len(s.get("description", "")), 400)

    def test_award_dates_are_not_scrubbed_as_phone(self):
        retro = cr.parse_retro(RETRO)
        ed, _ = cr.compose(BASE, retro, cr.build_profiles(STATS, retro, awards=True), awards=True)
        award = next(s for s in ed["slides"] if s.get("title") == "Awards: Rei do Café")
        subs = [i["sublabel"] for i in award["items"]]
        self.assertTrue(all("[número]" not in x for x in subs), subs)
        self.assertIn("03/02/2026", subs[0])

    def test_balance_awards_limits_and_reorders(self):
        mk = lambda c, ns: {"category": c, "nominees": [{"name": n, "reason": "r"} for n in ns]}
        awards = [mk("A", ["Ana", "Beto", "Caio"]), mk("B", ["Ana", "Beto", "Caio", "Duda"]), mk("C", ["Ana", "Beto", "Caio"]),
                  mk("D", ["Ana", "Duda", "Caio"])]
        out, notes = cr.balance_awards(awards, max_per_person=3, min_nominees=3)
        count = {}
        for a in out:
            self.assertGreaterEqual(len(a["nominees"]), 3)
            for n in a["nominees"]:
                count[n["name"]] = count.get(n["name"], 0) + 1
        self.assertEqual(count["Ana"], 3)  # Caio fica com 4: nenhuma categoria pode ficar com menos de 3
        self.assertTrue(notes)
        self.assertEqual(awards[1]["nominees"][0]["name"], "Ana")  # entrada intacta

    def test_overrides(self):
        retro = cr.parse_retro(RETRO)
        profs = cr.build_profiles(STATS, retro)
        cr.apply_overrides(profs, {"caio": {"title": "O Novo", "extra": "Frase à mão."}})
        caio = next(p for p in profs if p["name"] == "Caio")
        self.assertEqual(caio["title"], "O Novo")
        self.assertTrue(caio["description"].endswith("Frase à mão."))

    def test_default_has_no_awards_and_is_inactive(self):
        retro = cr.parse_retro(RETRO)
        profs = cr.build_profiles(STATS, retro)
        ed, _ = cr.compose({**BASE, "isActive": True}, retro, profs)
        self.assertFalse(any(s.get("title", "").startswith("Awards") for s in ed["slides"]))
        self.assertFalse(any("Awards" in s.get("description", "") for s in ed["slides"]))
        self.assertIs(ed["isActive"], False)
        self.assertTrue(all(p["awards"] == [] for p in profs))

    def test_music_is_added_only_when_given(self):
        retro = cr.parse_retro(RETRO)
        profs = cr.build_profiles(STATS, retro)
        self.assertNotIn("music", cr.compose(BASE, retro, profs)[0])
        m = {"url": "/wrapped/2026/tema.mp3", "title": "T", "artist": "A", "volume": 0.4}
        self.assertEqual(cr.compose(BASE, retro, profs, music=m)[0]["music"], m)

    def test_cli_music_path_vs_url(self):
        with tempfile.TemporaryDirectory() as d:
            d = Path(d)
            (d / "b.json").write_text(json.dumps(BASE)); (d / "s.json").write_text(json.dumps(STATS)); (d / "r.md").write_text(RETRO)
            for arg, key in (("2026/tema.mp3", "path"), ("/wrapped/a.mp3", "url")):
                cr.main(["--base", str(d / "b.json"), "--stats", str(d / "s.json"), "--retro", str(d / "r.md"),
                         "--out", str(d / "o.json"), "--report", str(d / "p.md"), "--musica", arg])
                m = json.loads((d / "o.json").read_text())["music"]
                self.assertEqual(m[key], arg)
                self.assertEqual({"path", "url"} - {key}, {k for k in ("path", "url") if k not in m})

    def test_report_lists_each_person(self):
        retro = cr.parse_retro(RETRO)
        rep = cr.validation_report(cr.build_profiles(STATS, retro), retro)
        for n in ("Ana", "Beto", "Caio"):
            self.assertIn(f"## {n} —", rep)

    def test_cli_writes_files(self):
        with tempfile.TemporaryDirectory() as d:
            d = Path(d)
            (d / "b.json").write_text(json.dumps(BASE))
            (d / "s.json").write_text(json.dumps(STATS))
            (d / "r.md").write_text(RETRO)
            rc = cr.main(["--base", str(d / "b.json"), "--stats", str(d / "s.json"), "--retro", str(d / "r.md"),
                          "--out", str(d / "o.json"), "--report", str(d / "p.md")])
            self.assertEqual(rc, 0)
            self.assertTrue(json.loads((d / "o.json").read_text())["slides"])
            self.assertIn("Perfis para validar", (d / "p.md").read_text())


if __name__ == "__main__":
    unittest.main()
