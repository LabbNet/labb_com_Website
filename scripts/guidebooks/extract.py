"""Turn the public guidebook PDFs into chapter HTML for labb.com (content/guidebooks/<slug>.json).

Run:  python3 scripts/guidebooks/extract.py
Keeps chapter text, headings, lists, callouts and tables. Leaves out front matter, appendices (policy and form
templates, answer keys, glossary), chapter review questions, answer keys and sign-off sheets, figures and
diagram labels, and running headers and footers. Chapters that repeat one already published (industry editions)
are skipped and linked to the first copy instead.
"""
import json, re, html, sys
from pathlib import Path
import pymupdf as fitz
import wordninja

ROOT = Path(__file__).resolve().parents[2]
SRC = ROOT / "private" / "member-files"
OUT = ROOT / "content" / "guidebooks"

# Order matters: the first book to publish a chapter owns it.
BOOKS = [
    ("employers-guidebook", "labbhr-employers-guidebook-v1.2.1.pdf"),
    ("construction-screening-guidebook", "labbhr-construction-screening-guidebook-q4-2026-v1.70.pdf"),
    ("manufacturing-screening-guidebook", "labbhr-manufacturing-screening-guidebook-q4-2026-v1.71.pdf"),
    ("logistics-screening-guidebook", "labbhr-logistics-screening-guidebook-q4-2026-v1.70.pdf"),
    ("healthcare-screening-guidebook", "labbhr-employer-guidebook-healthcare-v1.2.1.pdf"),
    ("hospitality-screening-guidebook", "labbhr-employer-guidebook-hospitality-v1.2.1.pdf"),
    ("drug-testing-cost-guidebook", "labbhr-drug-testing-cost-guidebook-q4-2026-v1.30.pdf"),
]
ORANGE = 0xCF743C
SKIP_PAGE = re.compile(r"^(C ?H ?A ?P ?T ?E ?R +R ?E ?V ?I ?E ?W|T ?R ?A ?I ?N ?E ?R +U ?S ?E|Answer key|Check your understanding|CHAPTER \d+ REVIEW|S ?I ?G ?N ?- ?O ?F ?F)$", re.I)
REVIEW_MARK = re.compile(r"CHAPTER\d*REVIEW|TRAINERUSE|ANSWERKEY|CHECKYOURUNDERSTANDING|SIGN-OFF")
CHAP = re.compile(r"^Chapter\s+(\d+)\s*[:.]\s*(.+)$")

def slugify(s):
    return re.sub(r"[^a-z0-9]+", "-", s.lower().replace("’", "").replace("'", "")).strip("-")[:70]

def spaced(t):  # "H E A L T H C A R E  N O T E" -> "HEALTHCARE NOTE"
    t = t.strip()
    if re.fullmatch(r"(?:\S ){2,}\S(?:\s+(?:\S ){0,}\S)*", t) and len(t.replace(" ", "")) * 1.6 < len(t) + 2:
        return re.sub(r"\s{2,}", "  ", t).replace("  ", "\0").replace(" ", "").replace("\0", " ")
    return t

def esc(t):
    return html.escape(t, quote=False)

def line_html(spans):
    out = []
    for s in spans:
        t = s["text"]
        if not t: continue
        bold = "Bold" in s["font"] or "SemiBold" in s["font"]
        it = "Italic" in s["font"]
        e = esc(t)
        if bold and e.strip(): e = f"<strong>{e}</strong>"
        elif it and e.strip(): e = f"<em>{e}</em>"
        out.append(e)
    h = "".join(out)
    return re.sub(r"</strong>(\s*)<strong>", r"\1", h)

