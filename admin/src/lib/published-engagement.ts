/**
 * Which interactive engagement widgets (newsletter / Yes-No feedback) a published article's template actually defines.
 * The published snapshot (template_key/version, blocks_json, template_config_json) is the only source: absent, disabled,
 * hidden, unknown or invalid configuration means "do not render". Mirrors rio-frontend/lib/blogArticle.mjs.
 */
type Rec = Record<string, unknown>;
const rec = (value: unknown): Rec => (value && typeof value === 'object' && !Array.isArray(value) ? (value as Rec) : {});
const present = (value: unknown): boolean => {
  const r = rec(value);
  return Object.keys(r).length > 0 && r.enabled !== false && r.hidden !== true;
};

export interface PublishedEngagement { feedback: boolean; newsletter: boolean }

export function resolvePublishedEngagement(templateKey: string, templateVersion: number, blocksJson: unknown, templateConfigJson: unknown): PublishedEngagement {
  const doc = rec(blocksJson);
  if (templateKey === 'template_1' && templateVersion === 2) return { feedback: present(rec(doc.blocks).feedback), newsletter: false };
  if (templateKey === 'template_2' && templateVersion === 1) return { feedback: present(rec(doc.blocks).feedback), newsletter: present(rec(doc.sidebar).newsletter) };
  if (templateKey === 'custom_template') {
    const config = rec(templateConfigJson);
    if (config.schemaVersion !== 1 || !Array.isArray(config.sections)) return { feedback: false, newsletter: false };
    const instances = rec(doc.custom_instances);
    let feedback = false;
    let newsletter = false;
    for (const section of config.sections) {
      const s = rec(section);
      if (s.enabled === false || !Array.isArray(s.slots)) continue;
      for (const slot of s.slots) {
        const components = rec(slot).components;
        if (!Array.isArray(components)) continue;
        for (const component of components) {
          const c = rec(component);
          if (c.enabled === false) continue;
          if (c.componentKey === 'feedback' && typeof c.blockId === 'string' && rec(instances[c.blockId]).enabled === true) feedback = true;
          if (c.componentKey === 'newsletter_card' && rec(c.settings).hidden !== true) newsletter = true;
        }
      }
    }
    return { feedback, newsletter };
  }
  return { feedback: false, newsletter: false };
}
