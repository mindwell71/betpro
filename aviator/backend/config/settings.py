"""Everything a deployment changes comes from the environment (see .env.example).
Missing secrets stop the service at start-up rather than running insecurely."""
import os
from pathlib import Path
from urllib.parse import urlsplit

import dj_database_url
from django.core.exceptions import ImproperlyConfigured

BASE_DIR = Path(__file__).resolve().parent.parent


def required(name: str, min_length: int = 1) -> str:
    value = os.environ.get(name, '').strip()
    if len(value) < min_length:
        raise ImproperlyConfigured(f'{name} must be set' + (f' (at least {min_length} characters)' if min_length > 1 else ''))
    return value


DEBUG = False
SECRET_KEY = required('DJANGO_SECRET_KEY', 32)

# -- the game's connection to the host system -----------------------------------
# Where players open the game, e.g. https://aviator.example.com
PUBLIC_URL = required('AVIATOR_PUBLIC_URL').rstrip('/')
# The host system's wallet API: this service calls <url>/balance, /debit, /credit, /rollback.
HOST_WALLET_URL = required('AVIATOR_HOST_WALLET_URL').rstrip('/')
# Signs requests in both directions (HMAC-SHA256).
HOST_SECRET = required('AVIATOR_HOST_SECRET', 32)
# Origins of the pages that embed the game, space separated.
HOST_ORIGINS = required('AVIATOR_HOST_ORIGINS').split()
CURRENCY = os.environ.get('AVIATOR_CURRENCY', 'USD').strip().upper()
HOST_TIMEOUT = float(os.environ.get('AVIATOR_HOST_TIMEOUT', '4'))
SIGNATURE_MAX_AGE = 300          # seconds a signed request stays valid
LAUNCH_CODE_SECONDS = 60         # a launch URL works once, within this long
SESSION_HOURS = int(os.environ.get('AVIATOR_SESSION_HOURS', '12'))

REALTIME_URL = os.environ.get('REALTIME_URL', 'http://realtime:8080').rstrip('/')
REALTIME_SECRET = required('REALTIME_SECRET', 32)

# -- Django ---------------------------------------------------------------------
ALLOWED_HOSTS = [urlsplit(PUBLIC_URL).hostname or '', 'api', 'aviator-api', 'localhost', '127.0.0.1']
CSRF_TRUSTED_ORIGINS = [PUBLIC_URL]
SECURE_PROXY_SSL_HEADER = ('HTTP_X_FORWARDED_PROTO', 'https')
SESSION_COOKIE_SECURE = CSRF_COOKIE_SECURE = PUBLIC_URL.startswith('https://')

INSTALLED_APPS = [
    'django.contrib.admin',
    'django.contrib.auth',
    'django.contrib.contenttypes',
    'django.contrib.sessions',
    'django.contrib.messages',
    'django.contrib.staticfiles',
    'rest_framework',
    'game',
]
MIDDLEWARE = [
    'django.middleware.security.SecurityMiddleware',
    'whitenoise.middleware.WhiteNoiseMiddleware',
    'django.contrib.sessions.middleware.SessionMiddleware',
    'django.middleware.common.CommonMiddleware',
    'django.middleware.csrf.CsrfViewMiddleware',
    'django.contrib.auth.middleware.AuthenticationMiddleware',
    'django.contrib.messages.middleware.MessageMiddleware',
    'django.middleware.clickjacking.XFrameOptionsMiddleware',
]
ROOT_URLCONF = 'config.urls'
WSGI_APPLICATION = 'config.wsgi.application'
TEMPLATES = [{
    'BACKEND': 'django.template.backends.django.DjangoTemplates',
    'APP_DIRS': True,
    'OPTIONS': {'context_processors': [
        'django.template.context_processors.request',
        'django.contrib.auth.context_processors.auth',
        'django.contrib.messages.context_processors.messages',
    ]},
}]
# PostgreSQL only: the game relies on its row locks, SKIP LOCKED and advisory locks.
DATABASES = {'default': dj_database_url.parse(required('DATABASE_URL'), conn_max_age=60, conn_health_checks=True)}
AUTH_PASSWORD_VALIDATORS = [
    {'NAME': 'django.contrib.auth.password_validation.MinimumLengthValidator', 'OPTIONS': {'min_length': 12}},
    {'NAME': 'django.contrib.auth.password_validation.CommonPasswordValidator'},
]
DEFAULT_AUTO_FIELD = 'django.db.models.BigAutoField'
USE_TZ = True
TIME_ZONE = 'UTC'
STATIC_URL = '/static/'
STATIC_ROOT = BASE_DIR / 'staticfiles'

REST_FRAMEWORK = {
    'DEFAULT_AUTHENTICATION_CLASSES': ['game.auth.PlayerAuthentication'],
    'DEFAULT_PERMISSION_CLASSES': ['rest_framework.permissions.IsAuthenticated'],
    'DEFAULT_RENDERER_CLASSES': ['rest_framework.renderers.JSONRenderer'],
    'DEFAULT_PARSER_CLASSES': ['game.parsers.ObjectParser'],
    'DEFAULT_THROTTLE_RATES': {'balance': '60/min', 'play': '240/min'},
}
LOGGING = {
    'version': 1, 'disable_existing_loggers': False,
    'formatters': {'line': {'format': '%(asctime)s %(levelname)s %(name)s: %(message)s'}},
    'handlers': {'console': {'class': 'logging.StreamHandler', 'formatter': 'line'}},
    'root': {'handlers': ['console'], 'level': 'INFO'},
}
