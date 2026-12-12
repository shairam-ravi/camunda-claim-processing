-- V2: O-1 audit of request status changes (DEC-14). Forward-only, like V1.
-- Written only by RequestStatusService, the single place a request's status changes.
-- O-2: (request_id, to_status, job_key) makes the write idempotent for a repeated job;
-- job_key is null for changes not made by a job (intake, and later user actions).

create table request_event (
    id          bigint generated always as identity primary key,
    request_id  bigint       not null references claim_request (id) on delete cascade,
    from_status varchar(24)
        check (from_status in ('RECEIVED', 'TRIAGE', 'IN_VERIFICATION', 'AWAITING_APPROVAL',
                               'COMPLETED', 'REJECTED', 'CANCELLED')),   -- null when the request is created
    to_status   varchar(24)  not null
        check (to_status in ('RECEIVED', 'TRIAGE', 'IN_VERIFICATION', 'AWAITING_APPROVAL',
                             'COMPLETED', 'REJECTED', 'CANCELLED')),
    actor       varchar(256) not null,                -- sender/uploader, admin username or 'system'
    job_key     bigint,
    created_at  timestamptz  not null default now(),
    constraint request_event_job_uk unique (request_id, to_status, job_key)
);
create index request_event_request_idx on request_event (request_id, id);
