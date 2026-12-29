FROM python:3.12-slim
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1 PIP_NO_CACHE_DIR=1
WORKDIR /app
COPY requirements.txt ./
RUN pip install -r requirements.txt
COPY . .
# Placeholder settings, only so static files can be collected at build time.
RUN DJANGO_SECRET_KEY=build-only-build-only-build-only-1 AVIATOR_HOST_SECRET=build-only-build-only-build-only-1 \
    REALTIME_SECRET=build-only-build-only-build-only-1 AVIATOR_PUBLIC_URL=http://build AVIATOR_HOST_WALLET_URL=http://build \
    AVIATOR_HOST_ORIGINS=http://build DATABASE_URL=postgres://build/build python manage.py collectstatic --noinput
RUN adduser --system --no-create-home aviator
USER aviator
EXPOSE 8000
CMD ["sh", "-c", "python manage.py migrate --noinput && exec gunicorn config.wsgi --bind 0.0.0.0:8000 --workers ${WEB_WORKERS:-2} --worker-class gthread --threads ${WEB_THREADS:-16} --timeout 30 --no-control-socket"]
