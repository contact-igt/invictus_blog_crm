import { FileText, Gauge, Image, LayoutTemplate, Mail, Settings, type LucideIcon } from 'lucide-react';

export interface NavigationItem {
  label: string;
  href: string;
  icon: LucideIcon;
  available: boolean;
  /** Backend capability that makes the item visible (UI only; the backend enforces access). */
  capability: string;
  children?: {
    label: string;
    href: string;
  }[];
}

export const navigation: readonly NavigationItem[] = [
  { label: 'Dashboard', href: '/dashboard', icon: Gauge, available: true, capability: 'workspace:read' },
  { label: 'Blogs', href: '/blogs', icon: FileText, available: true, capability: 'blog:read' },
  { label: 'Media Library', href: '/media', icon: Image, available: true, capability: 'media:read' },
  { label: 'Templates', href: '/templates', icon: LayoutTemplate, available: true, capability: 'template:read' },
  { 
    label: 'Newsletter', 
    href: '/newsletter/campaigns', 
    icon: Mail, 
    available: true, 
    capability: 'newsletter:manage',
    children: [
      { label: 'Campaigns', href: '/newsletter/campaigns' },
      { label: 'Subscribers', href: '/newsletter/subscribers' }
    ]
  },
  { label: 'Settings', href: '/settings', icon: Settings, available: true, capability: 'settings:read' },
];
