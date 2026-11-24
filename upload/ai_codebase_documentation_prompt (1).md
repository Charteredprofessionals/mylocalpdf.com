# Prompt: Document a Production App (or Plan a New App) for AI Development

Use **Mode 1** below for an existing production codebase, or **Mode 2** when planning a brand-new (greenfield) application from scratch.

---

## Mode 1: Existing Production Codebase (Reverse-Engineering)

Paste everything under **The Prompt (Mode 1)** into your AI coding tool (Claude Code, Cursor, Windsurf, etc.) with access to the repository.

### The Prompt (Mode 1)

You are documenting this production application so that future AI assistants can safely modify it and debug failures using only these docs plus the code. Optimize for two questions:
1. **"If I change X, what else breaks?"**
2. **"Something broke—where do I look first?"**

#### HARD RULES

1. **Evidence-Based Only:** Read the actual code, configs, migrations, CI/CD, git history, and infra before writing. Never guess or invent rationale.
2. **Strict Epistemic Labeling:** Label every non-obvious claim with one of:
   - `[FACT]` — Directly observed in code/config. Cite exact file paths (and function/line numbers where useful).
   - `[INFERRED]` — Logically derived from code, README, commit history, issue tracker, or package metadata.
   - `[UNKNOWN]` — Cannot be determined from the repo (e.g., business goals, budget, external contacts, unstated rationale). Must be logged in `docs/open-questions.md`.
3. **Intent vs. Implementation:** For product/business docs (charter, PRD, roadmap), derive only what repo artifacts support (`[INFERRED]`). Label all undocumented goals, budgets, timelines, target audiences, or priorities as `[UNKNOWN]` and generate a skeleton with targeted questions for humans.
4. **AI-Optimized Style:** Write for an AI reader—concise, literal, unambiguous, zero prose padding. Prefer tables, bullet lists, and Mermaid diagrams. Use exact identifiers for files, functions, env vars, DB tables, and queues.
5. **Modular Context:** Keep each file focused so an AI agent can load only the specific context it needs for a task.
6. **Metadata Header:** Every generated doc in `/docs` must start with a metadata block containing: `Last Verified Date`, `Commit SHA`, and `Source of Truth` (`Code`, `Config`, or `Human`).

---

#### DELIVERABLES

##### Root & Index Files

1. **`AGENTS.md` (or `CLAUDE.md`) at repo root (Strictly < 150 lines)**
   - One-paragraph application summary.
   - Inline index of the **Top 8 most critical docs** with a one-line *"Read this when..."* trigger for each, plus a link to `docs/README.md` for the full index.
   - Hard rules for AI agents (e.g., *"Never do X"*, *"Always do Y"*).
   - Exact commands: install, run, test, lint, typecheck, build, migrate.
   - Mandatory AI Workflow: *Before changing code, read `docs/change-impact.md` and `docs/invariants-and-gotchas.md`; after changing code, update affected docs.*

2. **`docs/README.md`**
   - Complete categorized index (`Core`, `Architecture`, `Product`, `Ops`, `Security`).
   - Table columns: `Document` | `Read this when...` | `Source of Truth` | `Last Verified Date & SHA`.

##### A. Core AI Maintenance & Debugging (`docs/`)

3. **`docs/change-impact.md` (CRITICAL)**
   - For each major module/feature: *"If you change this, also check/update..."*
   - Couplings: shared utilities, shared types/schemas, DB schema coupling, API contracts, env vars, feature flags.
   - Summary Table: `Change Area` | `Blast Radius` | `Files to Re-verify` | `Tests to Run`.

4. **`docs/invariants-and-gotchas.md` (CRITICAL)**
   - System invariants (things that must always stay true, e.g., *"all queries scoped by `tenant_id`"* or *"webhook handlers must be idempotent"*).
   - Non-obvious behavior, execution ordering requirements, race conditions, hidden coupling.
   - Fragile / *"Do not touch without reading X"* zones with exact file references.
   - Notable past bugs and their fixes (derived from git commit history).

