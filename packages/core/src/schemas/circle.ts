import { z } from 'zod';
import { FEATURE_IDS } from '../features.js';

export const CIRCLE_ROLES = ['viewer', 'helper', 'guardian'] as const;

/** DiaCircle : partage explicite et révocable, fonctionnalité par fonctionnalité. */
export const circleInviteSchema = z.object({
  email: z.string().trim().toLowerCase().email(),
  role: z.enum(CIRCLE_ROLES),
  sharedFeatures: z.array(z.enum(FEATURE_IDS)).min(1),
});
export type CircleInviteInput = z.infer<typeof circleInviteSchema>;
