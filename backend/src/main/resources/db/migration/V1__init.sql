-- V1: MVP schema (docs/PLAN.md "Data"). Forward-only; roll back with a new migration (rollback section of the plan).
-- Times are timestamptz (UTC). Unique keys marked O-2 make workers idempotent.

create table app_user (
    username     varchar(64)  primary key,
    display_name varchar(128) not null,
    email        varchar(256) not null,
    role         varchar(16)  not null check (role in ('ADMIN', 'HANDLER')),
    active       boolean      not null default true
);

create table claim_type_def (
    code            varchar(32)  primary key,
    label           varchar(128) not null,
    default_sla     varchar(32)  not null,           -- ISO-8601 duration, e.g. PT4H
    dmn_decision_id varchar(128) not null
);

create table claim_request (
    id                   bigint generated always as identity primary key,
    reference_no         varchar(32)  not null unique,
    channel              varchar(16)  not null check (channel in ('EMAIL', 'UPLOAD')),
    sender               varchar(256) not null,
    subject              varchar(512),
    source_message_id    varchar(512) unique,        -- R-1.3: email dedup; null for uploads
    status               varchar(24)  not null
        check (status in ('RECEIVED', 'TRIAGE', 'IN_VERIFICATION', 'AWAITING_APPROVAL',
                          'COMPLETED', 'REJECTED', 'CANCELLED')),
    needs_review         boolean      not null default false,  -- R-1.2: unparseable / zero claims
    process_instance_key bigint,
    triaged_by           varchar(64)  references app_user (username),
    approved_count       integer,
    rejected_count       integer,
    received_at          timestamptz  not null default now(),
    updated_at           timestamptz  not null default now()
);

create table request_document (
    id           bigint generated always as identity primary key,
    request_id   bigint       not null references claim_request (id) on delete cascade,
    filename     varchar(512) not null,
    content_type varchar(128),
    size_bytes   bigint       not null,
    sha256       char(64)     not null,
    content      bytea        not null,               -- MVP: stored inline; object storage in production
    created_at   timestamptz  not null default now()
);

create table claim (
    id              bigint generated always as identity primary key,
    request_id      bigint        not null references claim_request (id) on delete cascade,
    claim_number    varchar(64)   not null,
    claim_type      varchar(32)   not null,          -- unknown types are routed with the GENERIC DMN
    claimant_name   varchar(256)  not null,
    claimant_ref    varchar(128),
    amount          numeric(14,2) not null check (amount >= 0),
    currency        char(3)       not null,
    incident_date   date,
    description     text,
    attributes      jsonb         not null default '{}'::jsonb,  -- R-1.1: free-form in the MVP
    status          varchar(24)   not null
        check (status in ('RECEIVED', 'ROUTED', 'DECIDED', 'CANCELLED')),
    duplicate_of    bigint        references claim (id),          -- R-1.3: flagged, not rejected
    routing_mode    varchar(16)   check (routing_mode in ('AUTO', 'MANUAL')),
    assignee        varchar(64)   references app_user (username),
    assigned_by     varchar(64)   references app_user (username),
    sla_breached    boolean       not null default false,
    decision        varchar(16)   check (decision in ('APPROVED', 'REJECTED')),
    decision_reason varchar(1000),
    decided_by      varchar(64),
    decided_at      timestamptz,
    created_at      timestamptz   not null default now(),
    updated_at      timestamptz   not null default now()
);
create index claim_request_id_idx on claim (request_id);
create index claim_number_ref_idx on claim (claim_number, claimant_ref);
create index claim_assignee_idx on claim (assignee) where status = 'ROUTED';

-- O-1 audit log; O-2: (claim_id, type, job_key) is the worker idempotency key.
create table claim_event (
    id         bigint generated always as identity primary key,
    claim_id   bigint      not null references claim (id) on delete cascade,
    type       varchar(32) not null,                 -- DECISION_RECORDED, DECISION_REVERTED, ROUTED, ...
    actor      varchar(64) not null,
    job_key    bigint,                               -- null for user actions
    payload    jsonb       not null default '{}'::jsonb,
    created_at timestamptz not null default now(),
    constraint claim_event_job_uk unique (claim_id, type, job_key)
);

-- R-4 in-app notifications, polled by the UI (DEC-6); O-2: (recipient, type, task_key) is unique.
create table notification (
    id         bigint generated always as identity primary key,
    recipient  varchar(64)  not null,
    type       varchar(32)  not null,                -- TASK_CREATED, TASK_ASSIGNED, SLA_BREACH, ...
    ref        varchar(64)  not null,                -- request reference or claim id
    task_key   bigint,
    message    varchar(1000) not null,
    created_at timestamptz  not null default now(),
    read_at    timestamptz,
    constraint notification_uk unique (recipient, type, task_key)
);
create index notification_recipient_idx on notification (recipient, id);

-- Seed data ------------------------------------------------------------------
insert into claim_type_def (code, label, default_sla, dmn_decision_id) values
    ('GENERIC',   'Generic claim',   'PT4H', 'auto-verify-generic'),
    ('INSURANCE', 'Insurance claim', 'PT8H', 'auto-verify-insurance'),
    ('EXPENSE',   'Expense claim',   'PT4H', 'auto-verify-expense');

-- U-1: demo users for the act-as switcher (example.com addresses; email is only logged)
insert into app_user (username, display_name, email, role) values
    ('admin1',   'Avery Admin',   'admin1@example.com',   'ADMIN'),
    ('admin2',   'Blake Admin',   'admin2@example.com',   'ADMIN'),
    ('handler1', 'Casey Handler', 'handler1@example.com', 'HANDLER'),
    ('handler2', 'Drew Handler',  'handler2@example.com', 'HANDLER'),
    ('handler3', 'Emery Handler', 'handler3@example.com', 'HANDLER');
