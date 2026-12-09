import { describe, expect, it } from 'vitest';
import { createClientSchema } from '../src/modules/platform/platform.validation.js';

const client = { client_name: 'Example', client_slug: 'example', initial_status: 'active' };

describe('client onboarding validation', () => {
  it('accepts standalone and secure automatic onboarding', () => {
    expect(createClientSchema.safeParse(client).success).toBe(true);
    expect(createClientSchema.safeParse({ ...client, website_url: 'https://example.com', administrator: { name: 'Admin', email: 'admin@example.com', password_method: 'automatic' } }).success).toBe(true);
  });
  it('enforces the manual password minimum and excludes secrets from website URLs', () => {
    expect(createClientSchema.safeParse({ ...client, administrator: { name: 'Admin', email: 'admin@example.com', password_method: 'manual', password: 'short' } }).success).toBe(false);
    expect(createClientSchema.safeParse({ ...client, website_url: 'https://user:password@example.com' }).success).toBe(false);
    expect(createClientSchema.safeParse({ ...client, administrator: { name: 'Admin', email: 'admin@example.com', password_method: 'manual', password: 'long-password-123' } }).success).toBe(true);
  });
});