def page_items(page, body):
    """Ordered items for one page: (kind, html, meta). Kinds: h2, h3, p, li, label, table."""
    H = page.rect.height
    items = []
    tables = []
    try:
        for t in page.find_tables().tables:
            rows = [r for r in t.extract() if any((c or "").strip() for c in r)]
            if len(rows) >= 2 and len(rows[0]) >= 2:
                tables.append((fitz.Rect(t.bbox), rows))
    except Exception:
        pass
    def in_table(b):
        r = fitz.Rect(b)
        return any(tr.intersects(r) and (tr & r).get_area() > 0.6 * r.get_area() for tr, _ in tables)
    placed = set()
    blocks = page.get_text("dict")["blocks"]
    for b in blocks:
        if "lines" not in b: continue
        y0 = b["bbox"][1]
        if y0 > H - 70: continue  # footer
        if in_table(b["bbox"]):
            for i, (tr, rows) in enumerate(tables):
                if i not in placed and tr.intersects(fitz.Rect(b["bbox"])):
                    placed.add(i)
                    items.append(("table", rows, {"y": tr.y0}))
            continue
        lines = []
        for l in b["lines"]:
            sp = [s for s in l["spans"] if s["text"].strip()]
            if sp: lines.append((l, sp))
        if not lines: continue
        first = lines[0][1][0]
        size, font, color = first["size"], first["font"], first["color"]
        text = " ".join("".join(s["text"] for s in sp) for _, sp in lines).strip()
        is_bold = "Bold" in font
        if color == ORANGE and size < 8 and is_bold:
            items.append(("label", spaced(text), {"y": y0})); continue
        if size < 7.4: continue  # diagram labels, small print
        if color in (0x66727C, 0x6B7280) and text.startswith("Figure"): continue
        if color == 0xFFFFFF: continue  # text on dark diagram shapes
        if size >= body * 1.6 and is_bold:
            items.append(("h2", esc(text), {"y": y0})); continue
        if size >= body * 1.2 and is_bold:
            items.append(("h3", esc(text), {"y": y0})); continue
        # body: split into paragraphs/bullets by line starts
        cur = None
        for l, sp in lines:
            t = "".join(s["text"] for s in sp).strip()
            h = line_html(sp).strip()
            if t.startswith("•") or t.startswith("▪") or t.startswith("◦"):
                if cur: items.append(cur)
                cur = ("li", re.sub(r"^(<strong>)?[•▪◦]\s*", r"\1", h), {"y": l["bbox"][1]})
            elif cur is None:
                cur = ("p", h, {"y": l["bbox"][1]})
            else:
                joiner = "" if cur[1].endswith("-") else " "
                cur = (cur[0], cur[1] + joiner + h, cur[2])
        if cur: items.append(cur)
    return items

def footer_chapter(page):
    H = page.rect.height
    for b in page.get_text("dict")["blocks"]:
        for l in b.get("lines", []):
            if l["bbox"][1] < H - 70: continue
            t = "".join(s["text"] for s in l["spans"]).strip()
            m = CHAP.match(t)
            if m: return int(m.group(1)), m.group(2).strip()
            if re.match(r"^(Appendix|Glossary|Index|About|Contents|Introduction|Before you begin|How to use)", t, re.I): return None, t
    return None, None

def body_size(doc):
    from collections import Counter
    c = Counter()
    for p in doc.pages(5, min(doc.page_count, 30)):
        for b in p.get_text("dict")["blocks"]:
            if b["bbox"][1] > p.rect.height - 70: continue
            for l in b.get("lines", []):
                for s in l["spans"]:
                    if len(s["text"].strip()) > 20: c[round(s["size"], 1)] += len(s["text"])
    return c.most_common(1)[0][0]

def table_html(rows):
    clean = lambda c: esc(re.sub(r"\s+", " ", spaced((c or "").replace("\n", " "))).strip())
    merged = []
    for r in rows:  # a row that wraps onto a second line comes back with empty leading cells
        if merged and len(r) > 1 and not (r[0] or "").strip() and any((c or "").strip() for c in r):
            merged[-1] = [((a or "") + " " + (b or "")).strip() for a, b in zip(merged[-1], r)]
        else:
            merged.append(list(r))
    rows = merged
    head = "".join(f"<th>{clean(c)}</th>" for c in rows[0])
    body = "".join("<tr>" + "".join(f"<td>{clean(c)}</td>" for c in r) + "</tr>" for r in rows[1:])
    return f'<div class="gb-table"><table><thead><tr>{head}</tr></thead><tbody>{body}</tbody></table></div>'

