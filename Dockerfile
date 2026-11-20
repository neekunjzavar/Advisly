# One image for the live demo: API, built web client and Go router.

FROM node:24-slim AS web
WORKDIR /web
COPY web/package.json web/package-lock.json ./
RUN npm ci
COPY web/ .
RUN npx next build

FROM golang:1.27-alpine AS router
WORKDIR /router
COPY router/ .
RUN CGO_ENABLED=0 go build -ldflags="-s -w" -o /usr/local/bin/magellan-router .

FROM python:3.14-slim
WORKDIR /srv/backend
ENV PYTHONUNBUFFERED=1 WEB_DIST=/srv/web/out ROUTER_URL=http://127.0.0.1:8090
# Tesseract reads uploaded ID cards on this server, so images never leave it.
RUN apt-get update \
    && apt-get install -y --no-install-recommends tesseract-ocr tesseract-ocr-eng fonts-dejavu-core \
    && rm -rf /var/lib/apt/lists/*
COPY backend/requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
# Face detection and recognition models for e-KYC, checksum-verified.
ENV FACE_MODELS_DIR=/srv/models
COPY infra/fetch_models.py /tmp/fetch_models.py
RUN python /tmp/fetch_models.py /srv/models && rm /tmp/fetch_models.py
COPY backend/app ./app
COPY --from=web /web/out /srv/web/out
COPY --from=router /usr/local/bin/magellan-router /usr/local/bin/magellan-router
COPY infra/start.sh /srv/start.sh
RUN chmod +x /srv/start.sh && useradd --create-home magellan && mkdir -p /srv/witness && chown -R magellan /srv
USER magellan
EXPOSE 8000
CMD ["/srv/start.sh"]
