#!/usr/bin/env python3
"""Modellversuch der Hilfe-Suche (Phase 0): Suchmodell kürzen und für den Browser bauen.

Nimmt `intfloat/multilingual-e5-small` (MIT), behält nur die Wortteile, die in
deutschen und englischen Texten vorkommen, und schreibt ein Modell im Aufbau,
den transformers.js erwartet:

    <out>/<name>/config.json
    <out>/<name>/tokenizer.json, tokenizer_config.json, special_tokens_map.json
    <out>/<name>/onnx/model.onnx            (float32)
    <out>/<name>/onnx/model_quantized.onnx  (int8, das lädt der Browser)

Das Kürzen ändert die Rechnung des Modells nicht, nur das Vokabular: Wörter
aus den behaltenen Wortteilen ergeben genau dieselben Vektoren. Seltene Wörter
werden in kleinere Teile zerlegt. Wie stark sich das auswirkt, misst das
Skript selbst (Kosinus gekürzt gegen Original) und danach `messen.mjs`.

Aufruf:

    python kuerzen.py --out modelle --vokabular 24576          # gekürzt
    python kuerzen.py --out modelle --vokabular 0 --name original  # nur exportieren

Braucht Zugriff auf huggingface.co (Modell und Wikipedia-Stichprobe).
"""

from __future__ import annotations

import argparse
import json
import shutil
import sys
import time
from collections import Counter
from pathlib import Path

import numpy as np
import torch
from huggingface_hub import hf_hub_download
from tokenizers import Tokenizer
from transformers import AutoModel

MODEL_ID = "intfloat/multilingual-e5-small"
ROOT = Path(__file__).resolve().parents[3]
TOKENIZER_FILES = ["tokenizer_config.json", "special_tokens_map.json"]


def log(message: str) -> None:
    print(f"[kuerzen] {message}", flush=True)


def app_corpus() -> list[str]:
    """Texte der App selbst: Handbuch, Funktionen, Fragenlisten, Oberflächentexte."""
    texts: list[str] = []
    for path in sorted((ROOT / "docs" / "handbuch").glob("*.md")) + [ROOT / "docs" / "funktionen.md"]:
        texts.extend(part for part in path.read_text(encoding="utf-8").split("\n\n") if part.strip())
    for name in ["fragen.json", "fragen-ungesehen.json"]:
        data = json.loads((ROOT / "scripts" / "help-search" / name).read_text(encoding="utf-8"))
        texts.extend(f"query: {item['frage']}" for item in data["fragen"])

    def strings(node):
        if isinstance(node, str):
            yield node
        elif isinstance(node, dict):
            for value in node.values():
                yield from strings(value)

    for lang in ["de", "en"]:
        locale = json.loads((ROOT / "webservice/src/app/i18n/locales" / f"{lang}.json").read_text(encoding="utf-8"))
        texts.extend(strings(locale))
    return texts


def wiki_corpus(lang: str, count: int) -> list[str]:
    """Stichprobe aus Wikipedia (gestreamt, nur die ersten `count` Artikel, je 3000 Zeichen)."""
    from datasets import load_dataset

    stream = load_dataset("wikimedia/wikipedia", f"20231101.{lang}", split="train", streaming=True)
    texts = []
    for row in stream:
        texts.append(row["text"][:3000])
        if len(texts) >= count:
            break
    return texts


def count_ids(tokenizer: Tokenizer, texts: list[str]) -> Counter:
    counter: Counter = Counter()
    for start in range(0, len(texts), 256):
        for encoding in tokenizer.encode_batch(texts[start : start + 256], add_special_tokens=False):
            counter.update(encoding.ids)
    return counter


def trim_tokenizer(tokenizer_json: dict, keep: list[int]) -> dict:
    """Neues tokenizer.json mit nur den behaltenen Wortteilen (Unigram/SentencePiece).

    `keep` ist die neue Reihenfolge: erst Kennungen aus dem Vokabular, danach
    Sonderzeichen, die nur unter `added_tokens` stehen (etwa `<mask>`).
    """
    model = tokenizer_json["model"]
    if model["type"] != "Unigram":
        raise SystemExit(f"Unerwarteter Tokenizer {model['type']}, erwartet Unigram")
    remap = {old: new for new, old in enumerate(keep)}
    trimmed = json.loads(json.dumps(tokenizer_json))
    trimmed["model"]["vocab"] = [model["vocab"][old] for old in keep if old < len(model["vocab"])]
    trimmed["model"]["unk_id"] = remap[model["unk_id"]]
    for token in trimmed.get("added_tokens", []):
        token["id"] = remap[token["id"]]

    def fix_ids(node):
        # Post-Processor (TemplateProcessing/RobertaProcessing) nennt Sonderzeichen mit Kennung.
        if isinstance(node, dict):
            for key, value in node.items():
                if key == "ids" and isinstance(value, list):
                    node[key] = [remap[i] for i in value]
                elif key in ("sep", "cls") and isinstance(value, list) and len(value) == 2:
                    node[key] = [value[0], remap[value[1]]]
                else:
                    fix_ids(value)
        elif isinstance(node, list):
            for value in node:
                fix_ids(value)

    fix_ids(trimmed.get("post_processor"))
    return trimmed


