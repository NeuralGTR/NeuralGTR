"""The frozen real-search set (neuralgtr/evals/real_search.py), without network."""

import json

from neuralgtr.evals import real_search as rs


def test_page_text_and_public_host_check():
    assert rs.page_text("<html><script>x()</script><p>Hello&nbsp;<b>world</b></p></html>") == "Hello world"
    for url in ("http://127.0.0.1/", "http://10.0.0.1/x", "http://localhost:8080/", "file:///etc/passwd", "ftp://x"):
        assert not rs._public_host(url) and rs.fetch_page(url) == ""


def test_freeze_appends_new_questions_with_unique_ids(tmp_path, monkeypatch):
    calls = []

    def fake(q, url, k):
        calls.append(q)
        return [{"title": "T", "url": "https://e.example/a", "snippet": f"About {q}.", "published": "2026-01-05"}]

    monkeypatch.setattr(rs, "searxng", fake)
    out = tmp_path / "set.jsonl"
    rs.freeze(["What is A?", "What is B?"], out, "http://searx", fetch=False)
    rs.freeze(["What is B?", "What is C?"], out, "http://searx", fetch=False)
    rows = [json.loads(ln) for ln in out.read_text().splitlines()]
    assert [r["id"] for r in rows] == ["rs-0001", "rs-0002", "rs-0003"] and calls[-1] == "What is C?"
    assert rows[0]["sources"][0]["text"].startswith("Published: 2026-01-05\n") and not rows[0]["labeled"]


def test_only_labeled_rows_are_scored(tmp_path):
    row = {
        "id": "rs-0001",
        "question": "What was Ostmark's population in 2025?",
        "today": "2026-11-24",
        "sources": [
            {"n": 1, "title": "Ostmark", "url": "https://a.example", "text": "Ostmark had 41,200 people in 2025."},
            {"n": 2, "title": "Old", "url": "https://b.example", "text": "Ostmark had 39,800 people in 2019."},
        ],
        "answer_n": 1,
        "also_ok": [],
        "must": ["41,200"],
        "never": ["39,800"],
        "missing": False,
        "labeled": True,
        "note": "",
    }
    path = tmp_path / "set.jsonl"
    path.write_text(json.dumps(row) + "\n" + json.dumps(row | {"id": "rs-0002", "labeled": False}) + "\n")
    good = rs.run_real_search_evals(lambda m: "Ostmark had 41,200 people in 2025 [1].", path)
    bad = rs.run_real_search_evals(lambda m: "Ostmark had 39,800 people [2] [7].", path)
    assert good["summary"]["real_search_correct_rate"] == 1.0 and good["real_search_set"]["cases"] == 1
    assert bad["summary"]["real_search_correct_rate"] == 0.0 and bad["summary"]["real_search_invalid_rate"] == 1.0
    assert len(good["real_search_set"]["sha256"]) == 64
