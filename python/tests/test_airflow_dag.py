import ast

from pitwall.paths import find_repo_root


def test_batch_dag_names_the_pipeline_tasks() -> None:
    path = find_repo_root() / "airflow" / "dags" / "pitwall_batch.py"
    source = path.read_text(encoding="utf-8")
    ast.parse(source)
    for task_id in ("ingest_jolpica", "ingest_openf1", "dbt_build", "data_quality"):
        assert f'task_id="{task_id}"' in source
    assert "pitwall_batch" in source
    assert "PITWALL_SEASON:-2026" in source