def choose_vocabulary(tokenizer: Tokenizer, tokenizer_json: dict, size: int, wiki_count: int) -> list[int]:
    vocab = tokenizer_json["model"]["vocab"]
    special = sorted({token["id"] for token in tokenizer_json.get("added_tokens", [])} | {tokenizer_json["model"]["unk_id"]})
    log(f"Vokabular original: {len(vocab)} Wortteile, Sonderzeichen {special}")

    app_ids = count_ids(tokenizer, app_corpus())
    log(f"App-Texte nutzen {len(app_ids)} Wortteile")
    # Einzelne Zeichen behalten, damit nichts zu <unk> wird.
    single = [i for i, (piece, _) in enumerate(vocab) if len(piece.replace("▁", "")) <= 1]

    wiki: Counter = Counter()
    for lang in ["de", "en"]:
        started = time.time()
        wiki.update(count_ids(tokenizer, wiki_corpus(lang, wiki_count)))
        log(f"Wikipedia {lang}: {wiki_count} Artikel in {time.time() - started:.0f} s")

    in_vocab = lambda i: i < len(vocab)  # noqa: E731
    keep = {i for i in set(special) | set(app_ids) | set(single) if in_vocab(i)}
    log(f"Pflicht (Sonderzeichen, App, Einzelzeichen): {len(keep)}")
    for token_id, _ in wiki.most_common():
        if len(keep) >= size:
            break
        keep.add(token_id)
    # Sonderzeichen außerhalb des Vokabulars (z. B. <mask>) kommen ans Ende.
    return sorted(keep) + [i for i in special if not in_vocab(i)]


class Encoder(torch.nn.Module):
    """Nur der letzte Hidden State; Mittelwert und Normierung macht transformers.js."""

    def __init__(self, model):
        super().__init__()
        self.model = model

    def forward(self, input_ids, attention_mask):
        return self.model(input_ids=input_ids, attention_mask=attention_mask).last_hidden_state


def export_onnx(model, target: Path) -> None:
    target.parent.mkdir(parents=True, exist_ok=True)
    wrapper = Encoder(model).eval()
    ids = torch.ones((2, 16), dtype=torch.long)
    mask = torch.ones((2, 16), dtype=torch.long)
    kwargs = dict(
        input_names=["input_ids", "attention_mask"],
        output_names=["last_hidden_state"],
        opset_version=17,
    )
    try:
        torch.onnx.export(
            wrapper,
            (ids, mask),
            str(target),
            dynamic_axes={
                "input_ids": {0: "batch", 1: "sequence"},
                "attention_mask": {0: "batch", 1: "sequence"},
                "last_hidden_state": {0: "batch", 1: "sequence"},
            },
            dynamo=False,
            **kwargs,
        )
    except TypeError:
        # Neuere torch-Versionen ohne TorchScript-Exporter.
        batch = torch.export.Dim("batch")
        sequence = torch.export.Dim("sequence")
        torch.onnx.export(
            wrapper,
            (ids, mask),
            str(target),
            dynamic_shapes={"input_ids": {0: batch, 1: sequence}, "attention_mask": {0: batch, 1: sequence}},
            dynamo=True,
            external_data=False,
            **kwargs,
        )


def quantize(source: Path, target: Path) -> None:
    from onnxruntime.quantization import QuantType, quantize_dynamic

    quantize_dynamic(str(source), str(target), weight_type=QuantType.QUInt8)


def mean_pool(hidden: np.ndarray, mask: np.ndarray) -> np.ndarray:
    summed = (hidden * mask[..., None]).sum(axis=1)
    vectors = summed / np.clip(mask.sum(axis=1, keepdims=True), 1, None)
    return vectors / np.linalg.norm(vectors, axis=1, keepdims=True)


