FROM python:3.12-slim-bookworm
COPY --from=ghcr.io/astral-sh/uv:0.13.10 /uv /uvx /bin/
WORKDIR /opt/pitwall
COPY python /opt/pitwall/python
COPY fixtures /opt/pitwall/fixtures
WORKDIR /opt/pitwall/python
RUN uv sync --frozen --no-dev
ENV PATH="/opt/pitwall/python/.venv/bin:${PATH}"
ENV PITWALL_REPO_ROOT=/opt/pitwall
WORKDIR /opt/pitwall
ENTRYPOINT ["pitwall"]