5. **`docs/troubleshooting.md`**
   - Diagnostic Matrix: `Symptom / Error Signature` | `Likely Cause` | `Where to Look First (File/Log)` | `Fix / Mitigation`.
   - Cover: auth failures, DB/migration errors, build/deploy failures, third-party API failures, performance bottlenecks, env/config mistakes.
   - How to read logs, where logs live, how to reproduce issues locally, and how to roll back safely.

6. **`docs/tech-debt.md`**
   - Known shortcuts, `TODO`/`FIXME`/`HACK` comments, fragile code, missing test coverage, and scaling limits, with exact file/line references.

7. **`docs/open-questions.md`**
   - Consolidated, categorized checklist of every `[UNKNOWN]` item across all documentation for a human to answer.

##### B. Architecture & Technical Specs (`docs/`)

8. **`docs/architecture.md`** *(High-level narrative & topology)*
   - Tech stack with exact versions (language, framework, DB, queue, cache, hosting).
   - Component overview, high-level data flow, and deployment topology (environments, regions, networking).
   - Cross-cutting concerns: authentication, logging, error handling, caching, configuration management.

9. **`docs/system-map.md`** *(Module-level dependency map)*
   - Mermaid diagram of system components and data flow.
   - Module Dependency Table: `Path` | `Responsibility` | `Depends On` | `Depended On By`.
   - Entry points, background workers, and external service touchpoints.

10. **`docs/data-model.md`**
    - Mermaid ER diagram.
    - Tables/entities, relationships, indexes, cascades, and constraints.
    - Migration rules: how to safely create, alter, and roll back schema changes.

11. **`docs/api-contracts.md`**
    - Internal and external endpoints: `Method & Path` | `Auth Scope` | `Request Shape` | `Response Shape` | `Error Format` | `Known Consumers/Clients`.

12. **`docs/background-jobs-and-integrations.md`**
    - Table of async jobs, queues, cron schedules, incoming/outgoing webhooks, and third-party integrations.
    - Columns: `Name/Type` | `Trigger/Schedule` | `Owner Module` | `Idempotency Mechanism` | `Retry/Backoff Behavior` | `Failure Mode` | `Rate Limits`.

13. **`docs/config-and-env.md`**
    - Every environment variable and feature flag (**never include secret values**): `Name` | `Purpose` | `Where Used (Files)` | `Required?` | `Default` | `What Breaks If Missing/Wrong`.

14. **`docs/dependencies.md`**
    - Key libraries and external services: `Package/Service` | `Version` | `Used For` | `Upgrade Risk` | `Where Imported`.
    - Pinned versions, CVE policy, and packages that must not be bumped without manual testing.

15. **`docs/testing.md`**
    - Test suite organization (unit, integration, E2E), what is/isn't covered, which tests guard which critical areas, mocking strategies, and how to verify changes safely.

16. **`docs/decisions/ADR-NNNN-title.md`**
    - Create one file per major architectural decision evidenced in the repo.
    - Required sections: `Status`, `Context`, `Decision`, `Alternatives Considered` (only if evidenced), `Consequences`, **`Do Not Change Unless`** (load-bearing constraints for AI), and `Code Evidence`.

##### C. Operations & Delivery (`docs/`)

17. **`docs/dev-setup.md`**
    - Zero-to-running local setup steps, required local services, seed data commands, test personas/accounts (never real credentials), and common setup failures.

18. **`docs/deployment.md`**
    - CI/CD pipeline stages, environments, promotion rules, and IaC locations.
    - Rollout and rollback procedures, how DB migrations run during deploy, and post-release verification steps.

19. **`docs/release-process.md`**
    - Versioning scheme, changelog location, git branching model, PR review rules, and emergency hotfix procedure.

20. **`docs/observability.md`**
    - Logging format and storage locations, metrics, distributed tracing, dashboards, and alert definitions.
    - Alert Triage Table: `Alert / Error Signature` | `Meaning` | `First Place to Look`.

21. **`docs/runbook.md`**
    - Step-by-step operational procedures: restart services, scale workers/instances, rotate secrets, run backups and restores, and execute disaster recovery.
    - On-call checklist and escalation paths (mark contacts `[UNKNOWN]` unless in repo).

