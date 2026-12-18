# NeuralGTR's local models without the desktop app: `ngtr models serve` with the pinned llama-server
# (docs/product/local-models.md#running-on-a-server). Build from the repository's root:
#   docker build -f deploy/local-models/Dockerfile -t neuralgtr-models .
#   docker run -d -v neuralgtr-models:/data -p 127.0.0.1:11800:11800 neuralgtr-models

# ngtr, built from this checkout (scripts/build-cli.mjs), and llama.cpp's release build pinned by SHA-256 in
# desktop/llama-server.json (scripts/fetch-llama.mjs refuses any other file).
FROM node:26-trixie AS build
RUN apt-get update && apt-get install -y --no-install-recommends libvulkan1 libgomp1 && rm -rf /var/lib/apt/lists/*
WORKDIR /src
COPY web/package.json web/package-lock.json web/
RUN cd web && npm ci --ignore-scripts
COPY desktop/package.json desktop/package-lock.json desktop/
RUN cd desktop && npm ci --ignore-scripts
COPY web/ web/
COPY desktop/ desktop/
RUN cd desktop && npm run cli && node scripts/fetch-llama.mjs \
    && mkdir -p /out && cp build/cli/ngtr.cjs /out/ngtr && cp -r "build/llama/$(node -p process.arch)" /out/llama

FROM node:26-trixie-slim AS node

FROM ubuntu:26.04
# ca-certificates for Hugging Face; the Vulkan loader and Mesa's drivers so a GPU passed in with --device /dev/dri
# is used (llama.cpp runs on the CPU without one); OpenMP for its CPU code.
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates libvulkan1 mesa-vulkan-drivers libgomp1 \
    && rm -rf /var/lib/apt/lists/*
COPY --from=node /usr/local/bin/node /usr/local/bin/node
COPY --from=build /out/ngtr /usr/local/bin/ngtr
COPY --from=build /out/llama /opt/llama
# Its own user without privileges; the models, their list and the key live in the volume.
RUN useradd --system --uid 10001 --home-dir /data --create-home --shell /usr/sbin/nologin ngtr && chmod 700 /data
USER ngtr
# Inside the container it listens on every address of the container's own network; the host decides what reaches
# it (publish the port on 127.0.0.1 unless a network should). The key is always required.
ENV NEURALGTR_DATA=/data NEURALGTR_HOST=0.0.0.0 NEURALGTR_ALLOW_NETWORK=1 NEURALGTR_PORT=11800 \
    NEURALGTR_LLAMA_SERVER=/opt/llama/llama-server
VOLUME ["/data"]
EXPOSE 11800
HEALTHCHECK --interval=30s --timeout=5s CMD ["node", "-e", "require('net').connect(11800,'127.0.0.1').on('connect',()=>process.exit(0)).on('error',()=>process.exit(1))"]
ENTRYPOINT ["ngtr"]
CMD ["models", "serve"]
