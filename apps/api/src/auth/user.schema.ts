import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type { UserDto } from '@planform/contracts';
import type { HydratedDocument } from 'mongoose';

@Schema({ timestamps: { createdAt: true, updatedAt: false }, collection: 'users' })
export class User {
  @Prop({ type: String, required: true }) name!: string;
  @Prop({ type: String, required: true, unique: true }) email!: string;
  @Prop({ type: String, required: true, select: false }) passwordHash!: string;
  @Prop({ type: String, enum: ['USER', 'ADMIN'], default: 'USER' }) role!: 'USER' | 'ADMIN';
  createdAt!: Date;
}
export type UserDoc = HydratedDocument<User>;
export const UserSchema = SchemaFactory.createForClass(User);

export const toUserDto = (u: UserDoc): UserDto => ({
  id: u.id, name: u.name, email: u.email, role: u.role, createdAt: u.createdAt.toISOString(),
});
