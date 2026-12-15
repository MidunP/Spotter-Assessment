FROM node:24-bookworm-slim AS ui
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY src ./src
COPY index.html .
RUN npm run build

FROM python:3.14-slim
WORKDIR /app
ENV HOST=0.0.0.0 PORT=8000 PYTHONDONTWRITEBYTECODE=1
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY --from=ui /app/dist dist
COPY upstream.py server.py planner.py providers.py risk.py example.json ./
COPY src/cities.json ./src/cities.json
USER 10001
EXPOSE 8000
CMD ["python","server.py"]