def embed_onnx(model_path: Path, tokenizer: Tokenizer, texts: list[str]) -> np.ndarray:
    import onnxruntime as ort

    session = ort.InferenceSession(str(model_path), providers=["CPUExecutionProvider"])
    tokenizer.enable_truncation(512)
    out = []
    for text in texts:
        encoding = tokenizer.encode(text)
        ids = np.array([encoding.ids], dtype=np.int64)
        mask = np.array([encoding.attention_mask], dtype=np.int64)
        hidden = session.run(None, {"input_ids": ids, "attention_mask": mask})[0]
        out.append(mean_pool(hidden, mask)[0])
    return np.stack(out)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--name", default="vereint-e5-small-de-en")
    parser.add_argument("--vokabular", type=int, default=24576, help="Zielgröße; 0 = nicht kürzen")
    parser.add_argument("--wiki", type=int, default=20000, help="Wikipedia-Artikel je Sprache")
    args = parser.parse_args()

    target = args.out / args.name
    if target.exists():
        shutil.rmtree(target)
    (target / "onnx").mkdir(parents=True)

    tokenizer_path = hf_hub_download(MODEL_ID, "tokenizer.json")
    tokenizer_json = json.loads(Path(tokenizer_path).read_text(encoding="utf-8"))
    original_tokenizer = Tokenizer.from_file(tokenizer_path)
    for name in TOKENIZER_FILES:
        shutil.copy(hf_hub_download(MODEL_ID, name), target / name)

    model = AutoModel.from_pretrained(MODEL_ID).eval()
    log(f"Modell {MODEL_ID}: {sum(p.numel() for p in model.parameters()) / 1e6:.1f} Mio. Parameter")

    if args.vokabular:
        keep = choose_vocabulary(original_tokenizer, tokenizer_json, args.vokabular, args.wiki)
        trimmed_json = trim_tokenizer(tokenizer_json, keep)
        (target / "tokenizer.json").write_text(json.dumps(trimmed_json, ensure_ascii=False), encoding="utf-8")
        embeddings = model.get_input_embeddings()
        weight = embeddings.weight.data[torch.tensor(keep)]
        remap = {old: new for new, old in enumerate(keep)}
        pad = model.config.pad_token_id
        model.set_input_embeddings(
            torch.nn.Embedding.from_pretrained(weight, freeze=True, padding_idx=remap.get(pad) if pad is not None else None)
        )
        model.config.vocab_size = len(keep)
        for key in ("pad_token_id", "bos_token_id", "eos_token_id"):
            value = getattr(model.config, key, None)
            if value is not None:
                setattr(model.config, key, remap[value])
        log(f"Gekürzt auf {len(keep)} Wortteile, {sum(p.numel() for p in model.parameters()) / 1e6:.1f} Mio. Parameter")
    else:
        shutil.copy(tokenizer_path, target / "tokenizer.json")

    model.config.save_pretrained(target)
    export_onnx(model, target / "onnx" / "model.onnx")
    quantize(target / "onnx" / "model.onnx", target / "onnx" / "model_quantized.onnx")

    # Selbstprüfung: gleiche Texte, Vektoren gekürzt gegen Original (beide float32).
    check = app_corpus()[::40][:150] + ["query: Kiste Wasser ist leer", "query: wer ist Trinkkönig"]
    new_tokenizer = Tokenizer.from_file(str(target / "tokenizer.json"))
    vectors = embed_onnx(target / "onnx" / "model.onnx", new_tokenizer, check)
    with torch.no_grad():
        reference = []
        original = AutoModel.from_pretrained(MODEL_ID).eval()
        original_tokenizer.enable_truncation(512)
        for text in check:
            encoding = original_tokenizer.encode(text)
            ids = torch.tensor([encoding.ids])
            mask = torch.tensor([encoding.attention_mask])
            hidden = original(input_ids=ids, attention_mask=mask).last_hidden_state.numpy()
            reference.append(mean_pool(hidden, mask.numpy())[0])
    cosine = (vectors * np.stack(reference)).sum(axis=1)
    changed = sum(
        original_tokenizer.encode(text).tokens != new_tokenizer.encode(text).tokens for text in check
    )
    sizes = {path.name: round(path.stat().st_size / 1e6, 1) for path in sorted(target.rglob("*")) if path.is_file()}
    report = {
        "name": args.name,
        "vokabular": len(json.loads((target / "tokenizer.json").read_text(encoding="utf-8"))["model"]["vocab"]),
        "kosinus_zum_original": {"mittel": round(float(cosine.mean()), 4), "min": round(float(cosine.min()), 4)},
        "texte_anders_zerlegt": f"{changed} von {len(check)}",
        "dateien_mb": sizes,
    }
    (target / "bericht.json").write_text(json.dumps(report, ensure_ascii=False, indent=1), encoding="utf-8")
    log(json.dumps(report, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
