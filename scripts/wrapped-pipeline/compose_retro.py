"""Monta o JSON do Wrapped com a retrospectiva (momentos, bordões, frases, Awards) e um perfil por pessoa.

Parte de um `wrapped_output.json` já gerado (rankings e slides do app) e acrescenta, só com código:
os capítulos da retrospectiva revisada e um slide de perfil por pessoa, montado dos números do
`chat_stats.json` (nenhuma IA, nenhum número inventado). Também grava um relatório em Markdown para
validar cada perfil antes de publicar. Tudo local; nada sai do computador.

    python3 compose_retro.py --retro ../chat-insights/output/reais/retrospectiva-2026.md \
        --stats ../chat-insights/output/chat_stats.json
"""
from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path
from typing import Any

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from build_wrapped import cut, fmt_int  # noqa: E402  (mesmos limites do frontend e o scrub de telefone/e-mail)

MIN_MSGS_HUMORISTA = 500  # quem fala pouco não ganha "humorista" por 2 piadas
MIN_MSGS_RATE = 300       # taxas (resposta, perguntas, textão) só valem com volume
MAX_RANK = 4              # traço em 5º lugar ou pior não define ninguém
MIN_COUNT = 10            # contagem pequena (1 áudio) não é traço
RATE_KEYS = ("avgChars", "medianResponseSec", "questionRate")


# ── leitura da retrospectiva (Markdown gerado por retrospectiva.py) ──

def _sections(md: str) -> dict[str, str]:
    out: dict[str, str] = {}
    cur = None
    for line in md.splitlines():
        if line.startswith("## "):
            cur = line[3:].strip().casefold()
            out[cur] = ""
        elif cur is not None:
            out[cur] += line + "\n"
    return out


def _blocks(text: str) -> list[tuple[str, str]]:
    """Subseções `### título` → [(título, corpo)]."""
    res: list[tuple[str, str]] = []
    title, body = None, []
    for line in text.splitlines():
        if line.startswith("### "):
            if title is not None:
                res.append((title, "\n".join(body).strip()))
            title, body = line[4:].strip(), []
        elif title is not None:
            body.append(line)
    if title is not None:
        res.append((title, "\n".join(body).strip()))
    return res


def parse_retro(md: str) -> dict[str, Any]:
    """{summary, moments[{title,date,text}], catchphrases[{phrase,meaning,detail}],
    quotes[{text,author,date,context}], awards[{category,nominees[{name,reason}]}]}."""
    secs = _sections(md)
    head = md.split("\n## ", 1)[0]
    summary = " ".join(l.strip() for l in head.splitlines() if l.strip() and not l.startswith("#"))

    moments = []
    for title, body in _blocks(secs.get("momentos marcantes", "")):
        m = re.match(r"(.*?)\s*\((\d{2}/\d{2})\)\s*$", title)
        moments.append({"title": m.group(1) if m else title, "date": m.group(2) if m else "", "text": " ".join(body.split())})

    catch = []
    for line in secs.get("bordões", "").splitlines():
        m = re.match(r"- \*\*(.+?)\*\*:\s*(.*?)\s*(?:_(.*)_)?\s*$", line)
        if m:
            catch.append({"phrase": m.group(1), "meaning": m.group(2), "detail": m.group(3) or ""})

    quotes = []
    chunks = re.split(r"\n\s*\n(?=>)", secs.get("frases memoráveis", "").strip())
    for ch in chunks:
        lines = [l for l in ch.strip().splitlines() if l.strip()]
        q = next((l for l in lines if l.startswith("> “") or l.startswith('> "')), None)
        a = next((l for l in lines if l.startswith("> —")), None)
        if not (q and a):
            continue
        am = re.match(r"> —\s*(.+?),\s*(\d{2}/\d{2})\s*$", a)
        if not am:
            continue
        ctx = " ".join(l for l in lines if not l.startswith(">")).strip()
        quotes.append({"text": q[2:].strip().strip("“”\""), "author": am.group(1), "date": am.group(2), "context": ctx})

    awards = []
    for title, body in _blocks(secs.get("awards", "")):
        noms = []
        for line in body.splitlines():
            m = re.match(r"- \*\*(.+?)\*\*:\s*(.*)$", line)
            if m:
                noms.append({"name": m.group(1), "reason": m.group(2).strip()})
        awards.append({"category": title, "nominees": noms})
    return {"summary": summary, "moments": moments, "catchphrases": catch, "quotes": quotes, "awards": awards}


# ── perfis ──

