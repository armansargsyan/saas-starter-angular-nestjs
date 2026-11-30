import type { OwnerContact } from '../app/core/contact/owner-contact';

/** Every field empty: the contact block renders nothing. */
export const EMPTY_CONTACT: OwnerContact = {
  name: '',
  tagline: '',
  email: '',
  linkedin: '',
  github: '',
  website: '',
  source: '',
};

/** A made-up owner, so specs don't depend on the shipped OWNER_CONTACT. */
export const CONTACT_FIXTURE: OwnerContact = {
  ...EMPTY_CONTACT,
  name: 'Sam Example',
  email: 'sam@example.com',
};
