FROM apache/airflow:2.10.5-python3.12

USER root
RUN apt-get update \
    && apt-get install -y --no-install-recommends curl \
    && rm -rf /var/lib/apt/lists/*
USER airflow

COPY --chown=airflow:root python /opt/pitwall/python
COPY --chown=airflow:root dbt /opt/pitwall/dbt
COPY --chown=airflow:root fixtures /opt/pitwall/fixtures
RUN unset PIP_CONSTRAINT \
    && pip install --no-cache-dir /opt/pitwall/python "dbt-core>=1.9,<1.13" "dbt-clickhouse>=1.9,<1.11"

ENV PITWALL_REPO_ROOT=/opt/pitwall
ENV PYTHONUNBUFFERED=1