# (chave em chat_stats.people, maior_vence, título, texto com o número)
TRAITS: list[tuple[str, bool, str, str]] = [
    ("messages", True, "O Dono do Grupo", "dono de {share:.0f}% de tudo que foi dito"),
    ("avgChars", True, "O Escritor", "{avgChars:.0f} caracteres por mensagem"),
    ("nightMessages", True, "O Corujão", "{nightMessages} mensagens de madrugada"),
    ("stickers", True, "O Figurinheiro", "{stickers} figurinhas"),
    ("photos", True, "O Fotógrafo", "{photos} fotos"),
    ("laughPercent", True, "O Humorista", "{laughPercent:.0f}% das mensagens rendem risada"),
    ("medianResponseSec", False, "O Relâmpago", "responde em {medianResponseSec}s (mediana)"),
    ("questionRate", True, "O Entrevistador", "{questionRate:.0f}% das mensagens são perguntas"),
    ("starts", True, "O Puxa-Assunto", "{starts} conversas iniciadas"),
    ("enders", True, "O Ponto Final", "{enders} conversas encerradas"),
    ("audio", True, "O Sommelier de Áudio", "{audio} áudios"),
]


def _key(name: str) -> str:
    return " ".join(name.casefold().split())


def assign_titles(people: list[dict]) -> dict[str, tuple[str, str]]:
    """Um título por pessoa, sem repetir: pares (pessoa, traço) entram do melhor posto para o pior.

    O líder de um traço leva o título; quem não lidera nada leva o traço em que está mais bem colocado
    entre os que sobraram (o texto diz a posição, ex.: "2º do grupo"). Taxas só contam com volume mínimo.
    """
    pairs: list[tuple[int, int, str, str, str]] = []  # (posto, ordem do traço, nome, título, texto)
    for order, (key, high, title, text) in enumerate(TRAITS):
        need = MIN_MSGS_HUMORISTA if key == "laughPercent" else (MIN_MSGS_RATE if key in RATE_KEYS else 1)
        pool = [p for p in people if p.get(key) is not None and p.get("messages", 0) >= need]
        if key in ("audio", "stickers", "photos", "nightMessages"):
            pool = [p for p in pool if p[key] >= MIN_COUNT]
        pool.sort(key=lambda p: (-p[key] if high else p[key], p["name"]))
        for rank, p in enumerate(pool[:MAX_RANK], 1):
            t = text.format(**p)
            pairs.append((rank, order, p["name"], title, t if rank == 1 else f"{t} ({rank}º do grupo)"))
    titles: dict[str, tuple[str, str]] = {}
    taken: set[str] = set()
    for rank, _, name, title, txt in sorted(pairs):
        if name not in titles and title not in taken:
            titles[name] = (title, txt)
            taken.add(title)
    return titles


def build_profiles(stats: dict[str, Any], retro: dict[str, Any], *, awards: bool = False) -> list[dict[str, Any]]:
    people = stats["people"]
    titles = assign_titles(people)
    by_topic = {_key(p["name"]): p.get("categories", []) for p in stats.get("topics", {}).get("byPerson", [])}
    total = stats["totalMessages"] or 1
    group_top = next(iter(sorted(stats.get("topics", {}).get("categories", []), key=lambda c: -c.get("messages", 0))), {}).get("name")
    out = []
    for p in sorted(people, key=lambda p: -p["messages"]):
        k = _key(p["name"])
        title, trait_txt = titles.get(p["name"], (None, None))
        cats = [c["name"] for c in by_topic.get(k, []) if c["name"] not in ("Outro", group_top)][:2]
        pr_awards = [a["category"] for a in retro["awards"] if any(_key(n["name"]) == k for n in a["nominees"])] if awards else []
        phrases = [c["phrase"] for c in retro["catchphrases"] if re.search(rf"\b{re.escape(p['name'])}\b", c["meaning"] + c["detail"], re.I)]
        if not title:
            title = f"O Especialista em {cats[0]}" if cats else "A Presença Discreta"
        parts = [f"{fmt_int(p['messages'])} mensagens"]
        if trait_txt:
            parts.append(trait_txt)
        if p.get("signatureEmoji"):
            parts.append(f"emoji de sempre {p['signatureEmoji']}")
        if cats:
            parts.append("fala mais de " + " e ".join(cats))
        if awards and pr_awards:
            parts.append(f"indicado em {len(pr_awards)} categoria{'s' if len(pr_awards) > 1 else ''} do Awards")
        if phrases:
            parts.append(f"bordão: {phrases[0]}")
        pct = p["messages"] / total * 100
        out.append({"name": p["name"], "title": title, "facts": p, "topics": cats, "awards": pr_awards, "catchphrases": phrases,
                    "description": "; ".join(parts) + ".", "share_check": round(pct, 1)})
    return out


# ── equilíbrio dos créditos ──