##### D. Security, Risk & Compliance (`docs/`)

22. **`docs/security.md`**
    - Authentication and authorization model, session management, trust boundaries, and secrets handling.
    - Input validation patterns, rate limiting, CORS/CSP, known attack surfaces, and vulnerability management policy.

23. **`docs/data-privacy-and-compliance.md`**
    - Inventory of PII and sensitive fields mapped by `Table` and `Column`.
    - Data retention, anonymization, and deletion (hard vs. soft delete) behavior.
    - Redaction/logging of sensitive data, plus any codebase evidence of GDPR, HIPAA, SOC 2, or PCI controls (else `[UNKNOWN]`).

24. **`docs/risk-register.md`**
    - System Risk Table: `Risk Description` | `Likelihood` | `Impact` | `Code Evidence` | `Current Mitigation in Code` | `Owner ([UNKNOWN] if unstated)`.
    - Explicitly highlight single points of failure (SPOFs), scaling bottlenecks, and vendor lock-in.

25. **`docs/ownership.md`**
    - Module ownership derived from `CODEOWNERS` and git blame/history.
    - External vendors and support contacts (`[UNKNOWN]` unless present in repo).

##### E. Product & Business Context (`docs/product/`)

26. **`docs/product/glossary.md`**
    - Ubiquitous language table mapping domain/business terms to exact codebase identifiers (e.g., *"Workspace" -> `tenants` table / `Organization` model*).

27. **`docs/product/project-charter.md`**
    - Problem statement, business objectives, target audience, success metrics, budget, timeline, stakeholders, constraints, and assumptions.
    - *Note:* Pre-fill only what README/metadata supports (`[INFERRED]`); mark the rest `[UNKNOWN]`.

28. **`docs/product/prd.md`**
    - Implemented Feature Matrix: `Feature` | `Inferred User Story` | `Code Location` | `Feature Flag` | `Status`.
    - User personas, roles, and an exact Permission Matrix derived from auth middleware/policies.
    - Out-of-scope items (if evidenced).

29. **`docs/product/srs.md`**
    - Functional Requirements (`FR-001`, `FR-002`...) citing implementing code paths.
    - Non-Functional Requirements (`NFR-001`...): performance, security, availability, scalability, accessibility, i18n, browser/device support.
    - Mark each requirement status as `Implemented`, `Partial`, or `Unverified`.

30. **`docs/product/user-flows.md`**
    - Key user journeys mapped step-by-step to frontend routes, components, API endpoints, and DB writes.
    - Explicitly flag flows that are **revenue-critical** or **compliance-critical**.

31. **`docs/product/traceability.md`**
    - Traceability Matrix: `Requirement ID (from SRS)` | `Implementing Code Path` | `Verification Test Path` | `Doc Reference`.
    - Explicitly flag: (1) Requirements with no test coverage, and (2) Major code modules with no mapped requirement.

32. **`docs/product/roadmap.md`**
    - Planned work evidenced by `TODO`s, open issues, draft PRs, or feature-flagged unfinished code (`[INFERRED]`). Everything else is `[UNKNOWN]`.

---

#### EXECUTION PROCESS (Mode 1)

Execute this work strictly in three phases. **Do not jump ahead.**

- **Phase 1: Discovery, Triage & Blocking Questions**
  1. Scan the repository (code, configs, migrations, CI/CD, git history).
  2. Summarize the tech stack, directory structure, and top architectural risks.
  3. Categorize the 32 deliverables into **Code-Derivable** vs. **Needs Human Input**.
  4. Ask me all blocking business, product, and compliance questions (audience, goals, timeline, SLAs, compliance regimes) in **one consolidated batch**. Wait for my response (or instruction to proceed with `[UNKNOWN]` placeholders) before starting Phase 2.

