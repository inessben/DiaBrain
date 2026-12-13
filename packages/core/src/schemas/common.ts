import { z } from 'zod';

export const idSchema = z.string().min(1);
export const nonEmptyText = z.string().trim().min(1).max(200);
export const optionalNote = z.string().trim().max(2000).optional();
