"""NeuralGTR: a decoder-only language model built from scratch."""

from .config import Config, ModelConfig, load_config
from .model import KVCache, NeuralGTR

__all__ = ["Config", "ModelConfig", "KVCache", "NeuralGTR", "load_config"]
__version__ = "0.1.0"
