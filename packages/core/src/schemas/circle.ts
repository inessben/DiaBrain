import { z } from 'zod';
import { CIRCLE_ROLES, SHAREABLE_FEATURES, validateShare } from '../permissions.js';
import { emailSchema } from './auth.js';
import { dateSchema, idSchema } from './common.js';

const SHARE_MESSAGES = {
  VIEWER_CANNOT_WRITE: 'Un proche en lecture seule ne peut rien modifier.',
  WRITE_NOT_SHARED: 'Une fonctionnalité modifiable doit aussi être partagée.',
} as const;

const shareFields = {
  role: z.enum(CIRCLE_ROLES),
  sharedFeatures: z.array(z.enum(SHAREABLE_FEATURES)).min(1),
  /** Fonctionnalités modifiables (sous-ensemble). Absent : tout ce qui est partagé, sauf viewer. */
  writeFeatures: z.array(z.enum(SHAREABLE_FEATURES)).optional(),
  /** Partage temporaire (garde, séjour, voyage scolaire) : sans effet après cette date. */
  expiresAt: dateSchema.nullable().optional(),
};

const checkShare = (
  share: {
    role?: (typeof CIRCLE_ROLES)[number];
    sharedFeatures?: string[];
    writeFeatures?: string[];
  },
  ctx: z.RefinementCtx,
) => {
  if (!share.role || !share.sharedFeatures) return;
  const problem = validateShare(share as Parameters<typeof validateShare>[0]);
  if (problem)
    ctx.addIssue({ code: 'custom', path: ['writeFeatures'], message: SHARE_MESSAGES[problem] });
};

/**
 * DiaCircle : partage explicite et révocable, fonctionnalité par fonctionnalité, en lecture
 * ou en écriture. Le proche est désigné par son e-mail, ou par une relation de compte active.
 */
export const circleInviteSchema = z
  .object({
    email: emailSchema.optional(),
    relationId: idSchema.optional(),
    ...shareFields,
  })
  .superRefine((v, ctx) => {
    if (Boolean(v.email) === Boolean(v.relationId)) {
      ctx.addIssue({
        code: 'custom',
        path: ['email'],
        message: 'Indiquez un e-mail ou une relation.',
      });
    }
    if (v.expiresAt && v.expiresAt <= new Date()) {
      ctx.addIssue({ code: 'custom', path: ['expiresAt'], message: 'Date déjà passée.' });
    }
    checkShare(v, ctx);
  });
export type CircleInviteInput = z.infer<typeof circleInviteSchema>;

/** Modification d'un partage : rôle, fonctionnalités, droits d'écriture, échéance. */
export const circleUpdateSchema = z.object(shareFields);
export type CircleUpdateInput = z.infer<typeof circleUpdateSchema>;
