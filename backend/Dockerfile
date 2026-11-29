FROM python:3.12-slim
ENV PYTHONUNBUFFERED=1
RUN pip install --no-cache-dir paho-mqtt==2.1.0 flask requests
WORKDIR /app
COPY topology.py connectivity.py location.py logic.py main.py server.py ./
