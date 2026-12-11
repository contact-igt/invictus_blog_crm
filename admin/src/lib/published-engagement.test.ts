import { describe, expect, it } from 'vitest';
import { resolvePublishedEngagement as r } from './published-engagement';

const doc = (fb: unknown, nl: unknown) => ({ blocks: { feedback: fb }, sidebar: { newsletter: nl } });
const cfg = (components: unknown[]) => ({ schemaVersion: 1, sections: [{ id: 's', layout: 'full_width', slots: [{ id: 'a', components }] }] });

describe('resolvePublishedEngagement', () => {
  it('template 1 v2 / v1 never show a newsletter; feedback follows blocks.feedback', () => {
    expect(r('template_1', 2, doc({ enabled: true }, { enabled: true }), null)).toEqual({ feedback: true, newsletter: false });
    expect(r('template_1', 2, doc({ enabled: false }, undefined), null)).toEqual({ feedback: false, newsletter: false });
    expect(r('template_1', 1, doc({ enabled: true }, { enabled: true }), null)).toEqual({ feedback: false, newsletter: false });
  });
  it('template 2: both, one, neither, disabled, hidden, absent', () => {
    expect(r('template_2', 1, doc({ enabled: true }, { enabled: true }), null)).toEqual({ feedback: true, newsletter: true });
    expect(r('template_2', 1, doc({ enabled: true }, { enabled: false }), null)).toEqual({ feedback: true, newsletter: false });
    expect(r('template_2', 1, doc({ enabled: false }, { enabled: true }), null)).toEqual({ feedback: false, newsletter: true });
    expect(r('template_2', 1, doc({ enabled: true, hidden: true }, { hidden: true, enabled: true }), null)).toEqual({ feedback: false, newsletter: false });
    expect(r('template_2', 1, null, null)).toEqual({ feedback: false, newsletter: false });
  });
  it('custom templates use the snapshot layout and per-block instances; invalid config shows nothing', () => {
    const d = { custom_instances: { fb: { enabled: true }, fb_off: { enabled: false } } };
    expect(r('custom_template', 1, d, cfg([{ componentKey: 'feedback', blockId: 'fb' }, { componentKey: 'newsletter_card' }]))).toEqual({ feedback: true, newsletter: true });
    expect(r('custom_template', 1, d, cfg([{ componentKey: 'feedback', blockId: 'fb_off' }]))).toEqual({ feedback: false, newsletter: false });
    expect(r('custom_template', 1, d, cfg([{ componentKey: 'newsletter_card', enabled: false }]))).toEqual({ feedback: false, newsletter: false });
    expect(r('custom_template', 1, d, { schemaVersion: 9 })).toEqual({ feedback: false, newsletter: false });
    expect(r('mystery', 3, doc({ enabled: true }, { enabled: true }), null)).toEqual({ feedback: false, newsletter: false });
  });
});
