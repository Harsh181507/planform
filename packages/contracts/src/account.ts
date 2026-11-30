import { z } from 'zod';
import { passwordSchema } from './dto';

export const changePasswordSchema = z.strictObject({ currentPassword: z.string().min(1).max(200), newPassword: passwordSchema });
export const deleteAccountSchema = z.strictObject({ password: z.string().min(1, 'Enter your password').max(200) });
export const clientErrorSchema = z.strictObject({ message: z.string().min(1).max(1000), stack: z.string().max(8000).default(''), path: z.string().max(300).default('') });
export type ChangePasswordInput = z.infer<typeof changePasswordSchema>;
export type DeleteAccountInput = z.infer<typeof deleteAccountSchema>;
export type ClientErrorInput = z.infer<typeof clientErrorSchema>;
export interface SessionDto { id: string; device: string; createdAt: string; lastSeenAt: string; current: boolean }
