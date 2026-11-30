import { createParamDecorator, ExecutionContext, SetMetadata } from '@nestjs/common';

export const PUBLIC_ROUTE = 'public-route';
export const INTERNAL_ROUTE = 'internal-route';
/** No session needed. */
export const Public = () => SetMetadata(PUBLIC_ROUTE, true);
/** Called by workers with the internal token, never by browsers. */
export const InternalRoute = () => SetMetadata(INTERNAL_ROUTE, true);

/** Id of the signed-in user, placed on the request by AuthGuard. */
export const UserId = createParamDecorator((_: unknown, ctx: ExecutionContext): string => ctx.switchToHttp().getRequest().userId);
