import type { TenantActor } from '../admin/tenant/tenant-actor.js';
import type { CustomTemplateStatus } from './custom-template.model.js';

export type { CustomTemplateStatus };

export const customTemplateStatuses = ['draft', 'active', 'archived'] as const satisfies readonly CustomTemplateStatus[];

export const CUSTOM_TEMPLATE_VERSION_CONFLICT = 'CUSTOM_TEMPLATE_VERSION_CONFLICT';
export const CUSTOM_TEMPLATE_IN_USE = 'CUSTOM_TEMPLATE_IN_USE';

export type CustomTemplateActor = TenantActor;

export interface CustomTemplateUsage {
  total_blog_versions: number;
  distinct_blogs: number;
  published_blog_versions: number;
}
