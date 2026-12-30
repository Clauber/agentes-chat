# /// script
# requires-python = ">=3.10"
# dependencies = ["onnx==1.19.1"]
# ///
"""Writes the models in this folder, which the memory test loads: graphs with the inputs, outputs and metadata sherpa-onnx
reads from Parakeet TDT and Whisper tiny, 7 KB in all. Any sound is English and one "ok" a piece. The encoder
makes 160 MB of weights as it loads, and its work takes 64 KB for each 10 ms of sound (128 MB for 20 s). `uv run make.py`"""

from pathlib import Path

import onnx
from onnx import TensorProto as T
from onnx import helper as h

HERE = Path(__file__).parent


def const(name, values, kind=T.INT64, dims=None):
    return h.make_node("Constant", [], [name], value=h.make_tensor(name, kind, dims or [len(values)], values))


def save(path, nodes, inputs, outputs, **meta):
    info = lambda ports: [h.make_tensor_value_info(*p) for p in ports]
    graph = h.make_graph(nodes, "tiny", info(inputs), info(outputs))
    model = h.make_model(graph, opset_imports=[h.make_opsetid("", 17)], ir_version=8)
    h.set_model_props(model, {k: str(v) for k, v in meta.items()})
    onnx.checker.check_model(model, full_check=True)
    (HERE / path).parent.mkdir(exist_ok=True)
    onnx.save(model, HERE / path)


# 40 weights of 4 MB, about a Parakeet layer's, made when ONNX Runtime folds the constants. A value read from each keeps
# them for as long as the model is loaded.
weights = [const("size", [2**20]), const("none", [0.0], T.FLOAT)]
for i in range(40):
    fill = h.make_tensor("value", T.FLOAT, [1], [float(i)])
    weights.append(h.make_node("ConstantOfShape", ["size"], [f"weight{i}"], value=fill))
    weights.append(h.make_node("Gather", [f"weight{i}", "length"], [f"read{i}"]))
weights.append(h.make_node("Sum", [f"read{i}" for i in range(40)], ["read"]))
weights.append(h.make_node("Mul", ["read", "none"], ["nothing"]))

# Each frame's 80 values spread to 80 x 200, worked on, and averaged into two.
save(
    "parakeet/encoder.int8.onnx",
    weights
    + [
        const("last", [3]),
        const("wide", [1, 1, 1, 200]),
        h.make_node("Unsqueeze", ["audio_signal", "last"], ["values"]),
        h.make_node("Expand", ["values", "wide"], ["spread"]),
        h.make_node("Sin", ["spread"], ["worked"]),
        h.make_node("ReduceMean", ["worked"], ["mean"], axes=[1, 3], keepdims=0),
        const("middle", [1]),
        h.make_node("Unsqueeze", ["mean", "middle"], ["row"]),
        const("twice", [1, 2, 1]),
        h.make_node("Tile", ["row", "twice"], ["both"]),
        h.make_node("Add", ["both", "nothing"], ["outputs"]),
        # One frame to decode.
        h.make_node("Div", ["length", "length"], ["encoded_lengths"]),
    ],
    [("audio_signal", T.FLOAT, [1, 80, "T"]), ("length", T.INT64, [1])],
    [("outputs", T.FLOAT, [1, 2, "T"]), ("encoded_lengths", T.INT64, [1])],
    model_type="EncDecRNNTBPEModel",
    vocab_size=1,
    subsampling_factor=8,
    normalize_type="per_feature",
    pred_rnn_layers=1,
    pred_hidden=1,
    feat_dim=80,
    url="tdt",
)
save(
    "parakeet/decoder.int8.onnx",
    [
        h.make_node("Identity", ["states"], ["outputs"]),
        h.make_node("Identity", ["target_length"], ["prednet_lengths"]),
        h.make_node("Identity", ["states"], ["states_next"]),
        h.make_node("Identity", ["cells"], ["cells_next"]),
    ],
    [
        ("targets", T.INT32, [1, 1]),
        ("target_length", T.INT32, [1]),
        ("states", T.FLOAT, [1, 1, 1]),
        ("cells", T.FLOAT, [1, 1, 1]),
    ],
    [
        ("outputs", T.FLOAT, [1, 1, 1]),
        ("prednet_lengths", T.INT32, [1]),
        ("states_next", T.FLOAT, [1, 1, 1]),
        ("cells_next", T.FLOAT, [1, 1, 1]),
    ],
)
# Two tokens ("ok", blank) and two durations (0, 1): always "ok", and one frame on.
save(
    "parakeet/joiner.int8.onnx",
    [const("outputs", [1.0, 0.0, 0.0, 1.0], T.FLOAT, [1, 1, 1, 4])],
    [("encoder_outputs", T.FLOAT, [1, 2, 1]), ("decoder_outputs", T.FLOAT, [1, 1, 1])],
    [("outputs", T.FLOAT, [1, 1, 1, 4])],
)
(HERE / "parakeet/tokens.txt").write_text("ok 0\n<blk> 1\n")

save(
    "whisper/tiny-encoder.int8.onnx",
    [
        h.make_node("ReduceMean", ["mel"], ["mean"], axes=[1, 2], keepdims=1),
        const("layer", [0]),
        h.make_node("Unsqueeze", ["mean", "layer"], ["n_layer_cross_k"]),
        h.make_node("Unsqueeze", ["mean", "layer"], ["n_layer_cross_v"]),
    ],
    [("mel", T.FLOAT, [1, 80, "T"])],
    [("n_layer_cross_k", T.FLOAT, [1, 1, 1, 1]), ("n_layer_cross_v", T.FLOAT, [1, 1, 1, 1])],
    model_type="whisper-tiny",
    n_mels=80,
    n_text_layer=1,
    n_text_ctx=1,
    n_text_state=1,
    n_vocab=2,
    sot=0,
    eot=0,
    blank_id=0,
    translate=0,
    transcribe=0,
    is_multilingual=1,
    no_timestamps=0,
    no_speech=0,
    sot_sequence="0,1,0",
    all_language_tokens="1",
    all_language_codes="en",
)
save(
    "whisper/tiny-decoder.int8.onnx",
    [
        const("logits", [0.0, 1.0], T.FLOAT, [1, 1, 2]),
        h.make_node("Identity", ["self_k"], ["self_k_next"]),
        h.make_node("Identity", ["self_v"], ["self_v_next"]),
    ],
    [
        ("tokens", T.INT64, [1, 1]),
        ("self_k", T.FLOAT, [1, 1, 1, 1]),
        ("self_v", T.FLOAT, [1, 1, 1, 1]),
        ("cross_k", T.FLOAT, [1, 1, 1, 1]),
        ("cross_v", T.FLOAT, [1, 1, 1, 1]),
        ("offset", T.INT64, [1]),
    ],
    [("logits", T.FLOAT, [1, 1, 2]), ("self_k_next", T.FLOAT, [1, 1, 1, 1]), ("self_v_next", T.FLOAT, [1, 1, 1, 1])],
)
