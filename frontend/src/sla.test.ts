import { describe, expect, it } from 'vitest';
import type { Notification } from './api';
import { breachForTask, decidedLate, slaLabel } from './sla';

const now = new Date(2026, 11, 12, 15, 0);

const note = (id: number, type: string, taskKey: number | null, createdAt: Date): Notification => ({
  id, recipient: 'admin1', type, ref: 'REQ-1', taskKey, message: `${type} ${id}`,
  createdAt: createdAt.toISOString(), readAt: null,
});

describe('SLA state (UI-SPEC 2, slice 2; DEC-20)', () => {
  it('R-7: no badge when the SLA is not breached (due times are not in the API, DEC-21)', () => {
    expect(slaLabel({ breached: false }, now)).toBeNull();
  });

  it('R-7: a breach with a known time says how long ago', () => {
    expect(slaLabel({ breached: true, breachedAt: new Date(2026, 11, 12, 13, 0).toISOString() }, now))
      .toBe('SLA breached 2h ago');
  });

  it('R-7: a breach without a known time says just that', () => {
    expect(slaLabel({ breached: true }, now)).toBe('SLA breached');
  });

  it('R-7: a task counts as breached when the viewer got an SLA or triage-overdue notification for it', () => {
    const notes = [
      note(1, 'TASK_ASSIGNED', 7, new Date(2026, 11, 12, 9, 0)),
      note(2, 'SLA_BREACH', 7, new Date(2026, 11, 12, 13, 0)),
      note(3, 'TRIAGE_OVERDUE', 9, new Date(2026, 11, 12, 14, 0)),
    ];
    expect(breachForTask(7, notes)).toEqual({ breached: true, breachedAt: notes[1].createdAt });
    expect(breachForTask(9, notes)).toEqual({ breached: true, breachedAt: notes[2].createdAt });
    expect(breachForTask(8, notes)).toEqual({ breached: false });
  });

  it('R-7: the earliest breach notification gives the breach time', () => {
    const notes = [
      note(2, 'SLA_BREACH', 7, new Date(2026, 11, 12, 13, 0)),
      note(5, 'SLA_BREACH', 7, new Date(2026, 11, 12, 14, 0)),
    ];
    expect(breachForTask(7, notes).breachedAt).toBe(notes[0].createdAt);
  });

  it('R-7: a decided claim with a breached SLA was decided late', () => {
    expect(decidedLate({ decision: 'APPROVED', slaBreached: true })).toBe(true);
    expect(decidedLate({ decision: 'APPROVED', slaBreached: false })).toBe(false);
    expect(decidedLate({ decision: null, slaBreached: true })).toBe(false);
  });
});