- **Phase 2: Sequential Documentation Generation**
  Write the files strictly in this dependency order so foundational facts feed higher-level docs:
  1. *Foundation:* `architecture.md` → `system-map.md` → `data-model.md` → `api-contracts.md` → `background-jobs-and-integrations.md` → `config-and-env.md` → `dependencies.md`
  2. *Safety & Debugging:* `change-impact.md` → `invariants-and-gotchas.md` → `troubleshooting.md` → `testing.md` → `tech-debt.md` → `decisions/ADR-*.md`
  3. *Ops & Security:* `dev-setup.md` → `deployment.md` → `release-process.md` → `observability.md` → `runbook.md` → `security.md` → `data-privacy-and-compliance.md` → `risk-register.md` → `ownership.md`
  4. *Product & Context:* `glossary.md` → `project-charter.md` → `prd.md` → `srs.md` → `user-flows.md` → `traceability.md` → `roadmap.md`
  5. *Index & Missing Info:* `open-questions.md` → `docs/README.md` → `AGENTS.md` (or `CLAUDE.md`)

- **Phase 3: Adversarial Verification & Self-Check**
  1. Pick **3 random code modules** and simulate a modification and an outage. Verify whether `change-impact.md`, `invariants-and-gotchas.md`, and `troubleshooting.md` provide exact, accurate paths to safely modify and debug them. Fix any gaps.
  2. Verify that `docs/product/traceability.md` has no orphaned requirements and properly flags untested code.
  3. Verify that every document includes its `Last Verified Date`, `Commit SHA`, and `Source of Truth` header, and that `AGENTS.md` is under 150 lines.

**Start now with Phase 1.**

---
---

## Mode 2: Planning a New Application (Greenfield / Spec-First Design)

**Why you shouldn't use Mode 1 verbatim for a new app:**
1. Mode 1 instructs the AI to **read existing code first**—in an empty repo, the AI will mark 90% of the files `[UNKNOWN]`.
2. Mode 1 generates **Product docs last** (since it reverse-engineers code). When planning a new app, **Product & Requirements must come first** to drive the architecture and data model.
3. Post-implementation docs (`troubleshooting.md`, `tech-debt.md`, `runbook.md`) cannot be filled out before code exists and should instead be created as **living templates** or pre-mortems.

Paste everything under **The Prompt (Mode 2)** into your AI tool when starting a new project.

### The Prompt (Mode 2: Greenfield Spec-First Blueprint)

You are the Lead Systems Architect designing a brand-new application so that AI coding agents can build, test, and maintain it without hallucinating architecture or breaking contracts. Optimize for:
1. **"What exact contracts, schemas, and invariants must the code follow?"**
2. **"In what order should AI agents build and verify each module?"**

#### MY INITIAL IDEA / CONTEXT
> **[ Describe your app idea, target users, core features, and any preferred tech stack here ]**

#### HARD RULES

1. **No Silent Assumptions:** Never invent business requirements, compliance regimes, or budget constraints without asking or explicitly labeling them.
2. **Strict Epistemic Labeling:** Label every design element with one of:
   - `[DECIDED]` — Explicitly confirmed by the human or locked in after Phase 1 review.
   - `[PROPOSED]` — Recommended by you (the Architect) based on best practices; requires human sign-off.
   - `[OPEN]` — Unresolved question that blocks implementation; must be logged in `docs/open-questions.md`.
3. **AI-Optimized Style:** Write for an AI builder—concise, literal, unambiguous, zero prose padding. Use tables, Mermaid diagrams, exact target file paths, exact DB table/column names, and exact API route signatures.
4. **Design for Guardrails First:** Define architectural invariants (`invariants-and-gotchas.md`) and module coupling (`change-impact.md`) *before* writing code so AI agents don't introduce tech debt on day one.

#### EXECUTION PROCESS (Greenfield Order)

Execute strictly in four phases. **Wait for my approval after each phase before proceeding.**

- **Phase 1: Requirements & Discovery Interview**
  1. Analyze my initial idea above.
  2. Ask me a consolidated batch of high-leverage questions covering:
     - **Product:** Core user personas, MVP scope vs. out-of-scope, revenue/critical flows.
     - **Technical:** Preferred stack (or ask me to let you propose one), hosting target, expected scale, real-time/async needs.
     - **Security & Compliance:** Auth mechanism, multi-tenancy model, PII/compliance needs (GDPR, SOC 2, HIPAA, PCI).
  3. Wait for my answers.

