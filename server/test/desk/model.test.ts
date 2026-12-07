import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DeskError, overviewForModel, projectForModel } from '../../lib/desk';

const fx = (name: string): unknown => JSON.parse(readFileSync(new URL(`../../lib/desk/fixtures/${name}`, import.meta.url), 'utf8'));
const NEVER = ['29ABCDE1234F1Z5', 'ABCDE1234F', 'priya@banyan.example', '98450', 'Whitefield', 'SS/26/015', 'Pvt Ltd', 'Referral', 'view-01.png', 'X-Amz'];

/** Every key anywhere in a value. */
function keys(v: unknown, out = new Set<string>()): Set<string> {
  if (Array.isArray(v)) for (const x of v) keys(x, out);
  else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) (out.add(k), keys(x, out));
  return out;
}

describe('projectForModel', () => {
  const p = projectForModel(fx('project.STH-26-015.json'));
  const text = JSON.stringify(p);

  it('drops tax ids, emails, phones, addresses, contract numbers, files and ids', () => {
    for (const s of NEVER) expect(text).not.toContain(s);
    const k = keys(p);
    for (const name of ['id', 'gstin', 'pan', 'legal_name', 'billing_address', 'site_address', 'rera', 'email', 'phone', 'number',
      'po_number', 'scope', 'usage', 'cancellation', 'documents', 'requirements', 'files', 'comments', 'notes', 'how_found', 'client_id', 'user_id']) {
      expect(k.has(name)).toBe(false);
    }
  });
  it('keeps the named facts', () => {
    expect(text).toContain('Priya Menon');
    expect(text).toContain('720000');
    expect(text).toContain('with_client');
    expect(p.contacts).toEqual([{ name: 'Priya Menon', role: 'Marketing head', access: 'approver', has_phone: true }]);
    expect(p.contract).toEqual({ value: 720000, status: 'signed', signed_on: '2026-11-01' });
    expect(p.invoices[0]).toMatchObject({ milestone: 'Advance', amount: 360000, paid_on: '2026-11-05' });
    expect(p.open_tasks).toEqual([{ title: 'Render the 12 views', assignee_name: 'Kabir Sethi', due_on: '2026-12-12', status: 'doing', note: 'Eight of twelve done' }]);
    expect(p.next_milestone).toEqual({ name: 'Still renders', due_on: '2026-12-18', words: 'In 11 days' });
  });
  it('cuts every string to one line of at most 120 characters and caps open tasks at 20', () => {
    const raw = fx('project.STH-26-015.json') as Record<string, any>;
    raw.name = `Line one\nline two ${'x'.repeat(200)}`;
    raw.tasks = Array.from({ length: 40 }, (_, i) => ({ title: `T${i}`, status: i === 0 ? 'done' : 'todo', due_on: `2026-12-${String(10 + (i % 18)).padStart(2, '0')}`, note: null, assignee_name: null }));
    const q = projectForModel(raw);
    expect(q.name).not.toContain('\n');
    expect((q.name as string).length).toBe(120);
    expect(q.open_tasks).toHaveLength(20);
    expect(q.open_tasks.some((t) => t.title === 'T0')).toBe(false);
    expect(q.open_tasks.map((t) => t.due_on)).toEqual([...q.open_tasks.map((t) => t.due_on)].sort());
  });
  it('an answer that does not fit is desk_unreachable', () => {
    expect(() => projectForModel({ nope: 1 })).toThrow(DeskError);
  });
});

describe('overviewForModel', () => {
  const o = overviewForModel(fx('overview.json'));
  it('keeps counts, project rows and deadlines by name, with no ids', () => {
    expect(o.counts).toEqual({ projects: 4, on_time: 3, late: 1, waiting_on_client: 2, changes_open: 3, invoices_to_chase: 1 });
    expect(o.projects[0]).toEqual({
      code: 'STH-26-015', name: 'The Banyan Residences', client_name: 'Banyan Developers', stage: 'production', percent_done: 43,
      delivery: '30 Dec 2026', forecast: 'On time', late: false, late_days: 0, waiting: 'Studio: 8 tasks open', waiting_on_client: false,
    });
    expect(o.this_week).toEqual([{ project_code: 'STH-26-015', project_name: 'The Banyan Residences', name: 'Still renders', due_on: '2026-12-11', words: 'In 4 days' }]);
    expect(o.late).toEqual([]);
    expect(o.next_week).toEqual([]);
    expect(keys(o).has('id')).toBe(false);
    expect(keys(o).has('tasks_done')).toBe(false);
  });
  it('caps projects at 20', () => {
    const raw = fx('overview.json') as Record<string, any>;
    raw.projects = Array.from({ length: 45 }, () => raw.projects[0]);
    expect(overviewForModel(raw).projects).toHaveLength(20);
  });
});
