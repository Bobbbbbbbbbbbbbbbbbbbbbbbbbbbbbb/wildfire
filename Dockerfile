FROM python:3.12-slim
ENV PYTHONUNBUFFERED=1
RUN pip install --no-cache-dir paho-mqtt==2.1.0
WORKDIR /app
COPY device.py backend.py ./
