# DBeaver & PostgreSQL Setup Guide

Follow these steps to initialize PostgreSQL and inspect the full database schema + auto-generated ER Diagram in **DBeaver**.

## Option A: Local PostgreSQL (Recommended if installed natively on Windows)

1. Open **pgAdmin** or **SQL Shell (psql)** and create a database named:
   ```sql
   CREATE DATABASE ai_social_hub;
   ```
2. Open **DBeaver**:
   - Click **Database -> New Database Connection -> PostgreSQL**.
   - Host: `localhost`, Port: `5432`, Database: `ai_social_hub`, Username: `postgres`, Password: `<your password>`.
   - Click **Test Connection** -> **Finish**.
3. Copy `apps/api/.env.example` to `apps/api/.env` and update `DATABASE_URL` / `POSTGRES_*` with your credentials.
4. Run the migration and seed from the project root:
   ```powershell
   npm run db:migrate
   npm run db:seed
   ```
   *Or run directly inside DBeaver SQL Editor:*
   - Open `apps/api/src/database/migrations/001_initial_schema.sql` and press `Ctrl+Alt+X` (Execute Script).
   - Then run `npm run db:seed` so bcrypt password hashes are generated for the demo accounts.

## Option B: Docker Compose (PostgreSQL 16 + Redis 7)

```powershell
cp .env.example .env
docker compose up -d
npm run db:migrate
npm run db:seed
```

## Viewing the Live ER Diagram in DBeaver

1. In DBeaver's **Database Navigator**, expand:
   `ai_social_hub -> Schemas -> public -> Tables`.
2. Double-click **Tables** (or right-click `public` -> **View Diagram**).
3. DBeaver automatically renders all 51 application tables (+ `schema_migrations`) and foreign-key relationships!
4. You can export the diagram as PNG/SVG (`Right-click diagram -> Save diagram as image`) for your project submission and mentor review.