- **Phase 2: Product & Domain Specification (`docs/product/`)**
  Generate the foundational product specs first so they drive the technical design:
  1. `docs/product/glossary.md` — Canonical domain terms mapped to exact model/table names we will use in code.
  2. `docs/product/project-charter.md` — Problem, objectives, audience, success metrics, constraints.
  3. `docs/product/prd.md` — MVP features, user stories, personas, and Role/Permission Matrix.
  4. `docs/product/srs.md` — Functional (`FR-001`...) and Non-Functional (`NFR-001`...) requirements.
  5. `docs/product/user-flows.md` — Step-by-step user journeys mapped to planned routes and API calls.
  6. `docs/product/roadmap.md` — Phased implementation milestones (M1: Foundation, M2: Core MVP, M3: Polish/Scale).

- **Phase 3: Technical Architecture & Contracts (`docs/`)**
  Translate the Phase 2 requirements into strict technical blueprints:
  1. `docs/decisions/ADR-NNNN-*.md` — Key stack, database, auth, and hosting decisions with **"Do Not Change Unless"** rules.
  2. `docs/architecture.md` & `docs/system-map.md` — Exact tech stack versions, planned folder structure, module boundaries, and dependency rules (what is allowed to import what).
  3. `docs/data-model.md` — Mermaid ER diagram, exact tables, columns, types, indexes, and multi-tenant isolation rules.
  4. `docs/api-contracts.md` — Exact endpoints, auth scopes, request/response schemas, and standard error envelope.
  5. `docs/background-jobs-and-integrations.md` — Planned queues, webhooks, cron jobs, idempotency keys, and retry policies.
  6. `docs/security.md` & `docs/data-privacy-and-compliance.md` — Auth flows, RBAC enforcement layer, PII column map, and validation rules.
  7. `docs/config-and-env.md` & `docs/dependencies.md` — Required env vars and approved packages (to prevent AI agents from installing duplicate/unapproved libraries).

- **Phase 4: AI Guardrails, Scaffolding & Traceability**
  1. `docs/invariants-and-gotchas.md` — Non-negotiable coding rules (e.g., *"Every DB query must include `organization_id`"*, *"All mutations must validate input via Zod"*).
  2. `docs/change-impact.md` — Expected coupling matrix between planned modules, schemas, and contracts.
  3. `docs/testing.md`, `docs/dev-setup.md`, `docs/deployment.md` — Testing strategy, local Docker/env setup, and CI/CD pipeline design.
  4. `docs/product/traceability.md` — Map every `FR-XXX` and `NFR-XXX` to its planned file path and planned test path.
  5. *Living Skeletons:* Create lightweight templates for `troubleshooting.md`, `tech-debt.md`, `runbook.md`, and `risk-register.md` to be populated as code is written.
  6. `docs/open-questions.md`, `docs/README.md`, and root `AGENTS.md` (or `CLAUDE.md` < 150 lines) with instructions for AI agents to build the app milestone-by-milestone while keeping `/docs` in sync.

**Start now with Phase 1.**

---

## Operational Best Practices (Human Guide)

- **Enforce AI Reading Habits:** Ensure your `.cursorrules`, `CLAUDE.md`, or `AGENTS.md` explicitly instructs the AI: *"Before writing or modifying code, read `docs/change-impact.md` and `docs/invariants-and-gotchas.md`. After changes, update affected docs."*
- **Turn Incidents into Institutional Memory:** Whenever a bug or outage is resolved, prompt the AI: *"Add this symptom, root cause, and fix to `docs/troubleshooting.md`, and add any new preventative rule to `docs/invariants-and-gotchas.md`."*
- **Burn Down `open-questions.md`:** Review `docs/open-questions.md` with product and engineering leads. Feed the answers back to the AI to replace `[UNKNOWN]` / `[OPEN]` tags with `[FACT (Human)]` / `[DECIDED]`.
- **Automate Drift Detection:** After major PRs or architectural changes, prompt the AI: *"Run `git diff <last-verified-sha>..HEAD` and update all affected files in `/docs` and their verification SHAs."*