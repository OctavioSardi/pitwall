"""Daily Pitwall batch: ingest, dbt, data-quality checks."""

from datetime import datetime, timedelta

from airflow import DAG
from airflow.operators.bash import BashOperator

default_args = {
    "owner": "pitwall",
    "depends_on_past": False,
    "retries": 1,
    "retry_delay": timedelta(minutes=2),
}

with DAG(
    dag_id="pitwall_batch",
    description="Ingest Jolpica and OpenF1, build ClickHouse marts, run data quality checks",
    default_args=default_args,
    start_date=datetime(2024, 1, 1),
    schedule="@daily",
    catchup=False,
    tags=["pitwall"],
) as dag:
    ingest_jolpica = BashOperator(
        task_id="ingest_jolpica",
        bash_command=(
            "pitwall ingest jolpica --season ${PITWALL_SEASON:-2024} "
            "--source ${PITWALL_INGEST_SOURCE:-fixture}"
        ),
    )
    ingest_openf1 = BashOperator(
        task_id="ingest_openf1",
        bash_command=(
            "pitwall ingest openf1 --session-key ${PITWALL_SESSION_KEY:-9165} "
            "--source ${PITWALL_INGEST_SOURCE:-fixture}"
        ),
    )
    dbt_build = BashOperator(
        task_id="dbt_build",
        bash_command="dbt build --project-dir /opt/pitwall/dbt --profiles-dir /opt/pitwall/dbt",
    )
    data_quality = BashOperator(
        task_id="data_quality",
        bash_command="pitwall check",
    )
    ingest_jolpica >> ingest_openf1 >> dbt_build >> data_quality
