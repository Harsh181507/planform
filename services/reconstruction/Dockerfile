FROM python:3.12-slim-bookworm AS base
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PIP_NO_CACHE_DIR=1
WORKDIR /app
COPY pyproject.toml ./
COPY planform_recon ./planform_recon
COPY schema ./schema
RUN pip install . && useradd --system --uid 10001 planform

FROM base AS test
RUN pip install ".[dev]"
COPY tests ./tests
CMD ["python", "-m", "pytest", "-q", "-p", "no:cacheprovider"]

FROM base AS runtime
USER 10001
CMD ["python", "-m", "planform_recon.worker"]
