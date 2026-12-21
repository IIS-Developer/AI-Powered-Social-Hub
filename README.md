# AI Powered Social Hub (Phase 1 Foundation)

Multi-tenant SaaS web application for WhatsApp messaging, dynamic contact schemas, interactive PDF template placement, and personalized PDF generation/delivery.

## Tech Stack (Phase 1)

- **Frontend (`apps/web`)**: Next.js (React) + Ant Design
- **Backend (`apps/api`)**: Node.js + Express.js + Socket.IO + Swagger (`/api-docs`)
- **Shared (`packages/shared`)**: Constants and Zod validation schemas
- **Database**: PostgreSQL (DBeaver compatible, 51 tables across 8 areas + `schema_migrations` + `JSONB` dynamic fields)
- **Queue / Cache**: Redis + BullMQ workers (`npm run worker`, `docker-compose.yml` included)

## Quick Start

1. **Install dependencies**:
   ```powershell
   npm install
   ```
2. **Configure environment variables**:
   - Copy `apps/api/.env.example` to `apps/api/.env` and set your PostgreSQL credentials & JWT secrets.
   - Copy `apps/web/.env.example` to `apps/web/.env`.
3. **Start PostgreSQL (local or Docker) and apply schema + seed**:
   - See [DBeaver & PostgreSQL Setup Guide](docs/dbeaver-setup.md)
   ```powershell
   npm run db:migrate
   npm run db:seed
   ```
4. **Run Phase 1 verification & font test**:
   ```powershell
   npm test
   npm run test:font
   ```
5. **Run API, BullMQ Worker & Next.js dev servers**:
   ```powershell
   npm run dev
   ```
   (Or run the worker standalone with `npm run worker`.)
   - Web app: `http://localhost:3000`
   - Express API: `http://localhost:4000/api/v1/health`
   - Swagger Docs: `http://localhost:4000/api-docs`
