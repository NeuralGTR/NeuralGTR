from pathlib import Path

from neuralgtr.config import load_config
from neuralgtr.modeling.checkpointing import CheckpointSync, snapshot


def test_snapshot_keeps_newest(tmp_path: Path):
    latest = tmp_path / "latest.pt"
    for step in (100, 200, 300, 400):
        tmp = tmp_path / "latest.pt.tmp"  # replaced atomically, like save_checkpoint
        tmp.write_text(str(step))
        tmp.replace(latest)
        snapshot(latest, step, keep=2)
    snaps = sorted(p.name for p in tmp_path.glob("step_*.pt"))
    assert snaps == ["step_0000300.pt", "step_0000400.pt"]
    assert (tmp_path / "step_0000300.pt").read_text() == "300"
    assert snapshot(latest, 500, keep=0) is None


def test_sync_runs_command(tmp_path: Path):
    marker = tmp_path / "synced.txt"
    sync = CheckpointSync(f"echo {{name}} {{path}} > {marker}", tmp_path, "gtr-test")
    sync(tmp_path / "latest.pt")
    sync.wait()
    assert marker.read_text().strip() == f"gtr-test {tmp_path / 'latest.pt'}"
    CheckpointSync(None, tmp_path, "x")(tmp_path / "latest.pt")  # no-op without a command


def test_configs_load_sync_fields():
    cfg = load_config("configs/gtr-1-mini.yaml")
    assert cfg.train.keep_ckpts == 3 and cfg.train.sync_cmd is None