ACRONYMS = {"dot": "DOT", "osha": "OSHA", "cpp": "CPP", "thc": "THC", "mro": "MRO", "fcra": "FCRA", "eeoc": "EEOC", "ada": "ADA", "hr": "HR", "faa": "FAA", "fmcsa": "FMCSA", "cdl": "CDL", "ecc f": "eCCF", "eccf": "eCCF", "gc": "GC", "lc": "LC", "ms": "MS", "svt": "SVT", "etg": "EtG", "labb": "Labb", "labbhr": "LabbHR"}

def words_of(t):
    """Readable words from a squeezed or letter-spaced label: 'L E A R N I N G O B J E C T I V E S' or 'Learningobjectives'."""
    out = []
    for tok in re.findall(r"[A-Za-z]+|[^A-Za-z\s]+", t.replace(" ", "")):
        if tok.isalpha() and len(tok) > 3:
            out.extend(wordninja.split(tok.lower()))
        else:
            out.append(tok if not tok.isalpha() else tok.lower())
    s = " ".join(out)
    s = re.sub(r"\s+([.,)%:])", r"\1", s).replace("( ", "(")
    s = re.sub(r"(\d) \. (\d)", r"\1.\2", s)
    s = " ".join(ACRONYMS.get(w, w) for w in s.split())
    for a, b in (("positiv it y", "positivity"), (" ' ", "'"), (" - ", "-"), ("Labb station", "Labb Station"), ("labb station", "Labb Station")):
        s = s.replace(a, b)
    return s[:1].upper() + s[1:]

def split_label(t):
    """'S E C T I O N 1 . 2 What a program protects' -> ('Section 1.2', 'What a program protects')."""
    t = t.strip()
    m = re.match(r"^((?:\S ){2,}\S)(?:\s+(.*))?$", t)
    if m and all(len(x) == 1 for x in m.group(1).split(" ")):
        return words_of(m.group(1)), (m.group(2) or "").strip()
    if " " not in t:
        return words_of(t), ""
    return t, ""

def is_toc(rows):
    return all(re.fullmatch(r"\d{1,3}", (r[-1] or "").strip()) for r in rows) and len(rows[0]) <= 3

def render(items):
    out, ul = [], []
    tables_seen = []  # (index in out, rows): a table continued on the next page is joined to the first part
    skipping = False  # inside an exercise (practice questions): skip to the next heading
    def flush():
        nonlocal ul
        if ul: out.append("<ul>" + "".join(f"<li>{x}</li>" for x in ul) + "</ul>"); ul = []
    objectives = False
    for kind, h, meta in items:
        if kind in ("h2", "h3"): skipping = False
        if kind not in ("p", "li"): objectives = False
        if kind == "label":
            lab, rest = split_label(h)
            low = lab.lower()
            if re.match(r"^(section|part|chapter)\b", low):
                skipping = False
                flush()
                if rest: out.append(f"<h2>{esc(rest)}</h2>")
                continue
            if re.match(r"^(exercise|try it|quick check|practice)\b", low):
                flush(); skipping = True; continue
            if re.match(r"^[A-D] [A-Z]", h.strip()): continue  # answer options
        if skipping: continue
        if kind != "li" and not (kind == "p" and objectives): flush()
        if kind == "label":
            lab, rest = split_label(h)
            if re.match(r"^tool\b", lab.lower()) and rest:
                out.append(f"<h3>{esc(rest)}</h3>"); continue
            out.append(f'<p class="gb-label">{esc(lab)}{(" <span>" + esc(rest) + "</span>") if rest else ""}</p>')
            objectives = lab.lower().startswith("learning objectives")
        elif kind == "h2": out.append(f"<h2>{h}</h2>")
        elif kind == "h3": out.append(f"<h3>{h}</h3>")
        elif kind == "li":
            if re.sub(r"<[^>]+>|\s", "", h): ul.append(h)
        elif kind == "p" and re.fullmatch(r"\s*(<strong>)?\d{1,2}\.?(</strong>)?\s*", h):
            continue  # list numbers printed apart from their text
        elif kind == "p" and objectives:
            ul.append(h)
        elif kind == "p" and out and out[-1].startswith(("<h2>", "<h3>")) and re.match(r"^[a-z(]", re.sub(r"<[^>]+>", "", h)) and len(h) < 80:
            tag = out[-1][1:3]
            out[-1] = out[-1][:-5] + " " + h + f"</{tag}>"
        elif kind == "p":
            prev = out[-1] if out else ""
            if prev.startswith("<p>") and not re.search(r"[.:!?\u201d\")]\s*(</strong>|</em>)?</p>$", prev) and not h.startswith("<strong>"):
                out[-1] = prev[:-4] + " " + h + "</p>"
            else:
                out.append(f"<p>{h}</p>")
        elif kind == "table":
            if is_toc(h): continue
            if tables_seen and tables_seen[-1][0] == len(out) - 1 and [x.strip().lower() for x in tables_seen[-1][1][0]] == [x.strip().lower() for x in (c or "" for c in h[0])]:
                rows = tables_seen[-1][1] + h[1:]
                out[-1] = table_html(rows); tables_seen[-1] = (len(out) - 1, rows)
            else:
                out.append(table_html(h)); tables_seen.append((len(out) - 1, [[c or "" for c in r] for r in h]))
    flush()
    return "\n".join(out)