def balance_awards(awards: list[dict], max_per_person: int = 5, min_nominees: int = 3) -> tuple[list[dict], list[str]]:
    """Limita quantas categorias cada pessoa disputa e põe quem tem menos indicações na frente.

    Enquanto alguém passar do limite, tira a pessoa da categoria em que ela é a última da fila, desde que
    a categoria continue com `min_nominees`. A ordem dos indicados não é ranking: só decide quem abre o slide.
    """
    cats = [{"category": a["category"], "nominees": list(a["nominees"])} for a in awards]
    notes: list[str] = []
    while True:
        count: dict[str, int] = {}
        for a in cats:
            for n in a["nominees"]:
                count[_key(n["name"])] = count.get(_key(n["name"]), 0) + 1
        over = sorted((k for k, c in count.items() if c > max_per_person), key=lambda k: -count[k])
        done = True
        for k in over:
            for a in sorted(cats, key=lambda a: -len(a["nominees"])):
                names = [_key(n["name"]) for n in a["nominees"]]
                if k in names and len(names) > min_nominees:
                    gone = a["nominees"].pop(len(names) - 1 - names[::-1].index(k))
                    notes.append(f"{gone['name']} saiu de “{a['category']}” (limite de {max_per_person} indicações por pessoa)")
                    done = False
                    break
            if not done:
                break
        if done:
            break
    for a in cats:  # quem tem menos indicações abre o slide
        a["nominees"].sort(key=lambda n: count.get(_key(n["name"]), 0))
    return cats, notes


def apply_overrides(profiles: list[dict[str, Any]], overrides: dict[str, dict[str, str]]) -> None:
    """`perfis_manuais.json`: {"Nome": {"title": "...", "extra": "frase escrita à mão"}} — o texto é seu, não do código."""
    ov = {_key(k): v for k, v in overrides.items()}
    for pr in profiles:
        o = ov.get(_key(pr["name"]))
        if not o:
            continue
        if o.get("title"):
            pr["title"] = o["title"]
        if o.get("extra"):
            pr["description"] = pr["description"].rstrip(".") + ". " + o["extra"].strip()


# ── edição ──

_ISO = re.compile(r"\b(\d{4})-(\d{2})-(\d{2})\b")


def br_dates(s: str) -> str:
    """2026-02-03 → 03/02/2026. Sem isso o filtro de telefone (`cut`) troca a data por "[número]"."""
    return _ISO.sub(lambda m: f"{m.group(3)}/{m.group(2)}/{m.group(1)}", s)


def _item(rank: int, label: str, sub: str | None = None) -> dict:
    sub = br_dates(sub) if sub else sub
    d = {"rank": rank, "label": cut(label, 80)}
    if sub:
        d["sublabel"] = cut(sub, 160)
    return d


def compose(base: dict[str, Any], retro: dict[str, Any], profiles: list[dict[str, Any]], *, max_quotes: int = 10, awards: bool = False,
            music: dict[str, Any] | None = None) -> tuple[dict[str, Any], list[str]]:
    """Mantém os slides de números do `base` (intro, rankings, app) e troca os de IA pela retrospectiva + perfis."""
    keep = [s for s in base["slides"] if s["type"] in ("intro", "custom_ranking", "auto_user_stats") or
            (s["type"] == "highlight" and s.get("title", "").endswith("mensagens")) or
            (s["type"] == "highlight" and re.match(r"^\w+, \d+h$", s.get("title", "")))]
    notes: list[str] = []
    slides: list[dict] = [{k: v for k, v in s.items() if k != "position"} for s in keep]
    if retro["summary"]:
        slides.append({"type": "highlight", "title": "O ano do grupo", "description": cut(retro["summary"], 400)})
    for m in retro["moments"]:
        slides.append({"type": "highlight", "title": cut(m["title"], 100), "description": cut(f"{m['date']} — {m['text']}", 400)})
    if retro["catchphrases"]:
        slides.append({"type": "custom_ranking", "title": "Os Bordões do Ano", "description": "As frases que o grupo não largou.",
                       "items": [_item(i, c["phrase"], c["meaning"]) for i, c in enumerate(retro["catchphrases"][:5], 1)]})
    used = 0
    for q in retro["quotes"]:
        if used >= max_quotes:
            break
        if len(q["text"]) > 100:
            notes.append(f"frase longa demais para o título (>100), ignorada: “{q['text'][:40]}…” — {q['author']}")
            continue
        slides.append({"type": "quote", "title": q["text"], "description": cut(f"— {q['author']}, {q['date']}", 400)})
        used += 1
    for a in retro["awards"] if awards else []:
        if len(a["nominees"]) >= 2:
            slides.append({"type": "custom_ranking", "title": cut(f"Awards: {a['category']}", 100),
                           "description": "Indicados, em ordem de aparição (a votação é do grupo).",
                           "items": [_item(i, n["name"], n["reason"]) for i, n in enumerate(a["nominees"][:5], 1)]})
    for pr in profiles:
        slides.append({"type": "highlight", "title": cut(f"{pr['name']}: {pr['title']}", 100), "description": cut(pr["description"], 400)})
    for i, s in enumerate(slides, 1):
        s["position"] = i
    out = {**base, **({"music": music} if music else {}), "isActive": False, "slides": [{"position": s.pop("position"), **s} for s in slides]}  # quem ativa é você, em /admin/wrapped
    return out, notes


