"""The fine-tune recipe (scripts/kaggle/finetune.py) works for bases outside the Qwen family.

The notebook runs standalone on Kaggle, so its helpers are read out of the file rather than
imported (one copy of the code).
"""

import ast
from pathlib import Path

import jinja2
import pytest

NOTEBOOK = Path(__file__).parent.parent / "scripts/kaggle/finetune.py"


def _notebook_function(name: str):
    tree = ast.parse(NOTEBOOK.read_text())
    node = next(n for n in tree.body if isinstance(n, ast.FunctionDef) and n.name == name)
    scope: dict = {}
    exec(compile(ast.Module(body=[node], type_ignores=[]), str(NOTEBOOK), "exec"), scope)
    return scope[name]


# Shortened copies of each family's chat template (same turn markers as the real ones).
TEMPLATES = {
    "chatml": (
        "{% for m in messages %}<|im_start|>{{ m.role }}\n{{ m.content }}<|im_end|>\n{% endfor %}"
        "{% if add_generation_prompt %}<|im_start|>assistant\n{% endif %}",
        ("<|im_start|>user\n", "<|im_start|>assistant\n"),
    ),
    "llama3": (
        "<|begin_of_text|><|start_header_id|>system<|end_header_id|>\n\nCutting Knowledge Date: x<|eot_id|>"
        "{% for m in messages %}<|start_header_id|>{{ m.role }}<|end_header_id|>\n\n{{ m.content }}<|eot_id|>"
        "{% endfor %}{% if add_generation_prompt %}<|start_header_id|>assistant<|end_header_id|>\n\n{% endif %}",
        ("<|eot_id|><|start_header_id|>user<|end_header_id|>\n\n", "<|start_header_id|>assistant<|end_header_id|>\n\n"),
    ),
    "gemma": (
        "<bos>{% for m in messages %}<start_of_turn>{{ 'model' if m.role == 'assistant' else m.role }}\n"
        "{{ m.content }}<end_of_turn>\n{% endfor %}{% if add_generation_prompt %}<start_of_turn>model\n{% endif %}",
        ("<start_of_turn>user\n", "<start_of_turn>model\n"),
    ),
    "mistral": (
        "<s>{% for m in messages %}{% if m.role == 'user' %}[INST] {{ m.content }} [/INST]"
        "{% else %}{{ m.content }}</s>{% endif %}{% endfor %}",
        ("[INST] ", " [/INST]"),
    ),
}


@pytest.mark.parametrize("family", TEMPLATES)
def test_loss_mask_markers_come_from_the_chat_template(family):
    turn_markers = _notebook_function("turn_markers")
    source, expected = TEMPLATES[family]
    template = jinja2.Template(source)

    def render(messages, gen):
        return template.render(messages=messages, add_generation_prompt=gen)

    instruction, response = turn_markers(render)
    assert (instruction, response) == expected
    # Every user turn and every reply in a longer chat is found by the markers.
    chat = [{"role": r, "content": f"{r}-{i}"} for i in range(3) for r in ("user", "assistant")]
    text = render(chat, False)
    assert text.count(instruction) >= 2 and text.count(response) == 3


def test_base_and_model_id_are_settings():
    src = NOTEBOOK.read_text()
    for var in ("NEURALGTR_BASE_MODEL", "NEURALGTR_BASE_GGUF", "NEURALGTR_MODEL_ID", "NEURALGTR_MAX_SEQ_LEN"):
        assert f'"{var}"' in src, var
    assert "<|im_start|>user" not in src.split("def turn_markers")[0]  # no ChatML markers outside it
