---
title: AI Powered Social Hub — Vault Home
type: moc
status: active
tags:
  - moc
  - home
  - architecture
aliases:
  - Home
  - Project Hub
---

# AI Powered Social Hub — Knowledge Vault

> [!info] Vault Overview
> This Obsidian vault lives inside `docs/` and unifies the monorepo's architecture specs, module notes, runbooks, audit reports, [[Bases/Project Knowledge Base.base|Knowledge Base]], and [[Canvases/System Architecture.canvas|System Architecture Canvas]].

## Quick Navigation

- **AI Complete Handoff:** [[AI-HANDOFF-COMPLETE|Complete System & File Inventory]]
- **Visual Architecture:** [[Canvases/System Architecture.canvas|System Architecture Canvas]]
- **Live Index:** [[Bases/Project Knowledge Base.base|Project Knowledge Base]]
- **Core Specs:** [[architecture|System Architecture]] · [[database-erd|Database ERD]] · [[database-workflow|Database Workflow]]

---

## Core Modules

| Module | Area | API Prefix | Note |
| :--- | :--- | :--- | :--- |
| WhatsApp & Baileys | Messaging | `/api/v1/whatsapp` | [[Modules/WhatsApp & Baileys\|WhatsApp & Baileys]] |
| Campaigns & Workers | Bulk Messaging | `/api/v1/campaigns` | [[Modules/Campaigns & Workers\|Campaigns & Workers]] |
| PDF Studio & Delivery | PDF Engine | `/api/v1/pdf` | [[Modules/PDF Studio & Delivery\|PDF Studio & Delivery]] |
| Auth, Tenants & RBAC | Security | `/api/v1/auth`, `/admin`, `/users`, `/roles` | [[Modules/Auth, Tenants & RBAC\|Auth, Tenants & RBAC]] |
| Contacts & Dynamic Fields | CRM | `/api/v1/contacts`, `/config` | [[Modules/Contacts & Dynamic Fields\|Contacts & Dynamic Fields]] |
| Frontend & UI System | Web App | `apps/web` | [[Modules/Frontend & UI System\|Frontend & UI System]] |

---

## Runbooks & Engineering Operations

- [[Runbooks/Local Dev & Troubleshooting|Local Dev & Troubleshooting]]
- [[Runbooks/Testing & Quality Gates|Testing & Quality Gates]]
- [[dbeaver-setup|DBeaver Setup]]

---

## Audits, Reviews & Planning Docs

- [[AUDIT-REPORT|Audit Report]]
- [[critical-architecture-review|Critical Architecture Review]]
- [[error-handling-test-results|Error Handling Test Results]]
- [[speed-research-findings|Speed Research Findings]]
- [[speed-research-implementation-plan|Speed Research Implementation Plan]]
- [[ui-audit|UI Audit]]
- [[day1-deliverable-checklist|Day 1 Deliverable Checklist]]
- [[day1-test-results|Day 1 Test Results]]

---

## Embedded Knowledge Base

![[Bases/Project Knowledge Base.base]]
