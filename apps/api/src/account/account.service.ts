import { Injectable } from '@nestjs/common';
import { AuthService } from '../auth/auth.service';
import { SessionService } from '../auth/session.service';
import { ProjectsService } from '../projects/projects.service';

@Injectable()
export class AccountService {
  constructor(private readonly auth: AuthService, private readonly sessions: SessionService, private readonly projects: ProjectsService) {}

  /** The account goes first, so nobody can sign in to a half-deleted one. Files follow now, or at the next reconciler pass. */
  async remove(userId: string, password: string): Promise<void> {
    await this.auth.checkPassword(userId, password);
    await this.auth.removeUser(userId);
    await this.sessions.endAll(userId);
    await this.projects.removeAllOf(userId);
  }
}
