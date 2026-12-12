#!/usr/bin/env node
// Lint Camunda 8 BPMN files: bpmnlint (recommended + camunda-compat 8.10) + project rules.
// Usage: node lint.mjs [file.bpmn ...]   (default: all *.bpmn under backend/src/main/resources/camunda)
// Exit code 1 if any error is found.
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BpmnModdle } from 'bpmn-moddle';

const require = createRequire(import.meta.url);
const zeebe = require('zeebe-bpmn-moddle/resources/zeebe.json');
const { Linter } = require('bpmnlint');
const NodeResolver = require('bpmnlint/lib/resolver/node-resolver');

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '../../../..');
const defaultDir = join(repoRoot, 'backend/src/main/resources/camunda');

const LINT_CONFIG = {
  extends: ['bpmnlint:recommended', 'plugin:camunda-compat/camunda-cloud-8-10'],
  rules: {
    // Lanes are laid out once by hand in Desktop Modeler; the placeholder DI may overlap.
    'no-overlapping-elements': 'warn',
    // Custom React tasklist (D-2): user tasks have no Camunda form.
    'camunda-compat/user-task-definition': 'off'
  }
};

const REQUIRED_LISTENER_EVENTS = ['creating', 'assigning'];
const NOTIFY_JOB_TYPE = 'task-notify';

function files() {
  const args = process.argv.slice(2);
  if (args.length) return args.map(a => resolve(a));
  if (!existsSync(defaultDir)) return [];
  return readdirSync(defaultDir).filter(f => f.endsWith('.bpmn')).map(f => join(defaultDir, f));
}

const ext = (el, type) => (el.extensionElements?.values || []).filter(v => v.$instanceOf(type));
const isA = (el, type) => el.$instanceOf(type);

/** Project rules (see references/conventions.md). Returns [{id, message}]. */
function projectRules(definitions) {
  const errors = [];
  const err = (id, message) => errors.push({ id, message });

  const processes = definitions.rootElements.filter(e => isA(e, 'bpmn:Process'));
  const collab = definitions.rootElements.find(e => isA(e, 'bpmn:Collaboration'));
  const allElements = new Map();

  for (const proc of processes) {
    // P1: executable process inside a pool
    const participant = collab?.participants?.find(p => p.processRef === proc);
    if (!participant) err(proc.id, 'process must be inside a pool (collaboration participant)');
    if (!proc.isExecutable) err(proc.id, 'process must be executable');

    // P2: every top-level flow node in exactly one lane
    const lanes = (proc.laneSets || []).flatMap(ls => ls.lanes || []);
    if (lanes.length === 0) err(proc.id, 'process must have swimlanes');
    const laneCount = new Map();
    for (const lane of lanes) for (const n of lane.flowNodeRef || []) laneCount.set(n.id, (laneCount.get(n.id) || 0) + 1);

    const visit = (container, topLevel) => {
      for (const a of container.artifacts || []) allElements.set(a.id, a);
      for (const el of container.flowElements || []) {
        allElements.set(el.id, el);
        if (topLevel && isA(el, 'bpmn:FlowNode') && (laneCount.get(el.id) || 0) !== 1) {
          err(el.id, `flow node must be in exactly one lane (found ${laneCount.get(el.id) || 0})`);
        }
        // P3: user tasks — notification listeners + SLA timer
        if (isA(el, 'bpmn:UserTask')) {
          const listeners = ext(el, 'zeebe:TaskListeners').flatMap(t => t.listeners || []);
          for (const ev of REQUIRED_LISTENER_EVENTS) {
            if (!listeners.some(l => l.eventType === ev && l.type === NOTIFY_JOB_TYPE)) {
              err(el.id, `user task needs a "${ev}" task listener of type "${NOTIFY_JOB_TYPE}" (R-4)`);
            }
          }
          const hasSla = (container.flowElements || []).some(b => isA(b, 'bpmn:BoundaryEvent') && b.attachedToRef === el
            && b.cancelActivity === false
            && (b.eventDefinitions || []).some(d => isA(d, 'bpmn:TimerEventDefinition')));
          if (!hasSla) err(el.id, 'user task needs a non-interrupting timer boundary event for its SLA (R-7)');
        }
        // P4: exclusive gateway splits have a default flow
        if (isA(el, 'bpmn:ExclusiveGateway') && (el.outgoing || []).length > 1 && !el.default) {
          err(el.id, 'exclusive gateway with several outgoing flows needs a default flow');
        }
        // P5: service tasks declare a job type
        if (isA(el, 'bpmn:ServiceTask') && !ext(el, 'zeebe:TaskDefinition').some(t => t.type)) {
          err(el.id, 'service task needs zeebe:taskDefinition with a type');
        }
        // P6: every flow node has a name
        if (isA(el, 'bpmn:FlowNode') && !el.name?.trim()) err(el.id, 'flow node needs a name');
        if (isA(el, 'bpmn:SubProcess')) visit(el, false);
      }
    };
    visit(proc, true);
    for (const lane of lanes) allElements.set(lane.id, lane);
    if (participant) allElements.set(participant.id, participant);
  }

  // P7: DI completeness — every element drawn, every DI points at a real element
  const plane = definitions.diagrams?.[0]?.plane;
  const drawn = new Set();
  for (const di of plane?.planeElement || []) {
    const ref = di.bpmnElement;
    if (!ref || !allElements.has(ref.id)) err(di.id, 'diagram element references a missing BPMN element');
    else drawn.add(ref.id);
  }
  // Flow elements are covered by bpmnlint's no-bpmndi; check pools and lanes here.
  for (const [id, el] of allElements) {
    if ((isA(el, 'bpmn:Lane') || isA(el, 'bpmn:Participant')) && !drawn.has(id)) err(id, `${el.$type} has no diagram (DI) element`);
  }
  return errors;
}

async function lintFile(file) {
  const moddle = new BpmnModdle({ zeebe });
  const { rootElement: definitions, warnings } = await moddle.fromXML(readFileSync(file, 'utf8'));
  const linter = new Linter({ config: LINT_CONFIG, resolver: new NodeResolver({ require }) });
  const results = await linter.lint(definitions);

  const out = [];
  for (const w of warnings) out.push({ level: 'error', rule: 'xml-import', id: w.element?.id || '-', message: w.message });
  for (const [rule, reports] of Object.entries(results)) {
    for (const r of reports) out.push({ level: r.category === 'warn' ? 'warn' : 'error', rule, id: r.id, message: r.message });
  }
  for (const e of projectRules(definitions)) out.push({ level: 'error', rule: 'project', ...e });
  return out;
}

const targets = files();
if (!targets.length) {
  console.error(`No .bpmn files found (looked in ${relative(process.cwd(), defaultDir)})`);
  process.exit(1);
}
let failed = false;
for (const f of targets) {
  const issues = await lintFile(f);
  const errors = issues.filter(i => i.level === 'error');
  console.log(`\n${relative(repoRoot, f)}: ${errors.length} error(s), ${issues.length - errors.length} warning(s)`);
  for (const i of issues) console.log(`  ${i.level.padEnd(5)} ${i.rule.padEnd(32)} ${i.id}: ${i.message}`);
  if (errors.length) failed = true;
}
process.exit(failed ? 1 : 0);