def words(t):
    t = re.sub(r"<[^>]+>", " ", t).lower()
    return set(s.strip() for s in re.split(r"(?<=[.!?])\s+", t) if len(s.strip()) > 60)

def extract(slug, fname):
    doc = fitz.open(SRC / fname)
    body = body_size(doc)
    chapters, cur = [], None
    pending = []
    for page in doc:
        n, title = footer_chapter(page)
        if n is None:
            cur = None; continue
        if not cur or cur["n"] != n:
            cur = {"n": n, "title": title, "slug": slugify(title), "items": [], "review": False}
            chapters.append(cur)
        # Reviews, answer keys and sign-off sheets close each chapter: skip from there to the next chapter.
        if cur["review"]: continue
        items = page_items(page, body)
        if any(k in ("label", "h2", "h3") and REVIEW_MARK.search(re.sub(r"<[^>]+>|\s", "", str(t)).upper()) for k, t, _ in items):
            cur["review"] = True; continue
        # join a paragraph split across pages
        if cur["items"] and items and cur["items"][-1][0] == "p" and items[0][0] == "p" and not re.search(r"[.:!?”\")]\s*(</strong>|</em>)?$", cur["items"][-1][1]):
            last = cur["items"].pop()
            items[0] = ("p", last[1] + " " + items[0][1], items[0][2])
        cur["items"].extend(items)
    out = []
    for c in chapters:
        h = render(c["items"])
        h = re.sub(r"\s*Draft for review\s*", " ", h)
        plain = re.sub(r"<[^>]+>", " ", h)
        if len(plain.split()) < 80: continue
        out.append({"n": c["n"], "title": c["title"], "slug": c["slug"], "html": h})
    return out

if __name__ == "__main__":
    OUT.mkdir(parents=True, exist_ok=True)
    seen = []  # (sentences, book, chapter slug, title)
    index = []
    for slug, fname in BOOKS:
        chs = extract(slug, fname)
        kept = []
        for c in chs:
            w = words(c["html"])
            dup = next(((b, s, t) for (sw, b, s, t) in seen if w and len(w & sw) / len(w) >= 0.5), None)
            if dup:
                kept.append({"n": c["n"], "title": c["title"], "slug": c["slug"], "same_as": {"book": dup[0], "chapter": dup[1], "title": dup[2]}})
            else:
                seen.append((w, slug, c["slug"], c["title"]))
                kept.append(c)
        (OUT / f"{slug}.json").write_text(json.dumps({"slug": slug, "source": fname, "chapters": kept}, ensure_ascii=False, indent=1))
        pub = [c for c in kept if "html" in c]
        index.append((slug, len(kept), len(pub), sum(len(re.sub(r"<[^>]+>", " ", c["html"]).split()) for c in pub)))
    for row in index: print("%-36s chapters %2d  published %2d  words %6d" % row)
