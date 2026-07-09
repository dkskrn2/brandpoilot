# Brand Pilot Local Database

Local development uses PostgreSQL 16 through Docker Compose.

## Start

```powershell
docker compose up -d postgres
```

## Apply Migration

```powershell
docker compose exec -T postgres psql -U brand_pilot -d brand_pilot -v ON_ERROR_STOP=1 -f /migrations/001_initial_schema.sql
docker compose exec -T postgres psql -U brand_pilot -d brand_pilot -v ON_ERROR_STOP=1 -f /migrations/002_source_content_items.sql
docker compose exec -T postgres psql -U brand_pilot -d brand_pilot -v ON_ERROR_STOP=1 -f /migrations/003_channel_connection_requests.sql
docker compose exec -T postgres psql -U brand_pilot -d brand_pilot -v ON_ERROR_STOP=1 -f /migrations/004_content_topic_source_url_unique.sql
```

## Smoke Check

```powershell
docker compose exec -T postgres psql -U brand_pilot -d brand_pilot -v ON_ERROR_STOP=1 -f /smoke/001_schema_smoke.sql
```

## Connect

```powershell
docker compose exec postgres psql -U brand_pilot -d brand_pilot
```

Host connection:

```text
postgresql://brand_pilot:brand_pilot_dev@127.0.0.1:54329/brand_pilot
```

## Reset Local DB

This removes the local database volume.

```powershell
docker compose down -v
docker compose up -d postgres
```
