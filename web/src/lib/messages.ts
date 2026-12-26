// Where a customer can ask for messages about an order. They are sent by
// themselves from the plan that includes it, on the channels the order API has
// (infra/functions/updates.py refuses any other); what they say is in
// src/data/messages.json, which only the API needs.
import { channels } from '@/data/messages.json';
import { backend, backendMode } from '@/lib/backend';
import type { Localized } from '@/lib/i18n';
import { hasFeature, type Feature } from '@/lib/plan';

export interface MessageChannel {
  id: string;
  icon: string;
  label: Localized;
}

/** What a customer asked for, as it is kept on the order; the phone in international form. */
export interface Updates {
  channel: string;
  phone: string;
}

export const channelById = (id?: string): MessageChannel | undefined => channels.find((c) => c.id === id);

/** The channels to offer for messages of a kind: none when the plan does not have it, or none is switched on. */
export const messageChannels = (feature: Feature = 'autoMessages'): MessageChannel[] =>
  hasFeature(feature) ? channels.filter((c) => backendMode === 'local' || backend.messageChannels.includes(c.id)) : [];