def validation_report(profiles: list[dict[str, Any]], retro: dict[str, Any]) -> str:
    """Markdown para o grupo validar: tudo que cada perfil afirma, com a fonte."""
    L = ["# Perfis para validar", "",
         "Cada afirmação vem de um número do chat (`chat_stats.json`) ou da retrospectiva revisada. Marque o que estiver errado.", ""]
    for pr in profiles:
        f = pr["facts"]
        L += [f"## {pr['name']} — {pr['title']}", "", f"> {pr['description']}", "",
              f"- Mensagens: {fmt_int(f['messages'])} ({f['share']}%) · média {f['avgChars']} caracteres · resposta mediana {f['medianResponseSec']}s",
              f"- Inicia {f['starts']} conversas e encerra {f['enders']} · {f['questionRate']}% perguntas · risada {f['laughPercent']}%",
              f"- Madrugada: {f['nightMessages']} · áudios {f['audio']} · figurinhas {f['stickers']} · fotos {f['photos']} · emoji {f.get('signatureEmoji', '-')}"]
        if pr["topics"]:
            L.append("- Assuntos: " + ", ".join(pr["topics"]))
        if pr["awards"]:
            L.append("- Awards: " + "; ".join(pr["awards"]))
        mine = [m for m in retro["moments"] if re.search(rf"\b{re.escape(pr['name'])}\b", m["text"], re.I)]
        if mine:
            L.append("- Aparece nos momentos: " + "; ".join(f"{m['title']} ({m['date']})" for m in mine))
        qs = [q for q in retro["quotes"] if _key(q["author"]) == _key(pr["name"])]
        if qs:
            L.append("- Frases: " + " | ".join(f"“{q['text']}” ({q['date']})" for q in qs[:3]))
        L += ["", "- [ ] título ok   - [ ] números ok   - [ ] nada que ele(a) não queira publicar", ""]
    return "\n".join(L)


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--base", default=str(HERE / "output" / "wrapped_output.json"))
    p.add_argument("--retro", required=True, help="retrospectiva-AAAA.md (versão com os nomes)")
    p.add_argument("--stats", required=True, help="chat_stats.json")
    p.add_argument("--out", default=str(HERE / "output" / "wrapped_retro.json"))
    p.add_argument("--report", default=str(HERE / "output" / "perfis-para-validar.md"))
    p.add_argument("--max-quotes", type=int, default=10)
    p.add_argument("--awards", action="store_true", help="inclui os slides de indicados do Awards (padrão: fora da retrospectiva)")
    p.add_argument("--musica", help="áudio de fundo: arquivo no bucket privado (ex.: 2026/tema.mp3, recomendado) ou /caminho ou https (público)")
    p.add_argument("--musica-titulo")
    p.add_argument("--musica-artista")
    p.add_argument("--musica-volume", type=float, default=0.4)
    p.add_argument("--max-indicacoes", type=int, default=5, help="categorias do Awards por pessoa (equilibra os créditos)")
    p.add_argument("--perfis-manuais", default=str(HERE / "raw_data" / "perfis_manuais.json"),
                   help="título/frase escritos à mão por pessoa (opcional; fica no raw_data, ignorado pelo git)")
    a = p.parse_args(argv)
    base = json.loads(Path(a.base).read_text(encoding="utf-8"))
    stats = json.loads(Path(a.stats).read_text(encoding="utf-8"))
    retro = parse_retro(Path(a.retro).read_text(encoding="utf-8"))
    award_notes: list[str] = []
    if a.awards:
        retro["awards"], award_notes = balance_awards(retro["awards"], a.max_indicacoes)
    profiles = build_profiles(stats, retro, awards=a.awards)
    if Path(a.perfis_manuais).exists():
        apply_overrides(profiles, json.loads(Path(a.perfis_manuais).read_text(encoding="utf-8")))
    edition, notes = compose(base, retro, profiles, max_quotes=a.max_quotes, awards=a.awards,
                               music={**({"url": a.musica} if a.musica.startswith(("/", "http")) else {"path": a.musica}), "title": a.musica_titulo, "artist": a.musica_artista, "volume": a.musica_volume} if a.musica else None)
    Path(a.out).write_text(json.dumps(edition, ensure_ascii=False, indent=2), encoding="utf-8")
    Path(a.report).write_text(validation_report(profiles, retro), encoding="utf-8")
    print(f"✔ {len(edition['slides'])} slides → {a.out}\n✔ {len(profiles)} perfis → {a.report}")
    for n in award_notes + notes:
        print("! " + n)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
