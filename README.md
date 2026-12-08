# Chick City — Restaurant ERP (Restaurant OS)

Multi-branch Restaurant ERP built with a defense-in-depth security architecture, offline-resilient POS, KOT/KDS, GST billing, inventory/PO management, utility/equipment/work-order back office, and pluggable Zomato & Swiggy API integration.

## Monorepo Workspaces

- `apps/web` (`@chick-city/web`): Next.js App Router PWA & Chick City dashboard shell
- `apps/api` (`@chick-city/api`): NestJS API, security guards, auth/MFA/PIN, audit hash-chain, branch/staff management
- `apps/print-bridge` (`@chick-city/print-bridge`): Local ESC/POS branch print daemon scaffold
- `packages/shared` (`@chick-city/shared`): Paise/GST math, RBAC/ABAC policy, Argon2id/TOTP/AES-GCM/Audit-Chain/HMAC crypto, Zod schemas, navigation
- `packages/database` (`@chick-city/database`): Prisma 6 schema, PostgreSQL RLS & immutability SQL, tenant-scoped transaction wrapper, seeders
- `packages/ui` (`@chick-city/ui`): Chick City design tokens and accessible native `<dialog>` modal components

## Quick Start (Phase 0)

1. Copy `.env.example` to `.env` (already provisioned for local dev).
2. Start local Docker services (PostgreSQL 16, Redis 7, MinIO, Mailpit):
   ```bash
   npm run infra:up
   ```
3. Run database migrations, PostgreSQL RLS & immutability policies, and demo seeds:
   ```bash
   npm run db:generate
   npm run db:migrate
   npm run db:rls
   npm run db:seed
   ```
4. Build shared packages and start API + Web:
   ```bash
   npm run build
   npm --workspace=@chick-city/api run start:dev
   npm --workspace=@chick-city/web run dev
   ```
5. Run all unit, PostgreSQL RLS, and API security E2E tests:
   ```bash
   npm test
   ```
