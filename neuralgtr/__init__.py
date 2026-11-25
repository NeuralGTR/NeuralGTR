"""NeuralGTR: a decoder-only language model built from scratch."""

from neuralgtr.modeling.transformer import KVCache, NeuralGTR

from .config import Config, ModelConfig, load_config

__all__ = ["Config", "ModelConfig", "KVCache", "NeuralGTR", "load_config"]
__version__ = "0.1.0"
